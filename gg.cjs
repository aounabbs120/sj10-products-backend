// Batch 3 (Cleanup): Remove unused Cloudinary resize branch from ProductCards + ensure merchant.tsv uses buildProductSlug
// Run inside: sj10-shoping-main -> node gg.cjs

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = process.cwd();
if (!fs.existsSync(path.join(ROOT, 'src', 'app', 'layout.tsx'))) {
  console.error('[ERROR] Yeh script sj10-shoping-main folder ke andar chalayein!');
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
const backupRoot = path.join(ROOT, '_seo_backups');
const backupName = 'batch3_' + stamp;
const backupDir = path.join(backupRoot, backupName);
fs.mkdirSync(backupDir, { recursive: true });

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const manifest = { createdAt: new Date().toISOString(), backupDir: backupName, files: [], createdFiles: [] };

function patchFile(rel, fn) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return console.log('  [MISS]    ' + rel);
  const origBuf = fs.readFileSync(full);
  const orig = origBuf.toString('utf8').replace(/\r\n/g, '\n');
  const next = fn(orig);
  if (next !== orig) {
    const dest = path.join(backupDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, origBuf);
    manifest.files.push({ rel, bytes: origBuf.length, sha256: sha256(origBuf) });
    fs.writeFileSync(full, next, 'utf8');
    console.log('  [PATCHED] ' + rel);
  } else {
    console.log('  [OK]      ' + rel + ' (already clean)');
  }
}

console.log('=======================================================');
console.log('  SJ10 SEO BATCH 3 (CLEANUP - R2 PURE WEBP)');
console.log('=======================================================');

// 1. Remove unused Cloudinary branch from ProductCard & ProductCardLite (R2 WebP already compressed!)
for (const rel of ['src/components/ProductCard.tsx', 'src/components/ProductCardLite.tsx']) {
  patchFile(rel, (s) => {
    return s.replace(
      "  if (!path.startsWith('http') && !path.startsWith('/')) {\n    url = R2_DOMAIN + '/' + path;\n  } else if (url.includes('cloudinary.com') && url.includes('/upload/') && !url.includes('/upload/w_')) {\n    url = url.replace('/upload/', '/upload/w_400,c_limit,q_auto:eco,f_webp/');\n  }\n  return url;",
      "  if (!path.startsWith('http') && !path.startsWith('/')) {\n    url = R2_DOMAIN + '/' + path;\n  }\n  return url;"
    );
  });
}

// 2. Verify/clean merchant.tsv/route.ts (double-URL proof)
patchFile('src/app/feed/merchant.tsv/route.ts', (s) => {
  if (!s.includes('buildProductSlug')) {
    s = s.replace(
      "import { NextRequest } from 'next/server';",
      "import { NextRequest } from 'next/server';\nimport { buildProductSlug } from '@/lib/productPricing';"
    );
  }
  s = s.replace(
    /let slug = String\(p\.link \|\| p\.slug \|\| ''\);\s*\n\s*if \(p\.sku && slug && !slug\.toLowerCase\(\)\.endsWith\(String\(p\.sku\)\.toLowerCase\(\)\)\) \{\s*\n\s*slug = slug \+ '-' \+ p\.sku;\s*\n\s*\}/,
    "const slug = buildProductSlug(p.slug || p.link, p.sku, p.id);"
  );
  return s;
});

fs.writeFileSync(path.join(backupDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
fs.writeFileSync(path.join(backupRoot, 'latest.txt'), backupName, 'utf8');

console.log('\n=======================================================');
console.log('  BATCH 3 COMPLETE! Backup: _seo_backups/' + backupName);
console.log('  Rollback: node restore_seo.cjs');
console.log('=======================================================');