// Backend Batch 2 (Exact Match for your productController.js): Stronger Bot Filter + Sitemap/Feed MP4 Fix + Clean Card Slugs + OOS Cache Header
// Run inside: sj10-products-backend vercel -> node gg.cjs

const fs = require('fs');
const path = require('path');

const rel = ['controllers/productController.js', 'productController.js', 'src/controllers/productController.js']
  .find((p) => fs.existsSync(path.join(process.cwd(), p)));
if (!rel) { console.error('[ERROR] productController.js nahi mili!'); process.exit(1); }

const full = path.join(process.cwd(), rel);
const orig = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');

const bakDir = path.join(process.cwd(), '_seo_backups', 'backend_batch2_' + Date.now());
fs.mkdirSync(bakDir, { recursive: true });
fs.writeFileSync(path.join(bakDir, path.basename(rel)), orig, 'utf8');

let s = orig;
let count = 0;
const apply = (label, fn) => {
  const next = fn(s);
  if (next !== s) { s = next; count++; console.log('  [OK]   ' + label); }
  else { console.log('  [SKIP] ' + label); }
};

// 1. Upgraded bot/spam search query filter
apply('Upgrade JUNK_KW_PATTERNS + JUNK_KW_EXACT', (txt) => {
  const re = /const JUNK_KW_PATTERNS = \[[\s\S]*?\];\s*\nconst JUNK_KW_EXACT = new Set\([^;]*\);/;
  const rep = [
    'const JUNK_KW_PATTERNS = [',
    '    /^https?:/i, /site:/i, /www\\./i, /120jhccz|120fuke|southjerseyeye|fridaynightglory|backneckandjoint/i,',
    '    /welcome to our/i, /pack of and/i, /in full body/i, /latest and stylish/i, /2025 new home/i,',
    '    /^where to buy\\b/i, /\\bnear me$/i,',
    '    /\\bequipment for (short|left handed|bodybuilders|athletes|runners|commuters|side sleepers|high schoolers|families|teens|retirees|fitness|parents|teachers|nurses|streamers|preschoolers|engineers)/i,',
    '    /^best [a-z\\s]{2,28} for (short|left handed|bodybuilders|athletes|runners|engineers|preschoolers|retirees|side sleepers|high schoolers)/i,',
    '    /\\b(wholesale revitalization|flawless pigsty|boring rain|jolly executive|hulking secretary|shivering julienne|snotty shock|slay tenth|shake tenth|weep polyester|moor undershirt|flee zipper)\\b/i,',
    '    /[\\u3040-\\u30ff\\u4e00-\\u9faf]/, /[<>{}]/',
    '];',
    "const JUNK_KW_EXACT = new Set(['product', 'products', 'price', 'pricing', 'item', 'items', 'gift', 'joint', 'rack', 'ring', 'acrylic', 'briefs', 'wifi', 'or', 'sr', 'photo', 'pictures']);"
  ].join('\n');
  return txt.replace(re, rep);
});

// 2. Bump search sitemap chunk cache key v14 -> v15 + skip .mp4 in image pool + crisp logo fallback
apply('Bump search sitemap chunk cache key v14 -> v15', (txt) =>
  txt.replace('google_search_sitemap_chunk_v14_page_', 'google_search_sitemap_chunk_v15_page_')
);

apply('Bump image pool cache v2 -> v3 & skip .mp4 videos in search sitemap', (txt) => {
  txt = txt.replace("const poolCacheKey = 'sitemap_prod_img_pool_v2';", "const poolCacheKey = 'sitemap_prod_img_pool_v3';");
  txt = txt.replace(
    'if (Array.isArray(arr) && arr[0]) rawImg = arr[0];',
    "if (Array.isArray(arr)) { const firstPic = arr.find((u) => typeof u === 'string' && u.trim() && !/\\.(mp4|webm|mov)(\\?|$)/i.test(u)); if (firstPic) rawImg = firstPic; }"
  );
  txt = txt.replaceAll('${BASE_URL}/logo.png', '${BASE_URL}/sj10-logo-512.png');
  return txt;
});

// 3. Fix getGoogleShoppingMasterFeed: skip .mp4 + ensure absolute R2 URL + bump cache v3 -> v4
apply('Fix Master XML Feed .mp4 skip + absolute R2 URL + cache v3 -> v4', (txt) => {
  txt = txt.replace('const cacheKey = "google_shopping_xml_master_v3";', 'const cacheKey = "google_shopping_xml_master_v4";');
  return txt.replace(
    'if(Array.isArray(arr) && arr.length > 0) imageUrl = arr[0];',
    "if (Array.isArray(arr) && arr.length > 0) { const fp = arr.find((u) => typeof u === 'string' && u.trim() && !/\\.(mp4|webm|mov)(\\?|$)/i.test(u)); if (fp) imageUrl = fp; }\n            if (imageUrl && !String(imageUrl).startsWith('http')) imageUrl = 'https://media.sj10.pk/' + String(imageUrl).replace(/^\\/+/, '');"
  );
});

// 4. Clean slug inside constructProductCards & getProductCards (extra double-URL guard)
apply('Sanitize slug in constructProductCards', (txt) =>
  txt.replace(
    '                title: p.title,\n                slug: p.slug,\n                sku: p.sku || \'N/A\',',
    '                title: p.title,\n                slug: cleanProductSlugBackend(p.slug, null, p.id),\n                sku: p.sku || \'N/A\','
  )
);

apply('Sanitize slug in getProductCards', (txt) =>
  txt.replace(
    '                s: p.slug,                // slug',
    '                s: cleanProductSlugBackend(p.slug, null, p.id), // slug'
  )
);

// 5. Fix OOS Cache-Control header on cache-miss in getProductBySlug
apply('Fix OOS Cache-Control header in getProductBySlug', (txt) =>
  txt.replace(
    "        await redis.hIncrBy('product_views_buffer', String(product.id), 1);\n\n        res.setHeader('Cache-Control', CACHE_HEADER);\n        res.json(response);",
    "        await redis.hIncrBy('product_views_buffer', String(product.id), 1);\n\n        res.setHeader('Cache-Control', isOosPdp ? 'public, max-age=300' : CACHE_HEADER);\n        res.json(response);"
  )
);

fs.writeFileSync(full, s, 'utf8');
console.log('\n✅ Backend Batch 2 DONE! (' + count + ' updates) | Backup:', bakDir);
console.log('Syntax check: node --check ' + rel);