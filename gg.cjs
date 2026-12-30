// Batch 3A-1: Redis-backed Global IP Ban + Datacenter/Cloud Bot Detection + Country/ISP/LatLng + Rich Cold Archive + New/Returning Tracking
// Run inside: sj10-products-backend vercel -> node gg.cjs

const fs = require('fs');
const path = require('path');

const ROOT = process.cwd();
function backup(full) {
  if (fs.existsSync(full) && !fs.existsSync(full + '.bak_b3')) {
    fs.copyFileSync(full, full + '.bak_b3');
  }
}
function writeFile(rel, content) {
  const full = path.join(ROOT, rel);
  backup(full);
  fs.writeFileSync(full, content.trimStart() + '\n', 'utf8');
  console.log('  [OK]   Updated', rel);
}
function patchFile(rel, fn) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return console.log('  [MISS] ', rel);
  const orig = fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n');
  backup(full);
  const next = fn(orig);
  if (next !== orig) {
    fs.writeFileSync(full, next, 'utf8');
    console.log('  [OK]   Patched', rel);
  } else {
    console.log('  [SKIP] ', rel);
  }
}

console.log('====================================================');
console.log('  BATCH 3A-1: PRODUCTS BACKEND (BOTS & ANALYTICS)');
console.log('====================================================');

// 1. api/index.js -> Redis-synced IP Ban (works across p1 & p2!) + clean first-IP extraction + expanded scraper blocking
patchFile('api/index.js', (s) => {
  const startMarker = '// ==========================================================\n// 🛡️ 1. AUTOMATED DYNAMIC IP BANNING SYSTEM (Memory-Based)';
  const endMarker = 'app.use(exploitAndBotScanner);';
  const startIdx = s.indexOf(startMarker);
  const endIdx = s.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    console.warn('  [WARN] Could not locate IP ban / bot scanner block in api/index.js');
    return s;
  }

  const upgradedSecurity = `// ==========================================================
// 🛡️ 1. AUTOMATED DYNAMIC IP BANNING SYSTEM (RAM + REDIS SHARED ACROSS p1 & p2)
// ==========================================================
const redisClient = require('../config/redis');
const bannedIPs = new Map();
const TRUSTED_SERVER_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', '129.154.42.80', '129.159.225.126', '129.159.235.244', '129.159.238.68', '140.245.212.0', '140.245.7.133']);

const getCleanClientIP = (req) => {
    const raw = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || (req.socket && req.socket.remoteAddress) || '';
    return String(raw).split(',')[0].trim();
};

setInterval(() => {
    const now = Date.now();
    for (const [ip, expiry] of bannedIPs.entries()) {
        if (now > expiry) bannedIPs.delete(ip);
    }
}, 30 * 60 * 1000);

const checkIPBanList = async (req, res, next) => {
    const clientIP = getCleanClientIP(req);
    if (!clientIP || TRUSTED_SERVER_IPS.has(clientIP)) return next();

    if (bannedIPs.has(clientIP)) {
        const expiry = bannedIPs.get(clientIP);
        if (Date.now() < expiry) {
            return res.status(403).json({
                error: "Your IP has been temporarily banned due to security policy violations."
            });
        }
        bannedIPs.delete(clientIP);
    }

    if (redisClient && redisClient.isOpen) {
        try {
            const isBanned = await redisClient.get('sj10:banned_ip:' + clientIP);
            if (isBanned) {
                bannedIPs.set(clientIP, Date.now() + 30 * 60 * 1000);
                return res.status(403).json({
                    error: "Your IP has been temporarily banned due to security policy violations."
                });
            }
        } catch (_) {}
    }
    next();
};
app.use(checkIPBanList);

const banIPAddress = (ip, reason, durationHours = 24) => {
    const clean = String(ip || '').split(',')[0].trim();
    if (!clean || TRUSTED_SERVER_IPS.has(clean)) return;
    const ttlSec = Math.max(60, Math.round(durationHours * 3600));
    bannedIPs.set(clean, Date.now() + ttlSec * 1000);
    if (redisClient && redisClient.isOpen && typeof redisClient.setEx === 'function') {
        redisClient.setEx('sj10:banned_ip:' + clean, ttlSec, String(reason || 'policy')).catch(() => {});
    }
    console.error(\`🚫 [IP BANNED] IP: \${clean} | Reason: \${reason} | Duration: \${durationHours} Hours\`);
};

// ==========================================================
// 🛡️ 2. HELMET & ADVANCED SECURITY HEADERS
// ==========================================================
app.use(helmet({
    crossOriginResourcePolicy: false,
}));

// ==========================================================
// 🤖 3. EXPLOIT SCANNER & BAD BOT BLOCKER (With Shared Auto-Ban)
// ==========================================================
const exploitAndBotScanner = (req, res, next) => {
    analyticsService.recordApiBotHit(req);
    const clientIP = getCleanClientIP(req);
    const userAgent = req.headers['user-agent'] || '';
    const pathLower = req.path.toLowerCase();

    // A. Exploit Attempts (WordPress, PHP, Env files, SQLi)
    const maliciousPaths = /(\\.env|wp-login|xmlrpc|wp-admin|select\\s+count|union\\s+select|eval\\(|concat\\()/i;
    if (maliciousPaths.test(pathLower) || maliciousPaths.test(req.url)) {
        banIPAddress(clientIP, \`Exploit scanning attempt on path: \${req.path}\`, 24);
        return res.status(403).json({ error: "Access Denied. Malicious activity detected." });
    }

    // B. Hard-block unmistakable scrapers & headless exploit tools (Keep Next SSR / Flutter / internal calls safe!)
    /* V2_SOCIAL_AI_BOTS */ const goodBots = /Googlebot|Bingbot|Slurp|DuckDuckBot|Baiduspider|YandexBot|WhatsApp|facebookexternalhit|Twitterbot|LinkedInBot|GPTBot|OAI-SearchBot|PerplexityBot|ClaudeBot|Applebot/i;
    const badBots = /curl|wget|python-requests|python-urllib|aiohttp|scrapy|httpx|postman|insomnia|libwww-perl|go-http-client|headlesschrome|puppeteer|playwright|selenium|phantomjs|zgrab|masscan|nikto|sqlmap|dirbuster|gobuster|nmap/i;

    if (badBots.test(userAgent) && !goodBots.test(userAgent)) {
        banIPAddress(clientIP, \`Automated scraping tool: \${userAgent.slice(0, 80)}\`, 12);
        return res.status(403).json({ error: "Access denied. Automated scraping is prohibited." });
    }

    next();
};
app.use(exploitAndBotScanner);`;

  return s.slice(0, startIdx) + upgradedSecurity + s.slice(endIdx + endMarker.length);
});

// 2. services/analyticsService.js -> Strict Bots vs Humans (with Datacenter/Cloud IP detection) + Country/ISP/LatLng + Rich Cold Logs + New/Returning
writeFile('services/analyticsService.js', `
const zlib = require('zlib');
const axios = require('axios');
const { S3Client, PutObjectCommand, GetObjectCommand, ListObjectsV2Command, DeleteObjectCommand } = require('@aws-sdk/client-s3');
const redis = require('../config/redis');
require('dotenv').config();

const R2_ENDPOINT = process.env.CF_ENDPOINT || (process.env.R2_REVIEW_ACCOUNT_ID ? 'https://' + process.env.R2_REVIEW_ACCOUNT_ID + '.r2.cloudflarestorage.com' : '');
const R2_KEY = process.env.CF_ACCESS_KEY_ID || process.env.R2_REVIEW_ACCESS_KEY || '';
const R2_SECRET = process.env.CF_SECRET_ACCESS_KEY || process.env.R2_REVIEW_SECRET_KEY || '';
const R2_BUCKET = process.env.CF_R2_BUCKET_NAME || process.env.ANALYTICS_R2_BUCKET || '';

const s3 = R2_ENDPOINT && R2_KEY && R2_SECRET ? new S3Client({
  region: 'auto',
  endpoint: R2_ENDPOINT,
  credentials: { accessKeyId: R2_KEY, secretAccessKey: R2_SECRET },
  forcePathStyle: true,
}) : null;

const LIVE_WINDOW_MS = 75 * 1000;
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
const HOT_RETENTION_MS = 24 * 60 * 60 * 1000;

const memLive = new Map();
const memDaySessions = new Map();
const ipRateGuard = new Map();

function getPKTDateStr(ts = Date.now()) {
  return new Date(ts + PKT_OFFSET_MS).toISOString().slice(0, 10);
}

function getPKTHourKey(ts = Date.now()) {
  const iso = new Date(ts + PKT_OFFSET_MS).toISOString();
  return iso.slice(0, 10) + '-' + iso.slice(11, 13);
}

const BOT_UA_REGEX =
  /bot|crawl|spider|slurp|ahrefs|semrush|mj12|dotbot|petalbot|yandex|baiduspider|bingbot|googlebot|duckduckbot|applebot|facebookexternalhit|facebot|whatsapp|telegrambot|twitterbot|linkedinbot|slackbot|discordbot|pinterest|screaming\\s?frog|headless|puppeteer|playwright|selenium|phantomjs|curl|wget|python|axios|node-fetch|undici|go-http-client|okhttp|aiohttp|postman|insomnia|uptime|statuscake|pingdom|lighthouse|gtmetrix|gptbot|oai-searchbot|chatgpt|claudebot|anthropic|perplexity|bytespider|adsbot|mediapartners|inspectiontool|bingpreview|zgrab|masscan|nmap|sqlmap/i;

const DATACENTER_ISP_REGEX =
  /amazon|aws|digitalocean|google cloud|googleusercontent|microsoft corporation|azure|oracle cloud|oracle corporation|hetzner|ovh|linode|vultr|alibaba|aliyun|tencent|contabo|hostinger|choopa|m247|datacamp|leaseweb|scaleway|clouvider|quadranet|kamatera|upcloud|huawei cloud|byteplus|servers\\.com|ionos/i;

function classifyBotName(ua = '', isDatacenter = false, country = '') {
  const s = String(ua || '').toLowerCase();
  if (s.includes('googlebot') || s.includes('adsbot') || s.includes('mediapartners') || s.includes('inspectiontool')) return 'Googlebot';
  if (s.includes('bingbot') || s.includes('bingpreview')) return 'Bingbot';
  if (s.includes('yandex')) return 'YandexBot';
  if (s.includes('ahrefs')) return 'AhrefsBot';
  if (s.includes('semrush')) return 'SemrushBot';
  if (s.includes('mj12') || s.includes('dotbot') || s.includes('petalbot') || s.includes('bytespider')) return 'Heavy SEO/Data Bot';
  if (s.includes('gptbot') || s.includes('chatgpt') || s.includes('oai-searchbot') || s.includes('claudebot') || s.includes('anthropic') || s.includes('perplexity')) return 'AI Crawler';
  if (s.includes('facebook') || s.includes('whatsapp') || s.includes('telegram') || s.includes('twitter') || s.includes('pinterest')) return 'Social Preview Bot';
  if (s.includes('headless') || s.includes('puppeteer') || s.includes('playwright') || s.includes('selenium') || s.includes('phantomjs') || s.includes('lighthouse')) return 'Headless/Automation';
  if (s.includes('curl') || s.includes('wget') || s.includes('python') || s.includes('axios') || s.includes('node-fetch') || s.includes('go-http-client') || s.includes('postman') || s.includes('aiohttp')) return 'Script/Scraper';
  if (isDatacenter) return country ? ('Cloud/VPS Bot (' + country + ')') : 'Cloud/VPS Bot';
  return 'Unverified/Other Bot';
}

const isRedisReady = () => Boolean(redis && redis.isOpen);

function extractClientIp(req) {
  return String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || '')
    .split(',')[0]
    .trim();
}

async function lookupIpGeoCached(ip) {
  if (!ip || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.') || ip.startsWith('10.')) {
    return null;
  }
  const cacheKey = 'sj10:ipgeo2:' + ip;
  if (isRedisReady()) {
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return cached === '__NONE__' ? null : JSON.parse(cached);
    } catch {}
  }
  try {
    const res = await axios.get('https://ipwho.is/' + encodeURIComponent(ip), { timeout: 1500 });
    if (res.data && res.data.success) {
      const conn = res.data.connection || {};
      const isp = String(conn.isp || conn.org || '');
      const org = String(conn.org || '');
      const geo = {
        city: res.data.city || '',
        region: res.data.region || '',
        country: res.data.country_code || 'PK',
        country_name: res.data.country || 'Pakistan',
        lat: typeof res.data.latitude === 'number' ? res.data.latitude : null,
        lng: typeof res.data.longitude === 'number' ? res.data.longitude : null,
        isp,
        org,
        asn: conn.asn || null,
        is_datacenter: DATACENTER_ISP_REGEX.test(isp + ' ' + org),
      };
      if (isRedisReady()) {
        await redis.set(cacheKey, JSON.stringify(geo), { EX: 604800 }).catch(() => {});
      }
      return geo;
    }
  } catch {}
  if (isRedisReady()) {
    await redis.set(cacheKey, '__NONE__', { EX: 1800 }).catch(() => {});
  }
  return null;
}

async function recordBotEvent({ ua = '', path = '/', ip = '', source = 'frontend', country = '', city = '', isp = '', isDatacenter = false }) {
  try {
    const nowMs = Date.now();
    const dateStr = getPKTDateStr(nowMs);
    const hourKey = getPKTHourKey(nowMs);
    const botName = classifyBotName(ua, isDatacenter, country);
    const cleanPath = String(path || '/').slice(0, 180);
    const cleanCountry = String(country || 'UNK').slice(0, 8);

    if (!isRedisReady()) return;

    const hBotStats = 'sj10:bots:hour:' + hourKey + ':stats';
    const hBotPaths = 'sj10:bots:hour:' + hourKey + ':paths';
    const hBotCountries = 'sj10:bots:hour:' + hourKey + ':countries';
    const dBotLog = 'sj10:bots:day:' + dateStr + ':recent';

    const logEntry = JSON.stringify({
      bot: botName,
      path: cleanPath,
      ip: String(ip || '').slice(0, 48),
      country: cleanCountry,
      city: String(city || '').slice(0, 60),
      isp: String(isp || '').slice(0, 80),
      source,
      ua: String(ua || '').slice(0, 140),
      time: new Date(nowMs).toISOString(),
    });

    await Promise.allSettled([
      redis.hIncrBy(hBotStats, 'total', 1),
      redis.hIncrBy(hBotStats, botName, 1),
      redis.expire(hBotStats, 129600),
      redis.hIncrBy(hBotCountries, cleanCountry, 1),
      redis.expire(hBotCountries, 129600),
      redis.zIncrBy(hBotPaths, 1, cleanPath),
      redis.expire(hBotPaths, 129600),
      redis.lPush(dBotLog, logEntry),
      redis.lTrim(dBotLog, 0, 299),
      redis.expire(dBotLog, 129600),
    ]);
  } catch {}
}

exports.recordApiBotHit = (req) => {
  const ua = String(req.headers['user-agent'] || '');
  if (!ua || !BOT_UA_REGEX.test(ua)) return;
  const ip = extractClientIp(req);
  const cfCountry = String(req.headers['cf-ipcountry'] || '').trim();
  const cfCity = String(req.headers['cf-ipcity'] || '').trim();
  setImmediate(() => {
    recordBotEvent({ ua, path: req.originalUrl || req.path, ip, source: 'api_crawler', country: cfCountry, city: cfCity }).catch(() => {});
  });
};

function isBotRequest(req, body = {}, ipGeo = null) {
  const ua = String(req.headers['user-agent'] || body.ua || '').trim();
  const hasSignedInUser = Boolean(body.user && body.user.id);

  if (!ua || ua.length < 15) return { isBot: true, ua, reason: 'missing_ua' };
  if (BOT_UA_REGEX.test(ua)) return { isBot: true, ua, reason: 'bot_ua' };
  if (body.webdriver === true || body.is_bot === true || body.event_type === 'bot_hit') return { isBot: true, ua, reason: 'webdriver' };

  // Guest traffic coming from cloud/VPS datacenter IPs (e.g. AWS/DigitalOcean/Oracle SG) -> classify as Bot!
  if (!hasSignedInUser && ipGeo && ipGeo.is_datacenter) {
    return { isBot: true, ua, reason: 'datacenter_ip', isDatacenter: true };
  }

  if (body.human_proof !== true) return { isBot: true, ua, reason: 'no_human_proof' };

  const ip = extractClientIp(req) || 'unknown';
  const now = Date.now();
  const rec = ipRateGuard.get(ip);
  if (!rec || now - rec.winStart > 60000) {
    ipRateGuard.set(ip, { winStart: now, count: 1 });
    if (ipRateGuard.size > 3000) {
      for (const [k, v] of ipRateGuard.entries()) {
        if (now - v.winStart > 60000) ipRateGuard.delete(k);
      }
    }
  } else {
    rec.count++;
    if (rec.count > 90) return { isBot: true, ua: 'RateAnomaly (' + ua.slice(0, 40) + ')', reason: 'rate_anomaly' };
  }

  return { isBot: false, ua };
}

function parseUserAgent(ua = '') {
  let type = 'Desktop';
  if (/ipad|tablet|playbook|silk/i.test(ua)) type = 'Tablet';
  else if (/mobile|iphone|ipod|android.*mobile|windows phone|blackberry/i.test(ua)) type = 'Mobile';

  let os = 'Other';
  if (/android/i.test(ua)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(ua)) os = 'iOS';
  else if (/windows/i.test(ua)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(ua)) os = 'macOS';
  else if (/linux/i.test(ua)) os = 'Linux';

  let browser = 'Other';
  if (/edg\\//i.test(ua)) browser = 'Edge';
  else if (/opr\\/|opera/i.test(ua)) browser = 'Opera';
  else if (/samsungbrowser/i.test(ua)) browser = 'Samsung Browser';
  else if (/chrome|crios/i.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/i.test(ua)) browser = 'Firefox';
  else if (/safari/i.test(ua)) browser = 'Safari';

  return { type, os, browser };
}

function parseReferrerSource(referrer = '') {
  const ref = String(referrer || '').trim().toLowerCase();
  if (!ref) return 'Direct';
  if (ref.includes('sj10.pk')) return 'Direct';
  if (ref.includes('google.')) return 'Google';
  if (ref.includes('facebook.') || ref.includes('fb.com') || ref.includes('l.facebook')) return 'Facebook';
  if (ref.includes('instagram.')) return 'Instagram';
  if (ref.includes('youtube.') || ref.includes('youtu.be')) return 'YouTube';
  if (ref.includes('tiktok.')) return 'TikTok';
  if (ref.includes('pinterest.')) return 'Pinterest';
  if (ref.includes('bing.')) return 'Bing';
  try {
    return new URL(ref).hostname.replace(/^www\\./, '');
  } catch {
    return 'Other';
  }
}

function extractLocationFromReq(req, body = {}, ipGeo = null) {
  const savedCity = String(body.city || '').trim();
  const fullPath = String(body.location_full_path || '').trim();
  const cfCity = String(req.headers['cf-ipcity'] || (ipGeo && ipGeo.city) || '').trim();
  const cfRegion = String(req.headers['cf-region'] || (ipGeo && ipGeo.region) || '').trim();
  const cfCountry = String(req.headers['cf-ipcountry'] || (ipGeo && ipGeo.country) || 'PK').trim();
  const countryName = (ipGeo && ipGeo.country_name) || (cfCountry === 'PK' ? 'Pakistan' : cfCountry === 'SG' ? 'Singapore' : cfCountry);
  const bodyHasGps = typeof body.lat === 'number' && typeof body.lng === 'number';
  const lat = bodyHasGps ? body.lat : (ipGeo && ipGeo.lat !== undefined ? ipGeo.lat : null);
  const lng = bodyHasGps ? body.lng : (ipGeo && ipGeo.lng !== undefined ? ipGeo.lng : null);
  const isDc = Boolean(ipGeo && ipGeo.is_datacenter);

  if (bodyHasGps) {
    return {
      city: savedCity || cfCity || 'Pakistan',
      region: cfRegion,
      country: cfCountry,
      country_name: countryName,
      full_path: fullPath || [savedCity || cfCity, cfRegion, countryName].filter(Boolean).join(', '),
      lat, lng,
      isp: (ipGeo && ipGeo.isp) || '',
      is_datacenter: isDc,
      source: 'gps_exact',
      accuracy_label: 'Exact GPS (User Allowed)',
    };
  }
  if (savedCity && savedCity.toLowerCase() !== 'pakistan') {
    return {
      city: savedCity,
      region: cfRegion,
      country: cfCountry,
      country_name: countryName,
      full_path: fullPath || savedCity,
      lat, lng,
      isp: (ipGeo && ipGeo.isp) || '',
      is_datacenter: isDc,
      source: 'user_saved',
      accuracy_label: 'Saved Address (Estimated Pin)',
    };
  }
  if (cfCity) {
    return {
      city: cfCity,
      region: cfRegion,
      country: cfCountry,
      country_name: countryName,
      full_path: [cfCity, cfRegion, countryName].filter(Boolean).join(', '),
      lat, lng,
      isp: (ipGeo && ipGeo.isp) || '',
      is_datacenter: isDc,
      source: ipGeo ? 'ip_geo' : 'cf_header',
      accuracy_label: 'Estimated City (ISP Hub)',
    };
  }
  return {
    city: countryName === 'Pakistan' ? 'Pakistan' : countryName,
    region: cfRegion,
    country: cfCountry,
    country_name: countryName,
    full_path: fullPath || countryName,
    lat, lng,
    isp: (ipGeo && ipGeo.isp) || '',
    is_datacenter: isDc,
    source: 'unknown',
    accuracy_label: 'Approximate Country Only',
  };
}

async function getSessionRecord(sessionId, dateStr) {
  if (isRedisReady()) {
    try {
      const rawLive = await redis.get('sj10:live:session:' + sessionId);
      if (rawLive) return JSON.parse(rawLive);
      const rawDay = await redis.hGet('sj10:day:' + dateStr + ':sessions', sessionId);
      if (rawDay) return JSON.parse(rawDay);
    } catch {}
  }
  if (memLive.has(sessionId)) return memLive.get(sessionId);
  const dayMap = memDaySessions.get(dateStr);
  if (dayMap && dayMap.has(sessionId)) return dayMap.get(sessionId);
  return null;
}

async function saveSessionRecord(session, dateStr) {
  const json = JSON.stringify(session);
  if (isRedisReady()) {
    try {
      await Promise.all([
        redis.set('sj10:live:session:' + session.session_id, json, { EX: 7200 }),
        redis.hSet('sj10:day:' + dateStr + ':sessions', session.session_id, json),
        redis.expire('sj10:day:' + dateStr + ':sessions', 129600),
        redis.zAdd('sj10:live:active', {
          score: new Date(session.last_seen).getTime(),
          value: session.session_id,
        }),
      ]);
      return;
    } catch {}
  }

  if (memLive.size > 500) memLive.clear();
  memLive.set(session.session_id, session);
  if (!memDaySessions.has(dateStr)) {
    if (memDaySessions.size > 2) memDaySessions.clear();
    memDaySessions.set(dateStr, new Map());
  }
  memDaySessions.get(dateStr).set(session.session_id, session);
}

// ==========================================
// INGEST EVENT (REAL HUMANS VS BOTS)
// ==========================================
exports.recordAnalyticsEvent = async (req, res) => {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(204).end(); }
  }
  if (!body || typeof body !== 'object') return res.status(204).end();

  const clientIp = extractClientIp(req);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const dateStr = getPKTDateStr(nowMs);
  const hourKey = getPKTHourKey(nowMs);

  const sessionId = String(body.session_id || '').trim().slice(0, 64);
  const visitorId = String(body.visitor_id || '').trim().slice(0, 64);
  const eventType = String(body.event_type || 'page_view').trim();

  try {
    let session = sessionId ? await getSessionRecord(sessionId, dateStr) : null;
    const ipGeo = (!session || !(session.location && session.location.isp)) ? await lookupIpGeoCached(clientIp) : null;

    const botCheck = isBotRequest(req, body, ipGeo);
    if (botCheck.isBot) {
      // Log ALL real bots, datacenter scrapers & rate anomalies into Bots Monitor
      if (botCheck.reason !== 'no_human_proof' || body.event_type === 'bot_hit') {
        await recordBotEvent({
          ua: botCheck.ua,
          path: body.path || '/',
          ip: clientIp,
          country: (ipGeo && ipGeo.country) || req.headers['cf-ipcountry'] || '',
          city: (ipGeo && ipGeo.city) || req.headers['cf-ipcity'] || '',
          isp: (ipGeo && ipGeo.isp) || '',
          isDatacenter: Boolean(botCheck.isDatacenter || (ipGeo && ipGeo.is_datacenter)),
          source: botCheck.isDatacenter ? 'cloud_datacenter' : 'frontend_bot',
        });
      }
      return res.status(204).end();
    }

    if (!sessionId || !visitorId) return res.status(204).end();

    const parsedUA = parseUserAgent(req.headers['user-agent'] || '');
    const loc = extractLocationFromReq(req, body, ipGeo);

    // Accurate Returning vs New check (Client visit_count > 1 OR Redis known visitor history)
    let isKnownPreviously = (parseInt(body.visit_count) || 1) > 1;
    if (!session && isRedisReady()) {
      try {
        const seenTodayOrBefore = await redis.sIsMember('sj10:known_humans', visitorId);
        if (seenTodayOrBefore) {
          const alreadyInToday = await redis.sIsMember('sj10:day:' + dateStr + ':visitors', visitorId);
          if (!alreadyInToday) isKnownPreviously = true;
        }
        await Promise.allSettled([
          redis.sAdd('sj10:known_humans', visitorId),
          redis.expire('sj10:known_humans', 90 * 86400),
          redis.sAdd('sj10:day:' + dateStr + ':visitors', visitorId),
          redis.expire('sj10:day:' + dateStr + ':visitors', 129600),
        ]);
      } catch {}
    }

    if (!session) {
      session = {
        session_id: sessionId,
        visitor_id: visitorId,
        visit_number: Math.max(1, parseInt(body.visit_count) || 1),
        is_returning: isKnownPreviously,
        is_logged_in: Boolean(body.user && body.user.id),
        user: body.user && body.user.id
          ? {
              id: String(body.user.id),
              full_name: String(body.user.full_name || 'User'),
              email: String(body.user.email || ''),
              phone_number: body.user.phone_number || null,
              brand_name: body.user.brand_name || null,
              profile_pic_url: body.user.profile_pic_url || null,
            }
          : null,
        device: {
          type: parsedUA.type,
          browser: parsedUA.browser,
          os: parsedUA.os,
          model: String(body.device_model || '').slice(0, 70) || null,
          gpu: String(body.gpu || '').slice(0, 90) || null,
          cpu_cores: body.cpu_cores || null,
          ram_gb: body.ram_gb || null,
          screen: String(body.screen || '').slice(0, 20),
          timezone: String(body.timezone || '').slice(0, 40) || null,
          language: String(body.language || '').slice(0, 20) || null,
          fingerprint: String(body.fingerprint || '').slice(0, 40) || null,
        },
        network: {
          ip: clientIp || null,
          isp: (ipGeo && ipGeo.isp) || null,
          is_datacenter: Boolean(ipGeo && ipGeo.is_datacenter),
          connection_type: (body.network && body.network.type) || null,
          effective_type: (body.network && body.network.effective_type) || null,
          downlink_mbps: (body.network && body.network.downlink_mbps !== undefined) ? body.network.downlink_mbps : null,
          rtt_ms: (body.network && body.network.rtt_ms !== undefined) ? body.network.rtt_ms : null,
          save_data: Boolean(body.network && body.network.save_data),
        },
        location: loc,
        referrer: parseReferrerSource(body.referrer),
        landing_page: String(body.path || '/').slice(0, 200),
        current_page: String(body.path || '/').slice(0, 200),
        current_title: String(body.title || '').slice(0, 140),
        current_ad_slug: body.ad_slug || null,
        active_page_instance: body.page_instance_id || null,
        status: 'active',
        tab_visible: body.tab_visible !== false,
        entry_time: nowIso,
        last_seen: nowIso,
        last_interaction_ms: nowMs,
        exit_time: null,
        duration_sec: 0,
        active_sec: 0,
        pageviews: 0,
        pages_visited: [],
        products_viewed: [],
        searches: [],
        leads: { phone: 0, whatsapp: 0, chat: 0, favorite: 0 },
        funnel: { add_to_cart: 0, buy_now: 0, checkout_start: 0, order_placed: 0 },
        timeline: [],
      };
    }

    if (body.user && body.user.id) {
      session.is_logged_in = true;
      session.user = {
        id: String(body.user.id),
        full_name: String(body.user.full_name || (session.user && session.user.full_name) || 'User'),
        email: String(body.user.email || (session.user && session.user.email) || ''),
        phone_number: body.user.phone_number || (session.user && session.user.phone_number) || null,
        brand_name: body.user.brand_name || (session.user && session.user.brand_name) || null,
        profile_pic_url: body.user.profile_pic_url || (session.user && session.user.profile_pic_url) || null,
      };
    } else if (body.logged_out === true) {
      session.is_logged_in = false;
    }

    if (session.device) {
      if (body.device_model) session.device.model = String(body.device_model).slice(0, 70);
      if (body.gpu) session.device.gpu = String(body.gpu).slice(0, 90);
      if (body.fingerprint) session.device.fingerprint = String(body.fingerprint).slice(0, 40);
      if (body.timezone) session.device.timezone = String(body.timezone).slice(0, 40);
      if (body.language) session.device.language = String(body.language).slice(0, 20);
    }

    session.network = {
      ip: clientIp || (session.network && session.network.ip) || null,
      isp: (ipGeo && ipGeo.isp) || (session.network && session.network.isp) || null,
      is_datacenter: Boolean((ipGeo && ipGeo.is_datacenter) || (session.network && session.network.is_datacenter)),
      connection_type: (body.network && body.network.type) || (session.network && session.network.connection_type) || null,
      effective_type: (body.network && body.network.effective_type) || (session.network && session.network.effective_type) || null,
      downlink_mbps: (body.network && body.network.downlink_mbps !== undefined) ? body.network.downlink_mbps : (session.network && session.network.downlink_mbps !== undefined ? session.network.downlink_mbps : null),
      rtt_ms: (body.network && body.network.rtt_ms !== undefined) ? body.network.rtt_ms : (session.network && session.network.rtt_ms !== undefined ? session.network.rtt_ms : null),
      save_data: Boolean(body.network && body.network.save_data),
    };

    if (loc.source === 'gps_exact' || loc.source === 'user_saved') {
      session.location = Object.assign({}, loc, { isp: loc.isp || (session.location && session.location.isp) || '' });
    } else if (!session.location || session.location.city === 'Pakistan' || session.location.source === 'unknown') {
      session.location = loc;
    }

    session.last_seen = nowIso;
    session.duration_sec = Math.max(0, Math.round((nowMs - new Date(session.entry_time).getTime()) / 1000));

    if (typeof body.active_delta_sec === 'number' && body.active_delta_sec > 0 && body.active_delta_sec <= 60) {
      session.active_sec = (session.active_sec || 0) + Math.round(body.active_delta_sec);
    }
    if (typeof body.tab_visible === 'boolean') session.tab_visible = body.tab_visible;
    if (body.has_interaction === true) session.last_interaction_ms = nowMs;
    if (!session.funnel) session.funnel = { add_to_cart: 0, buy_now: 0, checkout_start: 0, order_placed: 0 };

    const pushTimeline = (type, label, extra = {}) => {
      session.timeline.unshift(Object.assign({ type, label: String(label || '').slice(0, 140), time: nowIso }, extra));
      if (session.timeline.length > 50) session.timeline.length = 50;
    };

    const pagePath = String(body.path || session.current_page || '/').slice(0, 200);
    const pageTitle = String(body.title || '').slice(0, 140);

    const isStaleExit =
      eventType === 'session_exit' &&
      body.page_instance_id &&
      session.active_page_instance &&
      body.page_instance_id !== session.active_page_instance;

    if (eventType !== 'session_exit' && body.page_instance_id) {
      session.active_page_instance = body.page_instance_id;
    }

    if (eventType === 'page_view' || eventType === 'product_view') {
      session.status = 'active';
      session.current_page = pagePath;
      session.current_title = pageTitle;
      session.pageviews = (session.pageviews || 0) + 1;

      session.pages_visited.push({ path: pagePath, title: pageTitle, type: eventType, time: nowIso });
      if (session.pages_visited.length > 40) session.pages_visited.shift();

      if (eventType === 'product_view' && body.ad_slug) {
        session.current_ad_slug = String(body.ad_slug);
        const exists = session.products_viewed.find((p) => p.slug === body.ad_slug);
        if (!exists) {
          session.products_viewed.unshift({ slug: String(body.ad_slug), title: pageTitle || String(body.ad_slug), time: nowIso });
          if (session.products_viewed.length > 30) session.products_viewed.length = 30;
        }
        pushTimeline('product_view', pageTitle || body.ad_slug, { path: pagePath });
      } else {
        session.current_ad_slug = null;
        pushTimeline('page_view', pageTitle || pagePath, { path: pagePath });
      }
    } else if (eventType === 'search') {
      const q = String(body.query || '').trim().slice(0, 100);
      if (q) {
        session.searches.unshift({ query: q, results_count: body.results_count !== undefined ? body.results_count : null, time: nowIso });
        if (session.searches.length > 25) session.searches.length = 25;
        pushTimeline('search', 'Searched: "' + q + '"');
      }
    } else if (eventType === 'zero_result_search') {
      const q = String(body.query || '').trim().slice(0, 100);
      if (q) pushTimeline('zero_search', '0 Results for: "' + q + '"');
    } else if (eventType === 'add_to_cart' || eventType === 'buy_now' || eventType === 'checkout_start' || eventType === 'order_placed') {
      session.funnel[eventType] = (session.funnel[eventType] || 0) + 1;
      pushTimeline(eventType, eventType.replace(/_/g, ' ').toUpperCase() + ': ' + (body.title || pageTitle || pagePath), { path: pagePath });
    } else if (eventType === 'lead_call' || eventType === 'lead_whatsapp' || eventType === 'lead_chat' || eventType === 'favorite_add') {
      const leadKey = eventType === 'lead_call' ? 'phone' : (eventType === 'lead_whatsapp' ? 'whatsapp' : (eventType === 'lead_chat' ? 'chat' : 'favorite'));
      session.leads[leadKey] = (session.leads[leadKey] || 0) + 1;
      pushTimeline(eventType, leadKey.toUpperCase() + ' on ' + (pageTitle || pagePath), { path: pagePath });
    } else if (eventType === 'session_exit') {
      if (!isStaleExit) {
        session.status = 'exited';
        session.tab_visible = false;
        session.exit_time = nowIso;
        pushTimeline('exit', 'Left site after ' + session.duration_sec + 's');
      }
    } else if (eventType === 'heartbeat') {
      session.status = session.tab_visible ? 'active' : 'idle';
    }

    await saveSessionRecord(session, dateStr);

    if (isRedisReady()) {
      const hStatsKey = 'sj10:hour:' + hourKey + ':stats';
      const hVisitorsKey = 'sj10:hour:' + hourKey + ':visitors';
      const hSessionsKey = 'sj10:hour:' + hourKey + ':sessions';
      const hProductsKey = 'sj10:hour:' + hourKey + ':products';
      const hSearchesKey = 'sj10:hour:' + hourKey + ':searches';
      const hZeroKey = 'sj10:hour:' + hourKey + ':zero_searches';

      const ops = [
        redis.sAdd(hVisitorsKey, visitorId),
        redis.expire(hVisitorsKey, 129600),
        redis.sAdd(hSessionsKey, sessionId),
        redis.expire(hSessionsKey, 129600),
      ];

      if (eventType === 'page_view' || eventType === 'product_view') {
        ops.push(redis.hIncrBy(hStatsKey, 'pageviews', 1));
        ops.push(redis.expire(hStatsKey, 129600));
      }
      if (eventType === 'product_view' && body.ad_slug) {
        ops.push(redis.hIncrBy(hStatsKey, 'product_views', 1));
        ops.push(redis.zIncrBy(hProductsKey, 1, body.ad_slug + '|||' + (pageTitle || body.ad_slug)));
        ops.push(redis.expire(hProductsKey, 129600));
      }
      if (eventType === 'search' && body.query) {
        const qClean = String(body.query).trim().toLowerCase().slice(0, 80);
        ops.push(redis.hIncrBy(hStatsKey, 'searches', 1));
        ops.push(redis.zIncrBy(hSearchesKey, 1, qClean));
        ops.push(redis.expire(hSearchesKey, 129600));
      }
      if (eventType === 'zero_result_search' && body.query) {
        const qClean = String(body.query).trim().toLowerCase().slice(0, 80);
        ops.push(redis.hIncrBy(hStatsKey, 'zero_searches', 1));
        ops.push(redis.zIncrBy(hZeroKey, 1, qClean));
        ops.push(redis.expire(hZeroKey, 129600));
      }
      if (eventType === 'add_to_cart') ops.push(redis.hIncrBy(hStatsKey, 'add_to_cart', 1));
      if (eventType === 'buy_now') ops.push(redis.hIncrBy(hStatsKey, 'buy_now', 1));
      if (eventType === 'checkout_start') ops.push(redis.hIncrBy(hStatsKey, 'checkout_start', 1));
      if (eventType === 'order_placed') ops.push(redis.hIncrBy(hStatsKey, 'order_placed', 1));
      if (eventType === 'lead_whatsapp') ops.push(redis.hIncrBy(hStatsKey, 'leads_whatsapp', 1));
      if (eventType === 'favorite_add') ops.push(redis.hIncrBy(hStatsKey, 'favorites', 1));

      await Promise.allSettled(ops);

      if (eventType === 'session_exit' && !isStaleExit) {
        await redis.zRem('sj10:live:active', sessionId).catch(() => {});
      }
    } else if (eventType === 'session_exit' && !isStaleExit) {
      memLive.delete(sessionId);
    }
  } catch (err) {
    console.error('SJ10 Analytics Record Error:', err.message);
  }

  return res.status(204).end();
};

// ==========================================
// HOT -> SUMMARY + RICH COMPACT COLD ARCHIVE
// ==========================================
function buildDailySummary(dateStr, sessionsList = [], botData = null) {
  const uniqueVisitors = new Set();
  const loggedInVisitors = new Set();
  const guestVisitors = new Set();
  const returningVisitors = new Set();
  const newVisitors = new Set();
  const productMap = new Map();
  const pageMap = new Map();
  const searchMap = new Map();
  const zeroSearchMap = new Map();
  const visitorActivityMap = new Map();
  const devices = {}, browsers = {}, osMap = {}, cities = {}, countries = {}, isps = {}, referrers = {};
  const hourly = {};

  for (let h = 0; h < 24; h++) {
    const hh = String(h).padStart(2, '0');
    hourly[hh] = { visitors: new Set(), sessions: 0, pageviews: 0, product_views: 0, orders: 0 };
  }

  let pageviews = 0, productViews = 0, searches = 0, zeroSearches = 0;
  let addToCart = 0, buyNow = 0, checkoutStart = 0, orderPlaced = 0;
  let leadsWhatsapp = 0, favorites = 0, totalDuration = 0, totalActiveSec = 0;

  for (const s of sessionsList) {
    uniqueVisitors.add(s.visitor_id);
    if (s.is_logged_in) loggedInVisitors.add(s.visitor_id);
    else guestVisitors.add(s.visitor_id);
    if (s.is_returning) returningVisitors.add(s.visitor_id);
    else newVisitors.add(s.visitor_id);

    const devType = (s.device && s.device.type) || 'Desktop';
    const brName = (s.device && s.device.browser) || 'Other';
    const osName = (s.device && s.device.os) || 'Other';
    const cityName = (s.location && s.location.city) || 'Pakistan';
    const countryName = (s.location && (s.location.country_name || s.location.country)) || 'Pakistan';
    const ispName = (s.network && s.network.isp) || '';
    const refName = s.referrer || 'Direct';

    devices[devType] = (devices[devType] || 0) + 1;
    browsers[brName] = (browsers[brName] || 0) + 1;
    osMap[osName] = (osMap[osName] || 0) + 1;
    cities[cityName] = (cities[cityName] || 0) + 1;
    countries[countryName] = (countries[countryName] || 0) + 1;
    if (ispName) isps[ispName] = (isps[ispName] || 0) + 1;
    referrers[refName] = (referrers[refName] || 0) + 1;

    totalDuration += Number(s.duration_sec || 0);
    totalActiveSec += Number(s.active_sec || 0);
    pageviews += Number(s.pageviews || 0);

    // Track most active human visitor
    const vKey = s.is_logged_in && s.user?.id ? ('u:' + s.user.id) : ('g:' + s.visitor_id);
    const prevAct = visitorActivityMap.get(vKey) || {
      visitor_id: s.visitor_id,
      name: s.is_logged_in ? (s.user?.full_name || 'Signed-In User') : ('Guest ' + String(s.visitor_id || '').slice(0, 8)),
      is_logged_in: Boolean(s.is_logged_in),
      is_returning: Boolean(s.is_returning),
      city: cityName,
      country: countryName,
      pageviews: 0,
      duration_sec: 0,
      sessions: 0,
    };
    prevAct.pageviews += Number(s.pageviews || 0);
    prevAct.duration_sec += Number(s.duration_sec || 0);
    prevAct.sessions += 1;
    visitorActivityMap.set(vKey, prevAct);

    const entryMs = new Date(s.entry_time).getTime();
    const entryHour = getPKTHourKey(entryMs).slice(11, 13);
    if (hourly[entryHour]) {
      hourly[entryHour].visitors.add(s.visitor_id);
      hourly[entryHour].sessions++;
      hourly[entryHour].pageviews += Number(s.pageviews || 0);
    }

    for (const p of s.pages_visited || []) {
      pageMap.set(p.path, (pageMap.get(p.path) || 0) + 1);
      if (p.type === 'product_view') {
        productViews++;
        if (hourly[entryHour]) hourly[entryHour].product_views++;
      }
    }
    for (const pv of s.products_viewed || []) {
      const cur = productMap.get(pv.slug) || { slug: pv.slug, title: pv.title || pv.slug, views: 0 };
      cur.views++;
      productMap.set(pv.slug, cur);
    }
    for (const sq of s.searches || []) {
      const q = String(sq.query || '').toLowerCase().trim();
      if (!q) continue;
      searches++;
      searchMap.set(q, (searchMap.get(q) || 0) + 1);
      if (sq.results_count === 0) {
        zeroSearches++;
        zeroSearchMap.set(q, (zeroSearchMap.get(q) || 0) + 1);
      }
    }

    const l = s.leads || {};
    leadsWhatsapp += Number(l.whatsapp || 0);
    favorites += Number(l.favorite || 0);

    const fn = s.funnel || {};
    addToCart += Number(fn.add_to_cart || 0);
    buyNow += Number(fn.buy_now || 0);
    checkoutStart += Number(fn.checkout_start || 0);
    orderPlaced += Number(fn.order_placed || 0);
    if (hourly[entryHour]) hourly[entryHour].orders += Number(fn.order_placed || 0);
  }

  const totalSessions = sessionsList.length;
  const hourlySerialized = {};
  for (const [hh, obj] of Object.entries(hourly)) {
    hourlySerialized[hh] = {
      visitors: obj.visitors.size,
      sessions: obj.sessions,
      pageviews: obj.pageviews,
      product_views: obj.product_views,
      orders: obj.orders,
    };
  }

  return {
    date: dateStr,
    totals: {
      unique_visitors: uniqueVisitors.size,
      new_visitors: newVisitors.size,
      returning_visitors: returningVisitors.size,
      logged_in_visitors: loggedInVisitors.size,
      guest_visitors: guestVisitors.size,
      total_sessions: totalSessions,
      pageviews,
      product_views: productViews,
      searches,
      zero_searches: zeroSearches,
      add_to_cart: addToCart,
      buy_now: buyNow,
      checkout_start: checkoutStart,
      order_placed: orderPlaced,
      leads_whatsapp: leadsWhatsapp,
      favorites,
      avg_duration_sec: totalSessions > 0 ? Math.round(totalDuration / totalSessions) : 0,
      avg_active_sec: totalSessions > 0 ? Math.round(totalActiveSec / totalSessions) : 0,
    },
    bots: botData || { total: 0, breakdown: {}, countries: {}, top_paths: [] },
    hourly: hourlySerialized,
    top_users: Array.from(visitorActivityMap.values()).sort((a, b) => b.pageviews - a.pageviews).slice(0, 15),
    top_products: Array.from(productMap.values()).sort((a, b) => b.views - a.views).slice(0, 50),
    top_pages: Array.from(pageMap.entries()).map(([p, views]) => ({ path: p, views })).sort((a, b) => b.views - a.views).slice(0, 30),
    top_searches: Array.from(searchMap.entries()).map(([query, count]) => ({ query, count })).sort((a, b) => b.count - a.count).slice(0, 40),
    zero_result_searches: Array.from(zeroSearchMap.entries()).map(([query, count]) => ({ query, count })).sort((a, b) => b.count - a.count).slice(0, 40),
    devices, browsers, os: osMap, cities, countries, isps, referrers,
    updated_at: new Date().toISOString(),
  };
}

function toColdCompactRecords(sessionsList = []) {
  return sessionsList.map((s) => ({
    session_id: s.session_id,
    visitor_id: s.visitor_id,
    visit_number: s.visit_number || 1,
    is_returning: Boolean(s.is_returning),
    is_logged_in: Boolean(s.is_logged_in),
    user: s.user ? {
      id: s.user.id,
      full_name: s.user.full_name,
      email: s.user.email || '',
      phone_number: s.user.phone_number || null,
    } : null,
    location: {
      city: (s.location && s.location.city) || 'Pakistan',
      region: (s.location && s.location.region) || '',
      country: (s.location && s.location.country) || 'PK',
      country_name: (s.location && s.location.country_name) || 'Pakistan',
      full_path: (s.location && s.location.full_path) || 'Pakistan',
      lat: s.location && s.location.lat !== undefined ? s.location.lat : null,
      lng: s.location && s.location.lng !== undefined ? s.location.lng : null,
      source: (s.location && s.location.source) || 'unknown',
      accuracy_label: (s.location && s.location.accuracy_label) || 'Estimated City (ISP Hub)',
    },
    device: {
      type: (s.device && s.device.type) || 'Desktop',
      os: (s.device && s.device.os) || 'Other',
      browser: (s.device && s.device.browser) || 'Other',
      model: (s.device && s.device.model) || null,
      screen: (s.device && s.device.screen) || '',
      fingerprint: (s.device && s.device.fingerprint) || null,
    },
    network: {
      ip: (s.network && s.network.ip) || null,
      isp: (s.network && s.network.isp) || null,
      connection_type: (s.network && s.network.connection_type) || null,
      effective_type: (s.network && s.network.effective_type) || null,
      downlink_mbps: (s.network && s.network.downlink_mbps !== undefined) ? s.network.downlink_mbps : null,
      is_datacenter: Boolean(s.network && s.network.is_datacenter),
    },
    referrer: s.referrer || 'Direct',
    current_page: s.current_page || '/',
    entry_time: s.entry_time,
    last_seen: s.last_seen,
    duration_sec: s.duration_sec || 0,
    active_sec: s.active_sec || 0,
    pageviews: s.pageviews || 0,
    pages_visited: Array.isArray(s.pages_visited) ? s.pages_visited.slice(-15) : [],
    products_viewed: Array.isArray(s.products_viewed) ? s.products_viewed.slice(0, 10) : [],
    products_count: (s.products_viewed || []).length,
    searches: Array.isArray(s.searches) ? s.searches.slice(0, 10) : [],
    leads: s.leads || { phone: 0, whatsapp: 0, chat: 0, favorite: 0 },
    funnel: s.funnel || { add_to_cart: 0, buy_now: 0, checkout_start: 0, order_placed: 0 },
    orders: (s.funnel && s.funnel.order_placed) || 0,
    storage_tier: 'COLD',
  }));
}

async function getDaySessionsRaw(dateStr) {
  if (isRedisReady()) {
    try {
      const hashObj = await redis.hGetAll('sj10:day:' + dateStr + ':sessions');
      const values = Object.values(hashObj || {});
      if (values.length > 0) return values.map((v) => JSON.parse(v));
    } catch {}
  }
  if (memDaySessions.has(dateStr)) return Array.from(memDaySessions.get(dateStr).values());
  return null;
}

async function getDayBotSummary(dateStr) {
  const breakdown = {};
  const countries = {};
  const pathMap = new Map();
  let total = 0;
  if (!isRedisReady()) return { total: 0, breakdown: {}, countries: {}, top_paths: [] };
  for (let h = 0; h < 24; h++) {
    const hk = dateStr + '-' + String(h).padStart(2, '0');
    const [stats, cStats, paths] = await Promise.all([
      redis.hGetAll('sj10:bots:hour:' + hk + ':stats').catch(() => ({})),
      redis.hGetAll('sj10:bots:hour:' + hk + ':countries').catch(() => ({})),
      redis.zRangeWithScores('sj10:bots:hour:' + hk + ':paths', 0, 19, { REV: true }).catch(() => []),
    ]);
    for (const [k, v] of Object.entries(stats || {})) {
      const n = parseInt(v) || 0;
      if (k === 'total') total += n;
      else breakdown[k] = (breakdown[k] || 0) + n;
    }
    for (const [c, v] of Object.entries(cStats || {})) {
      countries[c] = (countries[c] || 0) + (parseInt(v) || 0);
    }
    for (const item of paths || []) {
      pathMap.set(item.value, (pathMap.get(item.value) || 0) + Number(item.score || 0));
    }
  }
  const top_paths = Array.from(pathMap.entries()).map(([p, count]) => ({ path: p, count })).sort((a, b) => b.count - a.count).slice(0, 25);
  return { total, breakdown, countries, top_paths };
}

async function uploadGzipJsonToR2(key, dataObj) {
  if (!s3 || !R2_BUCKET) return;
  const gzBuffer = zlib.gzipSync(Buffer.from(JSON.stringify(dataObj)));
  await s3.send(new PutObjectCommand({
    Bucket: R2_BUCKET,
    Key: key,
    Body: gzBuffer,
    ContentType: 'application/json',
    ContentEncoding: 'gzip',
    CacheControl: 'no-cache',
  }));
}

async function downloadGzipJsonFromR2(key) {
  if (!s3 || !R2_BUCKET) return null;
  try {
    const res = await s3.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: key }));
    const bytes = await res.Body.transformToByteArray();
    return JSON.parse(zlib.gunzipSync(Buffer.from(bytes)).toString('utf8'));
  } catch {
    return null;
  }
}

async function flushDateToHotAndSummary(dateStr) {
  const sessionsList = await getDaySessionsRaw(dateStr);
  const botData = await getDayBotSummary(dateStr);
  if ((!sessionsList || sessionsList.length === 0) && botData.total === 0) return 0;

  const summary = buildDailySummary(dateStr, sessionsList || [], botData);
  const uploads = [uploadGzipJsonToR2('analytics/summary/' + dateStr + '/summary.json.gz', summary)];
  if (sessionsList && sessionsList.length > 0) {
    uploads.push(uploadGzipJsonToR2('analytics/hot/' + dateStr + '/sessions.json.gz', sessionsList));
  }
  await Promise.all(uploads);
  return (sessionsList && sessionsList.length) || 0;
}

async function compactExpiredHotLogs() {
  if (!s3 || !R2_BUCKET) return 0;
  let compacted = 0;
  const todayStr = getPKTDateStr();
  try {
    const listRes = await s3.send(new ListObjectsV2Command({ Bucket: R2_BUCKET, Prefix: 'analytics/hot/' }));
    const items = listRes.Contents || [];
    for (const item of items) {
      if (!item.Key || !item.Key.endsWith('/sessions.json.gz')) continue;
      const parts = item.Key.split('/');
      const dateStr = parts[2];
      if (!dateStr || dateStr >= todayStr) continue;

      const ageMs = Date.now() - new Date(item.LastModified).getTime();
      if (ageMs < HOT_RETENTION_MS) continue;

      const hotSessions = await downloadGzipJsonFromR2(item.Key);
      if (Array.isArray(hotSessions) && hotSessions.length > 0) {
        const coldRecords = toColdCompactRecords(hotSessions);
        const existingSummary = await downloadGzipJsonFromR2('analytics/summary/' + dateStr + '/summary.json.gz');
        if (!existingSummary) {
          const summary = buildDailySummary(dateStr, hotSessions, await getDayBotSummary(dateStr));
          await uploadGzipJsonToR2('analytics/summary/' + dateStr + '/summary.json.gz', summary);
        }
        await uploadGzipJsonToR2('analytics/cold/' + dateStr + '.json.gz', coldRecords);
      }

      await s3.send(new DeleteObjectCommand({ Bucket: R2_BUCKET, Key: item.Key }));
      if (isRedisReady()) await redis.del('sj10:day:' + dateStr + ':sessions').catch(() => {});
      compacted++;
      console.log('❄️ [SJ10 Cold Compaction] Moved ' + dateStr + ' from Hot -> Cold & deleted Hot.');
    }
  } catch (err) {
    console.error('Compaction Warning:', err.message);
  }
  return compacted;
}

exports.flushAndCompactAnalytics = async () => {
  const todayStr = getPKTDateStr();
  const yesterdayStr = getPKTDateStr(Date.now() - 86400000);
  const flushedToday = await flushDateToHotAndSummary(todayStr);
  await flushDateToHotAndSummary(yesterdayStr);
  const compacted = await compactExpiredHotLogs();
  return { today: todayStr, flushedToday, compacted };
};

setInterval(async () => {
  if (!isRedisReady()) return;
  try {
    const lock = await redis.set('sj10:analytics:flush_lock', '1', { NX: true, EX: 300 });
    if (!lock) return;
    await exports.flushAndCompactAnalytics();
  } catch {}
}, 15 * 60 * 1000);
`);

console.log('\n✅ BATCH 3A-1 DONE! Deploy: node deploy-products.cjs');