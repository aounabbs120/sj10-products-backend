const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = process.cwd();
const br = path.join(ROOT, '_seo_backups');
const fn = process.argv[2] || fs.readFileSync(path.join(br, 'latest.txt'), 'utf8').trim();
const bd = path.join(br, fn);
const m = JSON.parse(fs.readFileSync(path.join(bd, 'manifest.json'), 'utf8'));
for (const e of m.files) {
  const buf = fs.readFileSync(path.join(bd, e.rel));
  fs.writeFileSync(path.join(ROOT, e.rel), buf);
  console.log('[RESTORED]', e.rel);
}
console.log('Done! Restored from', fn);
