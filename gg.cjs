// Script A: Patch ONLY services/analyticsService.js for Flutter App channel ('app' vs 'web')
// Does NOT touch productController.js / aiProductController.js (already verified!)
// Run inside: sj10-products-backend vercel -> node gg.cjs

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const file = path.join(process.cwd(), 'services', 'analyticsService.js');
if (!fs.existsSync(file)) { console.error('❌ Missing services/analyticsService.js'); process.exit(1); }
if (!fs.existsSync(file + '.bak_app')) fs.copyFileSync(file, file + '.bak_app');

const safeReplace = (src, target, repl) =>
  src.includes(target) ? src.replace(target, () => repl) : src;

let a = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

if (a.includes('const isFlutterAppHit')) {
  console.log('  [SKIP] services/analyticsService.js already has Flutter App tracking!');
} else {
  a = safeReplace(
    a,
    `  if (!ua || ua.length < 15) return { isBot: true, ua, reason: 'missing_ua' };`,
    `  const isFlutterApp = body.platform === 'flutter_app' || /dart\\/|sj10app/i.test(ua);\n  if (!isFlutterApp && (!ua || ua.length < 15)) return { isBot: true, ua, reason: 'missing_ua' };`
  );
  a = safeReplace(
    a,
    `  if (!hasSignedInUser && ipGeo && ipGeo.is_datacenter) {`,
    `  if (!isFlutterApp && !hasSignedInUser && ipGeo && ipGeo.is_datacenter) {`
  );
  a = safeReplace(
    a,
    `    const parsedUA = parseUserAgent(req.headers['user-agent'] || '');`,
    `    const isFlutterAppHit = body.platform === 'flutter_app' || /dart\\/|sj10app/i.test(String(req.headers['user-agent'] || ''));\n    const parsedUA = isFlutterAppHit ? { type: 'Mobile App', os: body.app_os || (/iphone|ipad|ios/i.test(String(body.device_model || '')) ? 'iOS' : 'Android'), browser: 'SJ10 Flutter App' } : parseUserAgent(req.headers['user-agent'] || '');`
  );
  a = safeReplace(
    a,
    `        session_id: sessionId,\n        visitor_id: visitorId,`,
    `        session_id: sessionId,\n        visitor_id: visitorId,\n        channel: isFlutterAppHit ? 'app' : 'web',`
  );
  a = safeReplace(
    a,
    `        referrer: parseReferrerSource(body.referrer),`,
    `        referrer: isFlutterAppHit ? 'SJ10 App' : parseReferrerSource(body.referrer),`
  );
  a = safeReplace(
    a,
    `if (typeof body.active_delta_sec === 'number' && body.active_delta_sec > 0 && body.active_delta_sec <= 60) {`,
    `if (typeof body.active_delta_sec === 'number' && body.active_delta_sec > 0 && body.active_delta_sec <= 120) {`
  );
  a = safeReplace(
    a,
    `    session_id: s.session_id,\n    visitor_id: s.visitor_id,`,
    `    session_id: s.session_id,\n    visitor_id: s.visitor_id,\n    channel: s.channel || (s.device && s.device.type === 'Mobile App' ? 'app' : 'web'),`
  );
  a = safeReplace(
    a,
    `  const newVisitors = new Set();`,
    `  const newVisitors = new Set();\n  const appVisitors = new Set();\n  const webVisitors = new Set();\n  let appSessions = 0, appDurationSum = 0;`
  );
  a = safeReplace(
    a,
    `    if (s.is_returning) returningVisitors.add(s.visitor_id);\n    else newVisitors.add(s.visitor_id);`,
    `    if (s.is_returning) returningVisitors.add(s.visitor_id);\n    else newVisitors.add(s.visitor_id);\n    const isAppSess = s.channel === 'app' || (s.device && s.device.type === 'Mobile App');\n    if (isAppSess) { appVisitors.add(s.visitor_id); appSessions++; appDurationSum += Number(s.duration_sec || 0); }\n    else webVisitors.add(s.visitor_id);`
  );
  a = safeReplace(
    a,
    `      guest_visitors: guestVisitors.size,`,
    `      guest_visitors: guestVisitors.size,\n      app_visitors: appVisitors.size,\n      web_visitors: webVisitors.size,\n      app_sessions: appSessions,\n      app_avg_duration_sec: appSessions > 0 ? Math.round(appDurationSum / appSessions) : 0,`
  );
  fs.writeFileSync(file, a, 'utf8');
  console.log('  [OK]   Patched services/analyticsService.js for Flutter App!');
}

execSync(`node --check "${file}"`, { stdio: 'inherit' });
console.log('✅ [PASS] services/analyticsService.js syntax OK! Deploy: node deploy-products.cjs');