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
  /bot|crawl|spider|slurp|ahrefs|semrush|mj12|dotbot|petalbot|yandex|baiduspider|bingbot|googlebot|duckduckbot|applebot|facebookexternalhit|facebot|whatsapp|telegrambot|twitterbot|linkedinbot|slackbot|discordbot|pinterest|screaming\s?frog|headless|puppeteer|playwright|selenium|phantomjs|curl|wget|python|axios|node-fetch|go-http-client|okhttp|postman|insomnia|uptime|statuscake|pingdom|lighthouse|gtmetrix|gptbot|oai-searchbot|chatgpt|claudebot|anthropic|perplexity|bytespider|adsbot|mediapartners|inspectiontool|bingpreview/i;

function classifyBotName(ua = '') {
  const s = String(ua || '').toLowerCase();
  if (s.includes('googlebot') || s.includes('adsbot') || s.includes('mediapartners') || s.includes('inspectiontool')) return 'Googlebot';
  if (s.includes('bingbot') || s.includes('bingpreview')) return 'Bingbot';
  if (s.includes('yandex')) return 'YandexBot';
  if (s.includes('ahrefs')) return 'AhrefsBot';
  if (s.includes('semrush')) return 'SemrushBot';
  if (s.includes('mj12') || s.includes('dotbot') || s.includes('petalbot') || s.includes('bytespider')) return 'Heavy SEO/Data Bot';
  if (s.includes('gptbot') || s.includes('chatgpt') || s.includes('oai-searchbot') || s.includes('claudebot') || s.includes('anthropic') || s.includes('perplexity')) return 'AI Crawler';
  if (s.includes('facebook') || s.includes('whatsapp') || s.includes('telegram') || s.includes('twitter') || s.includes('pinterest')) return 'Social Preview Bot';
  if (s.includes('headless') || s.includes('puppeteer') || s.includes('playwright') || s.includes('selenium') || s.includes('lighthouse')) return 'Headless/Automation';
  if (s.includes('curl') || s.includes('wget') || s.includes('python') || s.includes('axios') || s.includes('go-http-client') || s.includes('postman')) return 'Script/Scraper';
  return 'Other Bot';
}

const isRedisReady = () => Boolean(redis && redis.isOpen);

async function recordBotEvent({ ua = '', path = '/', ip = '', source = 'frontend' }) {
  try {
    const nowMs = Date.now();
    const dateStr = getPKTDateStr(nowMs);
    const hourKey = getPKTHourKey(nowMs);
    const botName = classifyBotName(ua);
    const cleanPath = String(path || '/').slice(0, 180);

    if (!isRedisReady()) return;

    const hBotStats = 'sj10:bots:hour:' + hourKey + ':stats';
    const hBotPaths = 'sj10:bots:hour:' + hourKey + ':paths';
    const dBotLog = 'sj10:bots:day:' + dateStr + ':recent';

    const logEntry = JSON.stringify({
      bot: botName,
      path: cleanPath,
      ip: String(ip || '').slice(0, 48),
      source: source,
      ua: String(ua || '').slice(0, 140),
      time: new Date(nowMs).toISOString(),
    });

    await Promise.allSettled([
      redis.hIncrBy(hBotStats, 'total', 1),
      redis.hIncrBy(hBotStats, botName, 1),
      redis.expire(hBotStats, 129600),
      redis.zIncrBy(hBotPaths, 1, cleanPath),
      redis.expire(hBotPaths, 129600),
      redis.lPush(dBotLog, logEntry),
      redis.lTrim(dBotLog, 0, 199),
      redis.expire(dBotLog, 129600),
    ]);
  } catch {}
}

exports.recordApiBotHit = (req) => {
  const ua = String(req.headers['user-agent'] || '');
  if (!ua || !BOT_UA_REGEX.test(ua)) return;
  const ip = extractClientIp(req);
  setImmediate(() => {
    recordBotEvent({ ua, path: req.originalUrl || req.path, ip, source: 'api_crawler' }).catch(() => {});
  });
};

function isBotRequest(req, body = {}) {
  const ua = String(req.headers['user-agent'] || '').trim();
  if (!ua || ua.length < 15) return { isBot: true, ua };
  if (BOT_UA_REGEX.test(ua)) return { isBot: true, ua };
  if (body.webdriver === true || body.is_bot === true || body.event_type === 'bot_hit') return { isBot: true, ua: body.ua || ua };
  if (body.human_proof !== true) return { isBot: true, ua };

  const ip = extractClientIp(req) || 'unknown';
  const now = Date.now();
  const rec = ipRateGuard.get(ip);
  if (!rec || now - rec.winStart > 60000) {
    ipRateGuard.set(ip, { winStart: now, count: 1 });
    if (ipRateGuard.size > 2000) {
      for (const [k, v] of ipRateGuard.entries()) {
        if (now - v.winStart > 60000) ipRateGuard.delete(k);
      }
    }
  } else {
    rec.count++;
    if (rec.count > 90) return { isBot: true, ua: 'RateAnomaly (' + ua.slice(0, 40) + ')' };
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
  if (/edg\//i.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/i.test(ua)) browser = 'Opera';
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
    return new URL(ref).hostname.replace(/^www\./, '');
  } catch {
    return 'Other';
  }
}

function extractClientIp(req) {
  return String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || '')
    .split(',')[0]
    .trim();
}

async function lookupIpGeoCached(ip) {
  if (!ip || ip === '127.0.0.1' || ip === '::1' || ip.startsWith('192.168.') || ip.startsWith('10.')) {
    return null;
  }
  const cacheKey = 'sj10:ipgeo:' + ip;
  if (isRedisReady()) {
    try {
      const cached = await redis.get(cacheKey);
      if (cached) return cached === '__NONE__' ? null : JSON.parse(cached);
    } catch {}
  }
  try {
    const res = await axios.get('https://ipwho.is/' + encodeURIComponent(ip), { timeout: 900 });
    if (res.data && res.data.success) {
      const geo = {
        city: res.data.city || '',
        region: res.data.region || '',
        country: res.data.country_code || 'PK',
        lat: typeof res.data.latitude === 'number' ? res.data.latitude : null,
        lng: typeof res.data.longitude === 'number' ? res.data.longitude : null,
        isp: (res.data.connection && (res.data.connection.isp || res.data.connection.org)) || '',
      };
      if (isRedisReady()) {
        await redis.set(cacheKey, JSON.stringify(geo), { EX: 604800 }).catch(() => {});
      }
      return geo;
    }
  } catch {}
  if (isRedisReady()) {
    await redis.set(cacheKey, '__NONE__', { EX: 3600 }).catch(() => {});
  }
  return null;
}

function extractLocationFromReq(req, body = {}, ipGeo = null) {
  const savedCity = String(body.city || '').trim();
  const fullPath = String(body.location_full_path || '').trim();
  const cfCity = String(req.headers['cf-ipcity'] || (ipGeo && ipGeo.city) || '').trim();
  const cfRegion = String(req.headers['cf-region'] || (ipGeo && ipGeo.region) || '').trim();
  const cfCountry = String(req.headers['cf-ipcountry'] || (ipGeo && ipGeo.country) || 'PK').trim();
  const lat = typeof body.lat === 'number' ? body.lat : (ipGeo && ipGeo.lat !== undefined ? ipGeo.lat : null);
  const lng = typeof body.lng === 'number' ? body.lng : (ipGeo && ipGeo.lng !== undefined ? ipGeo.lng : null);

  if (savedCity && savedCity.toLowerCase() !== 'pakistan') {
    return {
      city: savedCity,
      full_path: fullPath || savedCity,
      lat,
      lng,
      region: cfRegion || '',
      country: cfCountry,
      isp: (ipGeo && ipGeo.isp) || '',
      source: typeof body.lat === 'number' ? 'gps_exact' : 'user_saved',
    };
  }
  if (cfCity) {
    return {
      city: cfCity,
      full_path: cfRegion ? cfCity + ', ' + cfRegion : cfCity,
      lat,
      lng,
      region: cfRegion || '',
      country: cfCountry,
      isp: (ipGeo && ipGeo.isp) || '',
      source: ipGeo ? 'ip_geo' : 'cf_header',
    };
  }
  return {
    city: 'Pakistan',
    full_path: fullPath || 'Pakistan',
    lat,
    lng,
    region: cfRegion || '',
    country: cfCountry,
    isp: (ipGeo && ipGeo.isp) || '',
    source: 'unknown',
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
// INGEST EVENT (REAL HUMANS + SEPARATE BOTS)
// ==========================================
exports.recordAnalyticsEvent = async (req, res) => {
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { return res.status(204).end(); }
  }
  if (!body || typeof body !== 'object') return res.status(204).end();

  const botCheck = isBotRequest(req, body);
  if (botCheck.isBot) {
    if (body.event_type === 'bot_hit' || BOT_UA_REGEX.test(botCheck.ua)) {
      await recordBotEvent({
        ua: botCheck.ua,
        path: body.path || '/',
        ip: extractClientIp(req),
        source: 'frontend_bot',
      });
    }
    return res.status(204).end();
  }

  const sessionId = String(body.session_id || '').trim().slice(0, 64);
  const visitorId = String(body.visitor_id || '').trim().slice(0, 64);
  const eventType = String(body.event_type || 'page_view').trim();

  if (!sessionId || !visitorId) return res.status(204).end();

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const dateStr = getPKTDateStr(nowMs);
  const hourKey = getPKTHourKey(nowMs);

  try {
    let session = await getSessionRecord(sessionId, dateStr);
    const parsedUA = parseUserAgent(req.headers['user-agent'] || '');
    const clientIp = extractClientIp(req);
    const ipGeo = !session || !(session.location && session.location.isp) ? await lookupIpGeoCached(clientIp) : null;
    const loc = extractLocationFromReq(req, body, ipGeo);

    if (!session) {
      session = {
        session_id: sessionId,
        visitor_id: visitorId,
        visit_number: Math.max(1, parseInt(body.visit_count) || 1),
        is_returning: (parseInt(body.visit_count) || 1) > 1,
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
      connection_type: (body.network && body.network.type) || (session.network && session.network.connection_type) || null,
      effective_type: (body.network && body.network.effective_type) || (session.network && session.network.effective_type) || null,
      downlink_mbps: (body.network && body.network.downlink_mbps !== undefined) ? body.network.downlink_mbps : (session.network && session.network.downlink_mbps !== undefined ? session.network.downlink_mbps : null),
      rtt_ms: (body.network && body.network.rtt_ms !== undefined) ? body.network.rtt_ms : (session.network && session.network.rtt_ms !== undefined ? session.network.rtt_ms : null),
      save_data: Boolean(body.network && body.network.save_data),
    };

    if (loc.source === 'gps_exact' || loc.source === 'user_saved') {
      session.location = Object.assign({}, loc, { isp: loc.isp || (session.location && session.location.isp) || '' });
    } else if (!session.location || session.location.city === 'Pakistan') {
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
      if (q) {
        pushTimeline('zero_search', '0 Results for: "' + q + '"');
      }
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
// HOT -> SUMMARY + COLD COMPACTION & 24H HOT CLEANUP
// ==========================================
function buildDailySummary(dateStr, sessionsList = [], botData = null) {
  const uniqueVisitors = new Set();
  const loggedInVisitors = new Set();
  const guestVisitors = new Set();
  const returningVisitors = new Set();
  const productMap = new Map();
  const pageMap = new Map();
  const searchMap = new Map();
  const zeroSearchMap = new Map();
  const devices = {};
  const browsers = {};
  const osMap = {};
  const cities = {};
  const referrers = {};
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

    const devType = (s.device && s.device.type) || 'Desktop';
    const brName = (s.device && s.device.browser) || 'Other';
    const osName = (s.device && s.device.os) || 'Other';
    const cityName = (s.location && s.location.city) || 'Pakistan';
    const refName = s.referrer || 'Direct';

    devices[devType] = (devices[devType] || 0) + 1;
    browsers[brName] = (browsers[brName] || 0) + 1;
    osMap[osName] = (osMap[osName] || 0) + 1;
    cities[cityName] = (cities[cityName] || 0) + 1;
    referrers[refName] = (referrers[refName] || 0) + 1;

    totalDuration += Number(s.duration_sec || 0);
    totalActiveSec += Number(s.active_sec || 0);
    pageviews += Number(s.pageviews || 0);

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
      logged_in_visitors: loggedInVisitors.size,
      guest_visitors: guestVisitors.size,
      returning_visitors: returningVisitors.size,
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
    bots: botData || { total: 0, breakdown: {}, top_paths: [] },
    hourly: hourlySerialized,
    top_products: Array.from(productMap.values()).sort((a, b) => b.views - a.views).slice(0, 50),
    top_pages: Array.from(pageMap.entries()).map(([p, views]) => ({ path: p, views })).sort((a, b) => b.views - a.views).slice(0, 30),
    top_searches: Array.from(searchMap.entries()).map(([query, count]) => ({ query, count })).sort((a, b) => b.count - a.count).slice(0, 40),
    zero_result_searches: Array.from(zeroSearchMap.entries()).map(([query, count]) => ({ query, count })).sort((a, b) => b.count - a.count).slice(0, 40),
    devices,
    browsers,
    os: osMap,
    cities,
    referrers,
    updated_at: new Date().toISOString(),
  };
}

function toColdCompactRecords(sessionsList = []) {
  return sessionsList.map((s) => ({
    session_id: s.session_id,
    visitor_id: s.visitor_id,
    is_logged_in: Boolean(s.is_logged_in),
    user: s.user ? {
      id: s.user.id,
      full_name: s.user.full_name,
      email: s.user.email || '',
    } : null,
    location: { city: (s.location && s.location.city) || 'Pakistan', country: (s.location && s.location.country) || 'PK' },
    device: { type: (s.device && s.device.type) || 'Desktop', os: (s.device && s.device.os) || 'Other', browser: (s.device && s.device.browser) || 'Other' },
    referrer: s.referrer || 'Direct',
    entry_time: s.entry_time,
    last_seen: s.last_seen,
    duration_sec: s.duration_sec || 0,
    pageviews: s.pageviews || 0,
    products_count: (s.products_viewed || []).length,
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
  const pathMap = new Map();
  let total = 0;
  if (!isRedisReady()) return { total: 0, breakdown: {}, top_paths: [] };
  for (let h = 0; h < 24; h++) {
    const hk = dateStr + '-' + String(h).padStart(2, '0');
    const [stats, paths] = await Promise.all([
      redis.hGetAll('sj10:bots:hour:' + hk + ':stats').catch(() => ({})),
      redis.zRangeWithScores('sj10:bots:hour:' + hk + ':paths', 0, 19, { REV: true }).catch(() => []),
    ]);
    for (const [k, v] of Object.entries(stats || {})) {
      const n = parseInt(v) || 0;
      if (k === 'total') total += n;
      else breakdown[k] = (breakdown[k] || 0) + n;
    }
    for (const item of paths || []) {
      pathMap.set(item.value, (pathMap.get(item.value) || 0) + Number(item.score || 0));
    }
  }
  const top_paths = Array.from(pathMap.entries()).map(([p, count]) => ({ path: p, count })).sort((a, b) => b.count - a.count).slice(0, 25);
  return { total, breakdown, top_paths };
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

      // Delete Hot log after 24h & free Redis day key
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

// Distributed Background Worker (Every 15 Minutes, Only 1 PM2 Instance Runs via Redis Lock)
setInterval(async () => {
  if (!isRedisReady()) return;
  try {
    const lock = await redis.set('sj10:analytics:flush_lock', '1', { NX: true, EX: 300 });
    if (!lock) return;
    await exports.flushAndCompactAnalytics();
  } catch {}
}, 15 * 60 * 1000);
