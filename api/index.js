require('dotenv').config();
const express = require('express');
const cors = require('cors');
const compression = require('compression');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// Routes Import
const productRoutes = require('../routes/productRoutes');
const supplierRoutes = require('../routes/supplierRoutes');
const socialRoutes = require('../routes/socialRoutes');
const uploadRoutes = require('../routes/uploadRoutes');
const internalRoutes = require('../routes/internalRoutes');
const analyticsRoutes = require('../routes/analyticsRoutes');
const analyticsService = require('../services/analyticsService');

const app = express();

// Enable trust proxy for accurate IP detection on Vercel & Nginx
app.set('trust proxy', 1);

// Live Analytics Ingestion (Mounted ABOVE IP-Ban & Rate Limiter so heartbeats never trigger DDoS ban)
app.use('/api/analytics', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    else res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-internal-api-key');
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
}, express.text({ type: 'text/plain', limit: '64kb' }), express.json({ limit: '64kb' }), analyticsRoutes);

// ==========================================================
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
    console.error(`🚫 [IP BANNED] IP: ${clean} | Reason: ${reason} | Duration: ${durationHours} Hours`);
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
    const maliciousPaths = /(\.env|wp-login|xmlrpc|wp-admin|select\s+count|union\s+select|eval\(|concat\()/i;
    if (maliciousPaths.test(pathLower) || maliciousPaths.test(req.url)) {
        banIPAddress(clientIP, `Exploit scanning attempt on path: ${req.path}`, 24);
        return res.status(403).json({ error: "Access Denied. Malicious activity detected." });
    }

    // B. Hard-block unmistakable scrapers & headless exploit tools (Keep Next SSR / Flutter / internal calls safe!)
    /* V2_SOCIAL_AI_BOTS */ const goodBots = /Googlebot|Bingbot|Slurp|DuckDuckBot|Baiduspider|YandexBot|WhatsApp|facebookexternalhit|Twitterbot|LinkedInBot|GPTBot|OAI-SearchBot|PerplexityBot|ClaudeBot|Applebot/i;
    const badBots = /curl|wget|python-requests|python-urllib|aiohttp|scrapy|httpx|postman|insomnia|libwww-perl|go-http-client|headlesschrome|puppeteer|playwright|selenium|phantomjs|zgrab|masscan|nikto|sqlmap|dirbuster|gobuster|nmap/i;

    if (badBots.test(userAgent) && !goodBots.test(userAgent)) {
        banIPAddress(clientIP, `Automated scraping tool: ${userAgent.slice(0, 80)}`, 12);
        return res.status(403).json({ error: "Access denied. Automated scraping is prohibited." });
    }

    next();
};
app.use(exploitAndBotScanner);

// ==========================================================
// 📊 REAL-TIME PULSE-CHECK FOR MONITORING (P1 & P2 ONLY)
// ==========================================================
const os = require('os');
const { execSync } = require('child_process');

app.get('/api/internal/pulse-check', (req, res) => {
    // Security Key check
    if (req.headers['x-internal-api-key'] !== "Pakistanc456") {
        return res.status(403).send("Forbidden");
    }
    try {
        const disk = execSync("df -h / | tail -1 | awk '{print $2,$3,$4,$5}'").toString().trim().split(/\s+/);
        const totalMem = os.totalmem();
        const freeMem = os.freemem();
        const usedMem = totalMem - freeMem;
        
        res.json({
            cpu: `${os.loadavg()[0].toFixed(2)}%`,
            ram: {
                total: `${(totalMem / 1024/1024/1024).toFixed(2)} GB`,
                used: `${(usedMem / 1024/1024/1024).toFixed(2)} GB`,
                percent: Math.round((usedMem / totalMem) * 100)
            },
            disk: {
                total: disk[0] || 'N/A',
                used: disk[1] || 'N/A',
                available: disk[2] || 'N/A',
                percent: disk[3] || 'N/A'
            },
            uptime: `${(os.uptime() / 3600).toFixed(1)} Hours`
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==========================================================
// 🚥 4. RATE LIMITER (With Auto-Ban for Spammers)
// ==========================================================
const apiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 2500,
    skip: (req) => TRUSTED_SERVER_IPS.has(String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim()), // Limit each IP to 500 requests per window
    handler: (req, res, next, options) => {
        // 🚨 FIX: Cloudflare True-Client-IP prioritization
        const clientIP = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress;
        // Ban the IP for 6 hours if they hit the limit continuously
        // Soft 429 only - no 6h collateral CGNAT ban
        res.status(429).json({ error: options.message });
    },
    message: "Too many requests from this IP, please try again after 15 minutes."
});
app.use('/api/', apiLimiter);

// ==========================================================
// 🟢 5. SMART CORS POLICY
// ==========================================================
const allowedOrigins = [
  'http://localhost:3000', 
  'http://localhost:3001',   
  'https://www.sj10.pk',      
  'https://sj10.pk'           
];

app.use(cors({
  origin: function (origin, callback) {
    if (!origin || allowedOrigins.indexOf(origin) !== -1) {
      callback(null, true); 
    } else {
      console.warn(`CORS Blocked: Request from origin "${origin}" was denied.`);
      callback(new Error('Not allowed by CORS')); 
    }
  }
}));

// Middleware
app.use(express.json());
app.use(compression()); 

// Routes Mounting
app.use('/api/products', productRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/social', socialRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/internal', internalRoutes);

// Health Check
app.get('/', (req, res) => {
    res.json({ status: "SJ10 Products Service is Running & Heavily Secured 🚀🛡️" });
});

module.exports = app;

// Localhost server entry
if (require.main === module) {
    const PORT = process.env.PORT || 4000;
    app.listen(PORT, () => {
        console.log(`\n🚀 Server is running locally on: http://localhost:${PORT}`);
    });
}