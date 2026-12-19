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

patch('controllers/productController.js', (s) => {
  // 1. Add quantity in constructProductCards (feeds Homepage, Popular, Search, Explore, Categories)
  s = s.replace(
    '                views: dbViews + bufferViews, // <--- Dono ko plus kar diya\n            };',
    '                views: dbViews + bufferViews, // <--- Dono ko plus kar diya\n                quantity: parseInt(p.quantity ?? 0, 10) || 0,\n            };'
  );

  // 2. Bump Redis cache keys so old JSON without quantity stops serving immediately
  s = s.replace(
    'const cacheKey = "homepage_master_cache_v7";',
    'const cacheKey = "homepage_master_cache_v8";'
  );
  s = s.replace(
    'const cacheKey = `search_results_v17_${tokens.join(\'_\')}_p${page}_l${limit}`;',
    'const cacheKey = `search_results_v18_${tokens.join(\'_\')}_p${page}_l${limit}`;'
  );

  // 3. Add quantity to getLatestProductsRealTime SELECT
  s = s.replace(
    'SELECT id, title, slug, sku, price, discounted_price, \n                   image_urls, video_url, supplier_id, created_at \n            FROM products',
    'SELECT id, title, slug, sku, price, discounted_price, quantity, \n                   image_urls, video_url, supplier_id, created_at \n            FROM products'
  );

  // 4. Add quantity to related products queries inside getProductBySlug
  s = s.replaceAll(
    'SELECT id, title, slug, sku, price, discounted_price, image_url, image_urls, video_url, supplier_id FROM products WHERE',
    'SELECT id, title, slug, sku, price, discounted_price, quantity, image_url, image_urls, video_url, supplier_id FROM products WHERE'
  );

  // 5. Add quantity to getProductCards (/feed-cards)
  s = s.replace(
    'SELECT id, title, slug, sku, price, discounted_price, \n                   image_url, image_urls, video_url, supplier_id \n            FROM products',
    'SELECT id, title, slug, sku, price, discounted_price, quantity, \n                   image_url, image_urls, video_url, supplier_id \n            FROM products'
  );
  s = s.replace(
    '                r: rInfo.rating,          // rating\n                rc: rInfo.count,          // review count\n                hv: hasVideo              // has video\n            };',
    '                r: rInfo.rating,          // rating\n                rc: rInfo.count,          // review count\n                hv: hasVideo,             // has video\n                q: parseInt(p.quantity ?? 0, 10) || 0\n            };'
  );

  return s;
});

console.log('\n[DONE] products-backend patched! Commit & deploy to Vercel/server.');