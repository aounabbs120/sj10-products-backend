const fs = require('fs');
const path = require('path');

function patch(rel, fn) {
  const full = path.join(process.cwd(), rel);
  if (!fs.existsSync(full)) {
    console.log('  [MISS]', rel);
    return;
  }
  const orig = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  const next = fn(orig);
  if (next !== orig) {
    fs.writeFileSync(full, next, 'utf8');
    console.log('  [OK] Patched', rel);
  } else {
    console.log('  [SKIP] Already patched or no match:', rel);
  }
}

// 1. productController.js -> Exact SKU Single-Product Lookup + fix 'sj10' OR token bug
patch('controllers/productController.js', (s) => {
  s = s.replace(
    `const cacheKey = \`search_results_v18_\${tokens.join('_')}_p\${page}_l\${limit}\`;`,
    `const cacheKey = \`search_results_v19_\${tokens.join('_')}_p\${page}_l\${limit}\`;`
  );
  s = s.replace(
    `const cacheKey = \`search_results_v17_\${tokens.join('_')}_p\${page}_l\${limit}\`;`,
    `const cacheKey = \`search_results_v19_\${tokens.join('_')}_p\${page}_l\${limit}\`;`
  );

  // Add Exact SKU fast-path right after Redis cache check
  if (!s.includes('EXACT SKU FAST-PATH')) {
    s = s.replace(
      `        console.log(\`\\n============================================\`);\n        console.log(\`🔍 [SEARCH ENGINE V17] Query: "\${rawCleanQ}" | Page: \${page}\`);`,
      `        console.log(\`\\n============================================\`);
        console.log(\`🔍 [SEARCH ENGINE V19] Query: "\${rawCleanQ}" | Page: \${page}\`);

        // EXACT SKU FAST-PATH (e.g., "SJ10-756797", "sj10 756797", "756797")
        const skuCompact = rawCleanQ.replace(/\\s+/g, '');
        const isSkuLike = /^sj10-?[a-z0-9]{4,}$/i.test(skuCompact) || /^\\d{5,}$/.test(skuCompact);
        if (isSkuLike && db.oracle) {
            const digitsOnly = skuCompact.replace(/^sj10-?/i, '');
            const normalizedSku = \`SJ10-\${digitsOnly}\`.toUpperCase();
            try {
                const skuRes = await db.oracle.query(
                    \`SELECT * FROM products
                     WHERE UPPER(TRIM(sku)) = $1
                        OR UPPER(TRIM(sku)) = $2
                        OR UPPER(REPLACE(sku, '-', '')) = $3
                     ORDER BY (CASE WHEN status = 'in_stock' THEN 0 ELSE 1 END) ASC
                     LIMIT 5\`,
                    [normalizedSku, skuCompact.toUpperCase(), normalizedSku.replace('-', '')]
                );
                if (skuRes.rows.length > 0) {
                    const skuProducts = page === 1 ? await constructProductCards(skuRes.rows) : [];
                    const firstP = skuProducts[0];
                    const singleResp = {
                        products: skuProducts,
                        totalCount: skuRes.rows.length,
                        isExactSku: true,
                        facets: {
                            minPrice: firstP ? (firstP.discounted_price || firstP.price || 0) : 0,
                            maxPrice: firstP ? (firstP.discounted_price || firstP.price || 0) : 0,
                            categories: []
                        }
                    };
                    try { await redis.setEx(cacheKey, 600, JSON.stringify(singleResp)); } catch (_) {}
                    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
                    return res.json(singleResp);
                }
            } catch (skuErr) {
                console.warn('Exact SKU lookup error:', skuErr.message);
            }
        }`
    );
  }

  // Prevent generic 'sj10' prefix from matching every product in Postgres fallback
  s = s.replace(
    `        // B. Postgres Fallback
        if (matchedIds.length === 0 && db.oracle && tokens.length > 0) {
            try {
                let pgConditions = tokens.map((_, idx) => \`LOWER(REPLACE(title, '-', ' ')) ILIKE $\${idx + 1}\`);
                let pgParams = tokens.map(t => \`%\${t}%\`);`,
    `        // B. Postgres Fallback (ignore generic 'sj10' prefix when other tokens exist)
        const effectiveTokens = tokens.filter(t => t !== 'sj10');
        const pgTokens = effectiveTokens.length > 0 ? effectiveTokens : tokens;
        if (matchedIds.length === 0 && db.oracle && pgTokens.length > 0) {
            try {
                let pgConditions = pgTokens.map((_, idx) => \`LOWER(REPLACE(title, '-', ' ')) ILIKE $\${idx + 1}\`);
                let pgParams = pgTokens.map(t => \`%\${t}%\`);`
  );

  return s;
});

// 2. socialController.js -> Include quantity & sku in Favorites endpoint
patch('controllers/socialController.js', (s) => {
  return s.replace(
    'SELECT id, title, image_urls, image_url, price, discounted_price, slug, supplier_id FROM products WHERE id IN (${placeholders})',
    'SELECT id, title, image_urls, image_url, price, discounted_price, quantity, sku, slug, supplier_id FROM products WHERE id IN (${placeholders})'
  );
});

console.log('\n[DONE] Backend patched! Commit & deploy sj10-products-backend vercel.');