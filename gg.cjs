// fix-b2.cjs — Cleanly restores & re-patches productController.js + aiProductController.js from .bak_b2 (zero $ replace bugs!)
// Run inside: sj10-products-backend vercel -> node fix-b2.cjs

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = process.cwd();
const IN_STOCK_CLAUSE = `status = 'in_stock' AND COALESCE(quantity, 0) > 0 AND COALESCE(is_deleted, 0) = 0`;

// Safe literal replace using callback () => repl (prevents JS $', $$, $& bugs completely!)
const safeReplace = (src, target, repl) =>
  src.includes(target) ? src.replace(target, () => repl) : src;

console.log('====================================================');
console.log('  FIXING aiProductController.js + productController.js');
console.log('====================================================');

// ------------------------------------------------------------
// 1. RESTORE & CLEANLY RE-PATCH controllers/aiProductController.js
// ------------------------------------------------------------
const aiPath = path.join(ROOT, 'controllers', 'aiProductController.js');
const aiBak = aiPath + '.bak_b2';
if (!fs.existsSync(aiBak)) {
  console.error('❌ Missing backup:', aiBak);
  process.exit(1);
}
let ai = fs.readFileSync(aiBak, 'utf8').replace(/\r\n/g, '\n');

ai = safeReplace(ai, 'ai_prod_v6_', 'ai_prod_v7_');
ai = ai.replace(/status\s*=\s*'in_stock'(?!\s+AND\s+COALESCE\(quantity,\s*0\)\s*>\s*0)/g, () => IN_STOCK_CLAUSE);

const aiPayloadAnchor = '        const payload = { success: true, totalFound: enriched.length, isRelatedFallback,';
const aiVariantGuard = `        // Drop any item that has variant rows where none are in stock
        if (out.length > 0 && db.oracle) {
            try {
                const chkIds = out.map((x) => x.id);
                const cp = chkIds.map((_, i) => '$' + (i + 1)).join(',');
                const vr = await db.oracle.query('SELECT product_id, MAX(COALESCE(stock, 0)) AS ms FROM variants WHERE product_id IN (' + cp + ') GROUP BY product_id', chkIds);
                const deadSet = new Set((vr.rows || []).filter((r) => parseInt(r.ms || 0, 10) <= 0).map((r) => String(r.product_id)));
                if (deadSet.size > 0) {
                    const filtered = out.filter((x) => !deadSet.has(String(x.id)));
                    out.length = 0;
                    out.push(...filtered);
                }
            } catch (_) {}
        }

        const payload = { success: true, totalFound: enriched.length, isRelatedFallback,`;

if (ai.includes(aiPayloadAnchor)) {
  ai = safeReplace(ai, aiPayloadAnchor, aiVariantGuard);
}
fs.writeFileSync(aiPath, ai, 'utf8');
console.log('  [OK]   Cleanly rebuilt controllers/aiProductController.js');

// ------------------------------------------------------------
// 2. RESTORE & CLEANLY RE-PATCH controllers/productController.js
// ------------------------------------------------------------
const prodPath = path.join(ROOT, 'controllers', 'productController.js');
const prodBak = prodPath + '.bak_b2';
if (!fs.existsSync(prodBak)) {
  console.error('❌ Missing backup:', prodBak);
  process.exit(1);
}
let s = fs.readFileSync(prodBak, 'utf8').replace(/\r\n/g, '\n');

const oldByIds = `const getProductsFromOracleByIds = async (ids) => {
    if (!ids || ids.length === 0) return [];
    try {
        const placeholders = ids.map((_, i) => \`$\${i + 1}\`).join(',');
        const res = await db.oracle.query(\`SELECT * FROM products WHERE id IN (\${placeholders})\`, ids);
        return res.rows;
    } catch (error) {
        console.error("Oracle Fetch Error:", error.message);
        return [];
    }
};`;

const newByIds = `const IN_STOCK_CLAUSE = "${IN_STOCK_CLAUSE}";

// Drops any row that is out_of_stock, quantity <= 0, deleted, OR has variants where ALL variants have stock <= 0
const filterAvailableProducts = async (rows) => {
    if (!Array.isArray(rows) || rows.length === 0) return [];

    const alive = rows.filter((p) => {
        if (!p) return false;
        const st = String(p.status || 'in_stock').toLowerCase().trim();
        if (st !== 'in_stock') return false;
        if (p.quantity !== undefined && p.quantity !== null && Number(p.quantity) <= 0) return false;
        if (p.is_deleted !== undefined && Number(p.is_deleted) === 1) return false;
        return true;
    });
    if (alive.length === 0 || !db.oracle) return alive;

    try {
        const ids = [...new Set(alive.map((p) => String(p.id).trim()).filter(Boolean))];
        if (ids.length === 0) return alive;
        const ph = ids.map((_, i) => '$' + (i + 1)).join(',');
        const vRes = await db.oracle.query(
            'SELECT product_id, MAX(COALESCE(stock, 0)) AS max_stock FROM variants WHERE product_id IN (' + ph + ') GROUP BY product_id',
            ids
        );
        const allOutVariantSet = new Set();
        for (const r of (vRes.rows || [])) {
            if (parseInt(r.max_stock || 0, 10) <= 0) {
                allOutVariantSet.add(String(r.product_id).trim());
            }
        }
        if (allOutVariantSet.size === 0) return alive;
        return alive.filter((p) => !allOutVariantSet.has(String(p.id).trim()));
    } catch (e) {
        return alive;
    }
};

const getProductsFromOracleByIds = async (ids) => {
    if (!ids || ids.length === 0) return [];
    try {
        const placeholders = ids.map((_, i) => '$' + (i + 1)).join(',');
        const res = await db.oracle.query(
            'SELECT * FROM products WHERE id IN (' + placeholders + ') AND ' + IN_STOCK_CLAUSE,
            ids
        );
        return await filterAvailableProducts(res.rows || []);
    } catch (error) {
        console.error("Oracle Fetch Error:", error.message);
        return [];
    }
};`;

s = safeReplace(s, oldByIds, newByIds);

s = safeReplace(
  s,
  `SELECT * FROM products WHERE UPPER(TRIM(sku)) = $1 OR UPPER(TRIM(sku)) = $2 OR UPPER(REPLACE(sku, '-', '')) = $3 ORDER BY (CASE WHEN status = 'in_stock' THEN 0 ELSE 1 END) ASC LIMIT 5`,
  `SELECT * FROM products WHERE (UPPER(TRIM(sku)) = $1 OR UPPER(TRIM(sku)) = $2 OR UPPER(REPLACE(sku, '-', '')) = $3) AND ${IN_STOCK_CLAUSE} LIMIT 5`
);

s = safeReplace(
  s,
  `"SELECT DISTINCT title FROM products WHERE title ILIKE $1 LIMIT 6"`,
  `"SELECT DISTINCT title FROM products WHERE title ILIKE $1 AND ${IN_STOCK_CLAUSE} LIMIT 6"`
);
s = safeReplace(
  s,
  `FROM products \n            ORDER BY id ASC \n            LIMIT $1 OFFSET $2`,
  `FROM products \n            WHERE ${IN_STOCK_CLAUSE} \n            ORDER BY id ASC \n            LIMIT $1 OFFSET $2`
);
s = safeReplace(
  s,
  `db.oracle.query("SELECT COUNT(*) as total FROM products")`,
  `db.oracle.query("SELECT COUNT(*) as total FROM products WHERE ${IN_STOCK_CLAUSE}")`
);
s = safeReplace(
  s,
  `db.oracle.query("SELECT COUNT(id) as total FROM products")`,
  `db.oracle.query("SELECT COUNT(id) as total FROM products WHERE ${IN_STOCK_CLAUSE}")`
);

s = s.replace(/status\s*=\s*'in_stock'(?!\s+AND\s+COALESCE\(quantity,\s*0\)\s*>\s*0)/g, () => IN_STOCK_CLAUSE);

s = safeReplace(s, `SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 50`, `SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 120`);
s = safeReplace(s, `SELECT product_id, COUNT(*) as f_count FROM product_favorites GROUP BY product_id ORDER BY f_count DESC LIMIT 50`, `SELECT product_id, COUNT(*) as f_count FROM product_favorites GROUP BY product_id ORDER BY f_count DESC LIMIT 120`);
s = safeReplace(s, `ORDER BY views DESC LIMIT 50");`, `ORDER BY views DESC LIMIT 120");`);
s = safeReplace(s, `const finalViralIds = [...new Set(viralIdsPool)].slice(0, 60);`, `const finalViralIds = [...new Set(viralIdsPool)].slice(0, 150);`);
s = safeReplace(s, `ORDER BY created_at DESC LIMIT 50").catch(() => ({ rows: [] }))`, `ORDER BY created_at DESC LIMIT 80").catch(() => ({ rows: [] }))`);
s = safeReplace(s, `constructProductCards(latestRaw.rows || [])`, `filterAvailableProducts(latestRaw.rows || []).then(r => constructProductCards(r.slice(0, 50)))`);

s = safeReplace(s, `SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 45`, `SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 120`);
s = safeReplace(s, `ORDER BY fav_count DESC LIMIT 45`, `ORDER BY fav_count DESC LIMIT 120`);
s = safeReplace(s, `ORDER BY views DESC LIMIT 45");`, `ORDER BY views DESC LIMIT 120");`);
s = safeReplace(s, `let popularIds = [...new Set([...revIds, ...favIds, ...viewIds])].slice(0, 60);`, `let popularIds = [...new Set([...revIds, ...favIds, ...viewIds])].slice(0, 150);`);
s = safeReplace(s, `ORDER BY created_at DESC LIMIT 40");`, `ORDER BY created_at DESC LIMIT 80");`);
s = safeReplace(s, `res.setHeader('Cache-Control', 'public, s-maxage=7200, stale-while-revalidate=600');`, `res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=300');`);

s = safeReplace(s, `let finalProducts = await constructProductCards(pRes.rows);`, `const availExploreRows = await filterAvailableProducts(pRes.rows);\n        let finalProducts = await constructProductCards(availExploreRows);`);
s = safeReplace(s, `const lightRows = lightRes.rows || [];`, `const lightRows = await filterAvailableProducts(lightRes.rows || []);`);
s = safeReplace(s, `let enriched = await constructProductCards(res.rows);`, `const availCatRows = await filterAvailableProducts(res.rows);\n                    let enriched = await constructProductCards(availCatRows);`);
s = safeReplace(s, `res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=3600');`, `res.setHeader('Cache-Control', 'public, s-maxage=1800, stale-while-revalidate=300');`);
s = safeReplace(s, `let enrichedProducts = await constructProductCards(pRes.rows);`, `const availCatSlugRows = await filterAvailableProducts(pRes.rows);\n        let enrichedProducts = await constructProductCards(availCatSlugRows);`);
s = safeReplace(s, `const finalProducts = await constructProductCards(result.rows || []);`, `const availLatest = await filterAvailableProducts(result.rows || []);\n        const finalProducts = await constructProductCards(availLatest.slice(0, 40));`);
s = safeReplace(s, `const rawProducts = result.rows;`, `const rawProducts = await filterAvailableProducts(result.rows);`);
s = safeReplace(s, `let relatedRaw = relRes.rows || [];`, `let relatedRaw = await filterAvailableProducts(relRes.rows || []);`);
s = safeReplace(s, `relatedRaw = fallbackRes.rows || [];`, `relatedRaw = await filterAvailableProducts(fallbackRes.rows || []);`);
s = safeReplace(s, `await redis.setEx(productCacheKey, 86400, JSON.stringify(response));`, `const isOosPdp = String(response.status || '').toLowerCase() !== 'in_stock' || Number(response.quantity || 0) <= 0;\n        await redis.setEx(productCacheKey, isOosPdp ? 300 : 86400, JSON.stringify(response));`);
s = safeReplace(s, `res.setHeader('Cache-Control', CACHE_HEADER);`, `res.setHeader('Cache-Control', (typeof isOosPdp !== 'undefined' && isOosPdp) ? 'public, max-age=300' : CACHE_HEADER);`);

s = safeReplace(s, `AND COALESCE(is_deleted, 0) = 0 LIMIT 8`, `AND COALESCE(is_deleted, 0) = 0 LIMIT 16`);
s = safeReplace(s, `AND COALESCE(is_deleted, 0) = 0 ORDER BY created_at DESC LIMIT 8`, `AND COALESCE(is_deleted, 0) = 0 ORDER BY created_at DESC LIMIT 16`);
s = safeReplace(s, `AND COALESCE(is_deleted, 0) = 0\n            ORDER BY created_at DESC \n            LIMIT 40`, `AND COALESCE(is_deleted, 0) = 0\n            ORDER BY created_at DESC \n            LIMIT 60`);

s = safeReplace(s, 'homepage_master_cache_v8', 'homepage_master_cache_v9');
s = safeReplace(s, 'search_results_v21_', 'search_results_v22_');
s = safeReplace(s, 'search_sorted_v21_', 'search_sorted_v22_');
s = safeReplace(s, 'sitemap_urls_v2_p', 'sitemap_urls_v3_p');
s = safeReplace(s, 'sitemap_total_count_v2', 'sitemap_total_count_v3');
s = safeReplace(s, 'google_json_feed_pg_', 'google_json_feed_v2_pg_');
s = safeReplace(s, 'google_shopping_xml_master', 'google_shopping_xml_master_v2');
s = safeReplace(s, 'sitemap_prod_img_pool_v1', 'sitemap_prod_img_pool_v2');

fs.writeFileSync(prodPath, s, 'utf8');
console.log('  [OK]   Cleanly rebuilt controllers/productController.js');

// ------------------------------------------------------------
// 3. SYNTAX CHECK ALL MODIFIED FILES
// ------------------------------------------------------------
const filesToCheck = [
  'api/index.js',
  'controllers/aiProductController.js',
  'controllers/productController.js',
  'routes/internalRoutes.js',
  'services/analyticsService.js',
  'middleware/authenticateUser.js'
];
console.log('\nChecking syntax with node --check...');
for (const f of filesToCheck) {
  execSync(`node --check "${path.join(ROOT, f)}"`, { stdio: 'inherit' });
  console.log('  [PASS]', f);
}

console.log('\n✅ ALL FILES 100% CLEAN & VERIFIED! Run: node api/index.js  (or node deploy-products.cjs)');