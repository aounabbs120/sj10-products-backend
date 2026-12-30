# 📦 PROJECT EXPORT: sj10-products-backend vercel
- **Export Date:** 30/12/2026, 9:06:08 am- **Selected Files:** 40- **Total Lines:** 6,436- **Estimated AI Tokens:** ~71,863
## 🌳 PROJECT STRUCTURE
```text
sj10-products-backend vercel/
├── api/
│   └── index.js
├── config/
│   ├── database.js
│   ├── r2ReviewClient.js
│   └── redis.js
├── controllers/
│   ├── aiProductController.js
│   ├── autoCategoryScraper.js
│   ├── productController.js
│   ├── reviewController.js
│   ├── socialController.js
│   ├── supplierController.js
│   └── uploadController.js
├── middleware/
│   └── authenticateUser.js
├── routes/
│   ├── analyticsRoutes.js
│   ├── internalRoutes.js
│   ├── productRoutes.js
│   ├── socialRoutes.js
│   ├── supplierRoutes.js
│   └── uploadRoutes.js
├── scripts/
│   ├── generateKeywords.js
│   ├── migrate-map.js
│   └── migrate-women-shard.js
├── services/
│   └── analyticsService.js
├── utils/
│   ├── searchHelpers.js
│   └── shardHelper.js
├── .gitignore
├── checkMissingCategories.js
├── db_schema.json
├── debug.js
├── deploy-products.cjs
├── deploy.bat
├── links.txt
├── package.json
├── patch_products_stock.cjs
├── runScraper.js
├── seedKeywords.js
├── splitCategories.js
├── stress_test.js
├── syncMeili.js
├── test-db.js
└── vercel.json
```
## 📄 SOURCE FILES
### 📁 `.gitignore`
```
# Dependencies
node_modules/

# Environment Variables (VERY IMPORTANT: Never upload secrets!)
.env

# Vercel output
.vercel

# Mac/Windows system files
.DS_Store
Thumbs.db
```

### 📁 `api/index.js`
```javascript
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
// 🛡️ 1. AUTOMATED DYNAMIC IP BANNING SYSTEM (Memory-Based)
// ==========================================================
const bannedIPs = new Map();
const TRUSTED_SERVER_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', '129.154.42.80', '129.159.225.126', '129.159.235.244', '129.159.238.68', '140.245.212.0', '140.245.7.133']); // Stores banned IPs and unban timestamps

// Clean up expired bans every 30 minutes to free memory
setInterval(() => {
    const now = Date.now();
    for (const [ip, expiry] of bannedIPs.entries()) {
        if (now > expiry) bannedIPs.delete(ip);
    }
}, 30 * 60 * 1000);

// IP Ban Middleware
const checkIPBanList = (req, res, next) => {
    const rawIp = String(req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim();
    if (TRUSTED_SERVER_IPS.has(rawIp)) return next();
    // 🚨 FIX: Cloudflare True-Client-IP prioritization
    const clientIP = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress;
    
    if (bannedIPs.has(clientIP)) {
        const expiry = bannedIPs.get(clientIP);
        if (Date.now() < expiry) {
            console.warn(`🚨 [BANNED ACCESS ATTEMPT] Blocked IP: ${clientIP} on path: ${req.path}`);
            return res.status(403).json({ 
                error: "Your IP has been temporarily banned due to security policy violations." 
            });
        } else {
            bannedIPs.delete(clientIP); // Ban expired, remove from list
        }
    }
    next();
};
app.use(checkIPBanList);

// Function to manually trigger an IP Ban
const banIPAddress = (ip, reason, durationHours = 24) => {
    if (!ip || TRUSTED_SERVER_IPS.has(String(ip).trim())) return;
    const expiryTime = Date.now() + (durationHours * 60 * 60 * 1000);
    bannedIPs.set(ip, expiryTime);
    console.error(`🚫 [IP BANNED] IP: ${ip} | Reason: ${reason} | Duration: ${durationHours} Hours`);
};

// ==========================================================
// 🛡️ 2. HELMET & ADVANCED SECURITY HEADERS
// ==========================================================
app.use(helmet({
    crossOriginResourcePolicy: false, // Prevents media loading blocks on frontend
}));

// ==========================================================
// 🤖 3. EXPLOIT SCANNER & BAD BOT BLOCKER (With Auto-Ban)
// ==========================================================
const exploitAndBotScanner = (req, res, next) => {
    analyticsService.recordApiBotHit(req);
    // 🚨 FIX: Cloudflare True-Client-IP prioritization
    const clientIP = req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for'] || req.ip || req.socket.remoteAddress;
    const userAgent = req.headers['user-agent'] || '';
    const path = req.path.toLowerCase();

    // A. Detect Exploit Attempts (WordPress, PHP, Env files, SQL injection patterns)
    const maliciousPaths = /(\.env|wp-login|xmlrpc|wp-admin|select\s+count|union\s+select|eval\(|concat\()/i;
    
    if (maliciousPaths.test(path) || maliciousPaths.test(req.url)) {
        banIPAddress(clientIP, `Exploit scanning attempt on path: ${req.path}`, 24);
        return res.status(403).json({ error: "Access Denied. Malicious activity detected." });
    }

    // B. Detect Bad Scrapers & Bots (Allow Googlebot, Bingbot)
    /* V2_SOCIAL_AI_BOTS */ const goodBots = /Googlebot|Bingbot|Slurp|DuckDuckBot|Baiduspider|YandexBot|WhatsApp|facebookexternalhit|Twitterbot|LinkedInBot|GPTBot|OAI-SearchBot|PerplexityBot|ClaudeBot|Applebot/i;
    const badBots = /curl|wget|python|scrapy|httpx|postman|insomnia|libwww-perl|go-http-client|java/i;

    if (badBots.test(userAgent) && !goodBots.test(userAgent)) {
        // Auto-ban aggressive scrapers for 12 hours
        banIPAddress(clientIP, `Automated scraping tool: ${userAgent}`, 12);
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
```

### 📁 `checkMissingCategories.js`
```javascript
// checkMissingCategories.js
require('dotenv').config();
const db = require('./config/database'); // Apna DB path check kar lein

async function getMissingCategoriesReport() {
    console.log("\n========================================================================");
    console.log("🔍 SCANNING DATABASE FOR SUBCATEGORIES WITH LESS THAN 10 PRODUCTS...");
    console.log("========================================================================\n");

    try {
        // 1. Fetch Subcategories & Parent Categories from db.inventory (MySQL)
        const [subCategories] = await db.inventory.query(`
            SELECT 
                c1.id AS sub_id, 
                c1.name AS sub_name, 
                c2.name AS parent_name 
            FROM categories c1 
            JOIN categories c2 ON c1.parent_id = c2.id 
            WHERE c1.parent_id IS NOT NULL 
            ORDER BY c2.name ASC, c1.name ASC
        `);

        if (!subCategories || subCategories.length === 0) {
            console.log("❌ No subcategories found in db.inventory categories table!");
            process.exit(0);
        }

        // 2. Fetch Product Counts per Category ID from db.oracle (Postgres)
        const pgResult = await db.oracle.query(`
            SELECT category_id, COUNT(*) as total_products 
            FROM products 
            WHERE category_id IS NOT NULL 
            GROUP BY category_id
        `);

        // Create a Map for fast lookup (Converting IDs to String for safety)
        const productCountMap = new Map();
        pgResult.rows.forEach(row => {
            if (row.category_id) {
                productCountMap.set(String(row.category_id).trim(), parseInt(row.total_products));
            }
        });

        // 3. Filter Subcategories where count < 10
        const missingCategories = [];

        subCategories.forEach(cat => {
            const count = productCountMap.get(String(cat.sub_id).trim()) || 0;
            
            if (count < 10) {
                missingCategories.push({
                    'Sub ID': cat.sub_id,
                    'Main Category': cat.parent_name,
                    'Subcategory Name': cat.sub_name,
                    'Products in DB': count
                });
            }
        });

        // 4. Output Results in Terminal
        console.log(`📊 Total Subcategories in DB: ${subCategories.length}`);
        console.log(`⚠️  Subcategories needing products (< 10 products): ${missingCategories.length}\n`);

        if (missingCategories.length === 0) {
            console.log("🎉 ALL SUBCATEGORIES HAVE 10 OR MORE PRODUCTS! No category is empty.\n");
        } else {
            // Displays beautiful native CLI table
            console.table(missingCategories);
        }

    } catch (error) {
        console.error("💥 Error generating report:", error.message);
    } finally {
        process.exit(0);
    }
}

getMissingCategoriesReport();
```

### 📁 `config/database.js`
```javascript
require('dotenv').config();
const mysql = require('mysql2/promise');
const { Pool } = require('pg'); // Naya Postgres Driver
const { URL } = require('url');

// --- Helper for MySQL Pools (TiDB) ---
const createMysqlPool = (connectionUrl) => {
    if (!connectionUrl) return null;
    try {
        const url = new URL(connectionUrl);
        return mysql.createPool({
            host: url.hostname,
            user: url.username,
            password: url.password,
            database: url.pathname.substring(1),
            port: url.port || 4000,
            ssl: { rejectUnauthorized: true },
            waitForConnections: true,
            connectionLimit: 5,
            enableKeepAlive: true
        });
    } catch (error) {
        console.error(`🔴 MySQL Config Error:`, error.message);
        return null;
    }
};

const pools = {
    // 🟢 1. NAYA ORACLE POSTGRES POOL (Sirf is line ko note karein)
    oracle: new Pool({
        connectionString: process.env.DB_ORACLE_PRODUCTS_URL,
        ssl: false
    }),

    // 🟡 2. PURANE MYSQL POOLS (Categories/Banners/Suppliers)
    inventory: createMysqlPool(process.env.DB_INVENTORY_URL),
    suppliers: createMysqlPool(process.env.DB_SUPPLIERS_URL),
    reviews: createMysqlPool(process.env.DB_REVIEWS_URL),
    db_social: createMysqlPool(process.env.DB_SOCIAL_URL),
    users: createMysqlPool(process.env.DB_USERS_URL)
};

module.exports = pools;
```

### 📁 `config/r2ReviewClient.js`
```javascript
// api/config/r2ReviewClient.js
const { S3Client } = require('@aws-sdk/client-s3');
require('dotenv').config();

const r2ReviewClient = new S3Client({
    region: 'auto',
    endpoint: `https://${process.env.R2_REVIEW_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
        accessKeyId: process.env.R2_REVIEW_ACCESS_KEY,
        secretAccessKey: process.env.R2_REVIEW_SECRET_KEY,
    },
});

module.exports = r2ReviewClient;
```

### 📁 `config/redis.js`
```javascript
// config/redis.js
const redis = require('redis');
require('dotenv').config();

const client = redis.createClient({
    url: process.env.REDIS_URL
});

client.on('error', (err) => console.error('🔴 [REDIS] Error:', err.message));
client.on('connect', () => console.log('⚡ Connected to Centralized Redis Successfully!'));

// Smart Wrapper: Localhost par testing ke waqt Cache Read ko Bypass karein
const originalGet = client.get.bind(client);
client.get = async (key) => {
    if (process.env.DISABLE_REDIS === 'true') {
        return null; // Forces 100% DB fresh hits on localhost!
    }
    return await originalGet(key);
};

// 🚨 NEW HACK: Bypass Cache Writing during local testing
const originalSetEx = client.setEx.bind(client);
client.setEx = async (key, seconds, value) => {
    if (process.env.DISABLE_REDIS === 'true') {
        return 'OK'; // Skip writing to Redis during local testing
    }
    return await originalSetEx(key, seconds, value);
};

// 🚨 NEW HACK: Bypass Hash Writing during local testing
const originalHSet = client.hSet ? client.hSet.bind(client) : null;
if (originalHSet) {
    client.hSet = async (key, field, value) => {
        if (process.env.DISABLE_REDIS === 'true') {
            return 1; // Skip writing to Redis
        }
        return await originalHSet(key, field, value);
    };
}

(async () => {
    try { await client.connect(); } 
    catch (e) { console.error('🔴 Redis connection failed:', e.message); }
})();

module.exports = client;
```

### 📁 `controllers/aiProductController.js`
```javascript
const db = require('../config/database');
const redis = require('../config/redis');
const meiliPkg = require('meilisearch');
const MeiliSearch = meiliPkg.Meilisearch || meiliPkg.MeiliSearch || meiliPkg.default || meiliPkg;
const { hasWholeWord, toPgWordRegex, checkGenderFit, getCachedSearchMeta, getHmGetViews } = require('../utils/searchHelpers');

const meiliClient = new MeiliSearch({
    host: process.env.MEILI_HOST || 'http://129.159.225.126:7700',
    apiKey: process.env.MEILI_API_KEY || 'Sj10MeiliSuperKey2026'
});

const BASE_SITE = 'https://www.sj10.pk';

const calculateProductDeliveryFee = (packageInfo) => {
    let length = 12, width = 10, height = 2, weight = 0.5;
    if (packageInfo && typeof packageInfo === 'string') {
        const lower = packageInfo.toLowerCase();
        const kgMatch = lower.match(/(\d+(\.\d+)?)\s*kg/);
        const gMatch = lower.match(/(\d+(\.\d+)?)\s*g/);
        if (kgMatch) weight = parseFloat(kgMatch[1]);
        else if (gMatch) weight = parseFloat(gMatch[1]) / 1000;
        const dims = lower.match(/(\d+(\.\d+)?)\s*[x*]\s*(\d+(\.\d+)?)\s*[x*]\s*(\d+(\.\d+)?)/);
        if (dims) { length = parseFloat(dims[1]); width = parseFloat(dims[3]); height = parseFloat(dims[5]); }
    }
    const vol = (length * width * height) / 5000;
    const cw = weight > 1.0 ? Math.max(weight, vol) : weight;
    if (cw <= 0.5) return 200; if (cw <= 1.0) return 250; if (cw <= 2.0) return 300;
    if (cw <= 3.0) return 350; if (cw <= 4.0) return 400; if (cw <= 5.0) return 450;
    if (cw > 20) return 1500;
    return 450 + (Math.ceil(cw - 5) * 100);
};

const parseListField = (val) => {
    if (!val) return [];
    try {
        const arr = typeof val === 'string' && val.trim().startsWith('[') ? JSON.parse(val) : String(val).split(',');
        return (Array.isArray(arr) ? arr : []).map((x) => String(x || '').replace(/["\[\]]/g, '').trim()).filter((x) => x && x.toLowerCase() !== 'null' && x.toLowerCase() !== 'standard');
    } catch (_) { return []; }
};

const cleanDesc = (txt) => String(txt || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 700);

exports.aiSearchProducts = async (req, res) => {
    try {
        const { query = '', coreItem = '', gender = '', altQueries = [], minPrice = 0, maxPrice = 0, sort = 'viral', limit = 7 } = req.body || {};
        const rawQ = String(query || '').trim();
        const coreStr = String(coreItem || '').trim().toLowerCase();
        const genderNorm = ['men', 'women', 'kids'].includes(String(gender || '').toLowerCase()) ? String(gender).toLowerCase() : '';
        const maxItems = Math.min(7, Math.max(1, parseInt(limit, 10) || 7));
        const minP = Math.max(0, parseFloat(minPrice) || 0);
        const maxP = Math.max(0, parseFloat(maxPrice) || 0);

        if (!rawQ) return res.status(200).json({ success: true, totalFound: 0, products: [], searchUrl: BASE_SITE + '/explore' });

        const cacheKey = 'ai_prod_v6_' + [rawQ, coreStr, genderNorm, minP, maxP, sort, maxItems].join('_').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
        if (redis && typeof redis.get === 'function') {
            try { const c = await redis.get(cacheKey); if (c) return res.status(200).json(JSON.parse(c)); } catch (_) {}
        }

        const allTokens = rawQ.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);
        const coreTokens = (coreStr || rawQ).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);
        const extraTokens = allTokens.filter((t) => !coreTokens.includes(t));

        const strippedTrendQ = rawQ.toLowerCase().replace(/\b(trending|viral|popular|best|selling|bestselling|top|rated|ranking|rank|hot|famous|products?|items?|sj10)\b/g, ' ').replace(/\s+/g, ' ').trim();
        const isTrendingMode = strippedTrendQ.length < 2 && /\b(trending|viral|popular|best|selling|bestselling|top|rank|hot|famous)\b/i.test(rawQ);

        const meta = await getCachedSearchMeta(db, redis);
        const promotedSet = new Set(meta.promotedIds || []);
        const catFullById = new Map();
        const coreCatIds = new Set();
        const altCatIds = new Set();
        const altList = Array.isArray(altQueries) ? altQueries.map((x) => String(x || '').toLowerCase().trim()).filter(Boolean) : [];
        const altTokens = altList.join(' ').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);

        for (const c of (meta.categories || [])) {
            catFullById.set(c.id, c.fullName || c.name);
            if (!isTrendingMode) {
                const cLow = c.name.toLowerCase();
                if (coreTokens.some((tk) => hasWholeWord(cLow, tk))) coreCatIds.add(c.id);
                else if (altTokens.some((tk) => hasWholeWord(cLow, tk))) altCatIds.add(c.id);
            }
        }

        let candidateIds = [];
        if (isTrendingMode && db.oracle) {
            const [revTop, favTop, viewTop] = await Promise.all([
                db.reviews ? db.reviews.query('SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 60').then(([r]) => (r || []).map((x) => String(x.product_id || '').trim())).catch(() => []) : Promise.resolve([]),
                (db.db_social || db.social) ? (db.db_social || db.social).query('SELECT product_id, COUNT(*) AS fc FROM product_favorites GROUP BY product_id ORDER BY fc DESC LIMIT 60').then(([r]) => (r || []).map((x) => String(x.product_id || '').trim())).catch(() => []) : Promise.resolve([]),
                db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' ORDER BY views DESC LIMIT 80").then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => [])
            ]);
            candidateIds = [...new Set([...meta.promotedIds.slice(0, 60), ...revTop, ...favTop, ...viewTop])].filter(Boolean).slice(0, 160);
        } else {
            const searchPrimary = coreStr || rawQ;
            const catIdsArr = Array.from(coreCatIds);
            const [mCore, cCore, pgCore] = await Promise.all([
                (async () => {
                    try {
                        const r = await meiliClient.index('products').search(searchPrimary, { limit: 120, matchingStrategy: 'all', attributesToRetrieve: ['id'] });
                        let hits = (r.hits || []).map((h) => String(h.id).trim());
                        if (hits.length < 10) {
                            const r2 = await meiliClient.index('products').search(searchPrimary, { limit: 100, matchingStrategy: 'last', attributesToRetrieve: ['id'] });
                            hits = [...new Set([...hits, ...(r2.hits || []).map((h) => String(h.id).trim())])];
                        }
                        return hits;
                    } catch (_) { return []; }
                })(),
                (catIdsArr.length > 0 && db.oracle)
                    ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND category_id = ANY($1::text[]) ORDER BY views DESC LIMIT 80", [catIdsArr]).then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => [])
                    : Promise.resolve([]),
                // FIXED: Both \m AND \M word boundaries so 'bra' NEVER matches 'braided'!
                (db.oracle && coreTokens.length > 0)
                    ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND (" + coreTokens.map((_, i) => 'title ~* $' + (i + 1)).join(' OR ') + ') LIMIT 80', coreTokens.map((t) => toPgWordRegex(t))).then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => [])
                    : Promise.resolve([])
            ]);
            candidateIds = [...new Set([...cCore, ...pgCore, ...mCore])];

            if (candidateIds.length < 5 && (altList.length > 0 || altCatIds.size > 0)) {
                const altCatArr = Array.from(altCatIds);
                const [mAlt, cAlt] = await Promise.all([
                    altList.length > 0 ? meiliClient.index('products').search(altList.slice(0, 3).join(' '), { limit: 80, attributesToRetrieve: ['id'] }).then((r) => (r.hits || []).map((h) => String(h.id).trim())).catch(() => []) : Promise.resolve([]),
                    (altCatArr.length > 0 && db.oracle) ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND category_id = ANY($1::text[]) ORDER BY views DESC LIMIT 60", [altCatArr]).then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => []) : Promise.resolve([])
                ]);
                candidateIds = [...new Set([...candidateIds, ...cAlt, ...mAlt])];
            }
        }

        const uniqueIds = [...new Set(candidateIds)].slice(0, 160);
        if (uniqueIds.length === 0) return res.status(200).json({ success: true, totalFound: 0, isRelatedFallback: false, products: [], searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ) });

        const placeholders = uniqueIds.map((_, i) => '$' + (i + 1)).join(',');
        const pRes = await db.oracle.query(
            "SELECT id, title, slug, sku, price, discounted_price, quantity, status, views, supplier_id, category_id, warranty_type, warranty_details, package_information, description, colors, sizes, brand FROM products WHERE id IN (" + placeholders + ") AND status = 'in_stock'",
            uniqueIds
        );
        let rows = pRes.rows || [];
        if (minP > 0 || maxP > 0) rows = rows.filter((p) => { const sp = parseFloat(p.discounted_price || p.price || 0); return (!minP || sp >= minP) && (!maxP || sp <= maxP); });
        if (rows.length === 0) return res.status(200).json({ success: true, totalFound: 0, isRelatedFallback: false, products: [], searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ) });

        const exactIds = rows.map((r) => String(r.id).trim());
        const supIds = [...new Set(rows.map((r) => String(r.supplier_id || '').trim()).filter(Boolean))];
        const reviewMap = new Map(); const favMap = new Map(); const supMap = new Map();

        // INDEXED TiDB queries (no LOWER(TRIM())!) + hmGet real-time views
        const [, , , viewBuffer] = await Promise.all([
            db.reviews ? db.reviews.query('SELECT product_id, avg_rating, review_count FROM product_ratings WHERE product_id IN (?)', [exactIds])
                .then(([r]) => (r || []).forEach((x) => reviewMap.set(String(x.product_id).trim().toLowerCase(), x))).catch(() => {}) : Promise.resolve(),
            (db.db_social || db.social) ? (db.db_social || db.social).query('SELECT product_id, COUNT(*) AS c FROM product_favorites WHERE product_id IN (?) GROUP BY product_id', [exactIds])
                .then(([f]) => (f || []).forEach((x) => favMap.set(String(x.product_id).trim().toLowerCase(), parseInt(x.c || 0, 10)))).catch(() => {}) : Promise.resolve(),
            (db.suppliers && supIds.length > 0) ? db.suppliers.query('SELECT id, brand_name, full_name, verified_status, city, average_rating FROM suppliers WHERE id IN (?)', [supIds])
                .then(([s]) => (s || []).forEach((x) => supMap.set(String(x.id).trim().toLowerCase(), x))).catch(() => {}) : Promise.resolve(),
            getHmGetViews(redis, exactIds)
        ]);

        let anyExactCoreMatch = false;
        const enriched = rows.map((p) => {
            const pidLow = String(p.id).trim().toLowerCase();
            const cid = String(p.category_id || '').trim();
            const catName = catFullById.get(cid) || 'General';
            const rev = reviewMap.get(pidLow) || { avg_rating: 0, review_count: 0 };
            const sup = supMap.get(String(p.supplier_id || '').trim().toLowerCase()) || null;
            const orig = Math.round(parseFloat(p.price || 0));
            const sale = Math.round(parseFloat(p.discounted_price || p.price || 0));
            const discPct = orig > sale && orig > 0 ? Math.round(((orig - sale) / orig) * 100) : 0;
            const liveViews = parseInt(p.views || 0, 10) + parseInt(viewBuffer[String(p.id).trim()] || 0, 10);

            const titleLow = String(p.title || '').toLowerCase();
            const catLow = catName.toLowerCase();
            const descLow = cleanDesc(p.description).toLowerCase();

            let coreMatchScore = 0; let coreMatched = false;
            for (const tk of coreTokens) {
                if (hasWholeWord(titleLow, tk) || coreCatIds.has(cid)) { coreMatchScore += 2000; coreMatched = true; }
                else if (hasWholeWord(descLow, tk)) { coreMatchScore += 450; coreMatched = true; }
            }
            if (coreMatched) anyExactCoreMatch = true;

            let altScore = 0;
            if (!coreMatched) {
                if (altCatIds.has(cid)) altScore += 600;
                for (const tk of altTokens) { if (hasWholeWord(titleLow, tk) || hasWholeWord(catLow, tk)) altScore += 500; }
            }
            let modScore = 0;
            for (const tk of extraTokens) { if (hasWholeWord(titleLow, tk)) modScore += 100; }
            const gScore = checkGenderFit(titleLow + ' ' + catLow, genderNorm);
            const relScore = isTrendingMode ? 1000 : (coreMatchScore + altScore + modScore + gScore);

            const deliveryFee = calculateProductDeliveryFee(p.package_information);
            const hasWarranty = Boolean((p.warranty_details && String(p.warranty_details).trim() && !/no warranty/i.test(p.warranty_details)) || (p.warranty_type && !/no warranty|none/i.test(p.warranty_type)));
            const warrantyText = p.warranty_details || p.warranty_type || 'No Warranty (7-Day Defective Return Policy applies)';
            const slugPart = String(p.slug || '').trim();
            const skuPart = String(p.sku || '').trim();
            const exactPath = (skuPart && !slugPart.endsWith(skuPart)) ? (slugPart + '-' + skuPart) : slugPart;

            return {
                id: p.id, title: p.title, sku: skuPart || 'N/A', price: sale, originalPrice: orig, discountPct: discPct,
                deliveryFee, allowOpenOnCOD: false,
                allowOpenNote: 'Standard COD par Open Parcel allowed nahi (sirf Advance Payment par possible hai)',
                hasWarranty, warranty: warrantyText, stock: parseInt(p.quantity || 0, 10), categoryName: catName,
                colors: parseListField(p.colors), sizes: parseListField(p.sizes), description: cleanDesc(p.description),
                reviewsCount: parseInt(rev.review_count || 0, 10), avgRating: parseFloat(rev.avg_rating || 0),
                favorites: favMap.get(pidLow) || 0, views: liveViews,
                isPromoted: promotedSet.has(pidLow),
                isVerifiedSeller: Boolean(sup && String(sup.verified_status).toLowerCase() === 'verified'),
                sellerName: (sup && (sup.brand_name || sup.full_name)) || p.brand || 'SJ10 Store',
                sellerCity: (sup && sup.city) || '', sellerRating: sup ? parseFloat(sup.average_rating || 0) : 0,
                url: BASE_SITE + '/products/' + exactPath,
                _rel: relScore
            };
        });

        const isRelatedFallback = !isTrendingMode && !anyExactCoreMatch;

        enriched.sort((a, b) => {
            if (sort === 'price_low' && Math.abs(b._rel - a._rel) < 400) return a.price - b.price;
            if (sort === 'price_high' && Math.abs(b._rel - a._rel) < 400) return b.price - a.price;
            if (Math.abs(b._rel - a._rel) >= 250) return b._rel - a._rel;
            if (b.isPromoted !== a.isPromoted) return (b.isPromoted ? 1 : 0) - (a.isPromoted ? 1 : 0);
            if (b.reviewsCount !== a.reviewsCount) return b.reviewsCount - a.reviewsCount;
            const bViral = (b.favorites * 5) + b.views; const aViral = (a.favorites * 5) + a.views;
            if (bViral !== aViral) return bViral - aViral;
            return b.discountPct - a.discountPct;
        });

        const seenTitlesMap = new Set();
        const out = [];
        for (const item of enriched) {
            const key = String(item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 45) + '_' + item.price;
            if (seenTitlesMap.has(key)) continue;
            seenTitlesMap.add(key);
            const { _rel, ...clean } = item;
            out.push(clean);
            if (out.length >= maxItems) break;
        }

        // Fetch REAL in-stock variants (color/size/price/stock) ONLY for the top 7 returned items!
        if (out.length > 0 && db.oracle) {
            try {
                const topIds = out.map((x) => x.id);
                const vp = topIds.map((_, i) => '$' + (i + 1)).join(',');
                const vRes = await db.oracle.query(
                    'SELECT product_id, custom_color, custom_size, price, stock FROM variants WHERE product_id IN (' + vp + ') AND stock > 0 LIMIT 120',
                    topIds
                );
                const vByProd = new Map();
                for (const v of (vRes.rows || [])) {
                    const k = String(v.product_id);
                    if (!vByProd.has(k)) vByProd.set(k, []);
                    vByProd.get(k).push({ color: v.custom_color || '', size: v.custom_size || '', price: Math.round(parseFloat(v.price || 0)), stock: parseInt(v.stock || 0, 10) });
                }
                for (const p of out) {
                    const vList = vByProd.get(String(p.id)) || [];
                    if (vList.length > 0) {
                        const vColors = [...new Set(vList.map((v) => v.color).filter((x) => x && x.toLowerCase() !== 'null'))];
                        const vSizes = [...new Set(vList.map((v) => v.size).filter((x) => x && x.toLowerCase() !== 'null'))];
                        if (vColors.length > 0) p.colors = vColors;
                        if (vSizes.length > 0) p.sizes = vSizes;
                        p.variants = vList.slice(0, 12);
                    }
                }
            } catch (_) {}
        }

        const payload = { success: true, totalFound: enriched.length, isRelatedFallback, searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(coreStr || rawQ), products: out };
        if (redis && typeof redis.setEx === 'function') redis.setEx(cacheKey, 600, JSON.stringify(payload)).catch(() => {});
        return res.status(200).json(payload);
    } catch (err) {
        console.error('AI Search Products Error:', err.message);
        return res.status(500).json({ success: false, totalFound: 0, products: [], backendError: true });
    }
};

```

### 📁 `controllers/autoCategoryScraper.js`
```javascript
const axios = require('axios');
const cheerio = require('cheerio');
const fs = require('fs');
const path = require('path');
const db = require('../config/database');
const https = require('https');

const httpsAgent = new https.Agent({ keepAlive: true, rejectUnauthorized: false });
const userAgents = ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36'];

// Text Normalize Helper (Taa ke spelling mistakes ignore ho jayein)
const normalize = (str) => str.toLowerCase().replace(/[^a-z0-9]/g, '');

const fetchMarkazCategoryPage = async (markazUrl, pageNumber = 1) => {
    try {
        const urlWithPage = `${markazUrl}?page=${pageNumber}`;
        const { data: html } = await axios.get(urlWithPage, {
            headers: { 'User-Agent': userAgents[0], 'Accept': 'text/html' },
            httpsAgent, timeout: 10000
        });

        const $ = cheerio.load(html);
        let totalPages = 1;
        let totalProducts = 0;
        let productLinks = [];

        const nextDataRaw = $('#__NEXT_DATA__').html();
        if (nextDataRaw) {
            const nextData = JSON.parse(nextDataRaw);
            const pageProps = nextData?.props?.pageProps;
            const productsList = pageProps?.initialData?.products || pageProps?.products || [];
            
            const pagination = pageProps?.initialData?.pagination || pageProps?.pagination;
            if (pagination) {
                totalPages = pagination.totalPages || 1;
                totalProducts = pagination.totalItems || productsList.length;
            }

            productsList.forEach(p => {
                if (p.slug && p.id) productLinks.push(`https://www.markaz.app/shop/product/${p.slug}/${p.id}`);
            });
        }
        return { totalPages, totalProducts, productLinks };
    } catch (error) {
        return null;
    }
};

exports.runAutoScraper = async (req, res) => {
    if (res) res.json({ message: "Auto Scraper Started!" });

    try {
        console.log("🚀 [AUTO SCRAPER] Reading links from links.txt...");

        // 1. READ FILE (links.txt)
        const filePath = path.join(__dirname, '../links.txt');
        if (!fs.existsSync(filePath)) {
            console.log("❌ Error: links.txt file not found in root folder!");
            return;
        }

        const fileContent = fs.readFileSync(filePath, 'utf-8');
        // Extract links and remove empty lines
        const rawLinks = fileContent.split('\n').map(l => l.trim()).filter(l => l.includes('markaz.app'));

        console.log(`✅ Found ${rawLinks.length} links in your file.`);

        // 2. GET ALL DB CATEGORIES
        const [dbCategories] = await db.inventory.query(`
            SELECT id, name as sub_name FROM categories WHERE parent_id IS NOT NULL
        `);

        // 3. PROCESS EACH LINK
        for (const markazUrl of rawLinks) {
            console.log(`\n========================================`);
            
            // Link se aakhri hissa nikalo (e.g., "Skin%20Care" -> "Skin Care")
            const urlParts = markazUrl.split('/');
            const subCategoryNameFromUrl = decodeURIComponent(urlParts[urlParts.length - 1]);
            
            console.log(`🔍 Processing URL Category: "${subCategoryNameFromUrl}"`);

            // 4. AUTO-MATCH: DB ID dhundo
            // Pehle exact match try karo, nahi tou spaces/special characters hata kar match karo
            const normalizedUrlName = normalize(subCategoryNameFromUrl);
            let matchedDbCat = dbCategories.find(c => 
                c.sub_name.trim().toLowerCase() === subCategoryNameFromUrl.toLowerCase() || 
                normalize(c.sub_name) === normalizedUrlName ||
                // Custom Fixes for major differences
                (normalizedUrlName === 'rugscarpets' && normalize(c.sub_name).includes('rugs')) ||
                (normalizedUrlName === 'booksstationery' && normalize(c.sub_name).includes('stationary')) ||
                (normalizedUrlName === 'womenssandals' && normalize(c.sub_name).includes('sandles'))
            );

            if (!matchedDbCat) {
                console.log(`⚠️ Warning: Could not find Category ID for "${subCategoryNameFromUrl}" in Database. Skipping.`);
                continue;
            }

            const categoryId = matchedDbCat.id;
            console.log(`✔️ Matched with DB ID: ${categoryId} (${matchedDbCat.sub_name})`);

            // 5. LOCAL DB CHECK (Count < 10)
            const localCountRes = await db.oracle.query(
                "SELECT COUNT(*) as total FROM products WHERE category_id = $1", 
                [categoryId]
            );
            const localCount = parseInt(localCountRes.rows[0].total);

            if (localCount >= 10) {
                console.log(`⏭️ [SKIPPING] Local DB already has ${localCount} products.`);
                continue; 
            }

            // 6. HIT MARKAZ EXACT URL
            console.log(`🌐 Hitting Markaz: ${markazUrl}`);
            const page1Data = await fetchMarkazCategoryPage(markazUrl, 1);

            if (!page1Data) {
                console.log(`⚠️ Could not fetch data from Markaz. Skipping.`);
                continue;
            }

            console.log(`📊 Markaz Stats: ${page1Data.totalProducts} Products across ${page1Data.totalPages} Pages.`);

            if (page1Data.totalProducts < 10) {
                console.log(`⏭️ [SKIPPING] Markaz has less than 10 products (${page1Data.totalProducts}). Skipping.`);
                continue;
            }

            // 7. EXACT PAGES LOOP
            let allProductLinksForCategory = [...page1Data.productLinks]; 

            for (let i = 2; i <= page1Data.totalPages; i++) {
                console.log(`   📄 Fetching Page ${i} of ${page1Data.totalPages}...`);
                const pageData = await fetchMarkazCategoryPage(markazUrl, i);
                if (pageData && pageData.productLinks) {
                    allProductLinksForCategory = allProductLinksForCategory.concat(pageData.productLinks);
                }
                await new Promise(r => setTimeout(r, 2000));
            }

            allProductLinksForCategory = [...new Set(allProductLinksForCategory)];
            console.log(`✅ Extraction Complete! Found ${allProductLinksForCategory.length} unique product links.`);
            
            console.log(`💾 Data ready to be saved for Category ID: ${categoryId}`);
           
            await new Promise(r => setTimeout(r, 4000));
        }

        console.log(`\n🎉 [AUTO SCRAPER] Finished checking all links in links.txt!`);

    } catch (error) {
        console.error("💥 Fatal Auto Scraper Error:", error);
    }
};
```

### 📁 `controllers/productController.js`
```javascript
require('dotenv').config();
const db = require('../config/database');
const redis = require('../config/redis');
const { hasWholeWord, toPgWordRegex, checkGenderFit, splitSearchTokens, getCachedSearchMeta, getHmGetViews } = require('../utils/searchHelpers'); 

const meiliPkg = require('meilisearch');
const MeiliSearch = meiliPkg.Meilisearch || meiliPkg.MeiliSearch || meiliPkg.default || meiliPkg;



const meiliClient = new MeiliSearch({
    host: 'http://129.159.225.126:7700',
    apiKey: 'Sj10MeiliSuperKey2026'
});
// --- HELPER: Parse Product ---
const parseProduct = (p) => {
    if (!p) return null;
    try {
        p.image_urls = typeof p.image_urls === 'string' ? JSON.parse(p.image_urls) : (p.image_urls || []);
    } catch (e) {
        p.image_urls = p.image_url ? [p.image_url] : [];
    }
    p.price = parseFloat(p.price);
    p.discounted_price = parseFloat(p.discounted_price || p.price);
    p.views = p.views || 0;
    return p;
};

const getProductsFromOracleByIds = async (ids) => {
    if (!ids || ids.length === 0) return [];
    try {
        const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
        const res = await db.oracle.query(`SELECT * FROM products WHERE id IN (${placeholders})`, ids);
        return res.rows;
    } catch (error) {
        console.error("Oracle Fetch Error:", error.message);
        return [];
    }
};

/* ======================================================
   🔥 NEW HELPER: GLOBALLY ATTACH VERIFIED STATUS 🔥
   This ensures Homepage, Categories, etc. all get the badge data
   ====================================================== */
const enrichWithSupplierDetails = async (products) => {
    if (!products || products.length === 0) return [];
    
    // 1. Extract Unique Supplier IDs
    const supplierIds = [...new Set(products.map(p => p.supplier_id).filter(Boolean))];
    if (supplierIds.length === 0) return products.map(parseProduct); // Return parsed if no suppliers

    try {
        // 2. Fetch Verified Status from MySQL
        const [suppliers] = await db.suppliers.query(
            "SELECT id, verified_status, city FROM suppliers WHERE id IN (?)",
            [supplierIds]
        );
        
        // 3. Create Map for Speed
        const supplierMap = new Map(suppliers.map(s => [s.id, s]));

        // 4. Attach Status to Products
        return products.map(p => {
            const parsed = parseProduct(p);
            const s = supplierMap.get(p.supplier_id);
            
            // ROBUST CHECK: 'verified', 'Verified', 'VERIFIED' all work now
            const isVerified = s && String(s.verified_status).toLowerCase() === 'verified';

            return {
                ...parsed,
                supplier_verified: isVerified, // <--- THIS FORCES THE BADGE
                supplier_city: s ? s.city : null,
                // Check for Video
                has_video: (p.video_url && p.video_url.length > 5) || parsed.image_urls.some(url => url && url.includes('.mp4'))
            };
        });
    } catch (e) {
        console.error("Enrichment Error:", e);
        return products.map(parseProduct); // Fallback
    }
};
const constructProductCards = async (rawProducts, preloaded = {}) => {
    if (!rawProducts || rawProducts.length === 0) return [];

    const productIds = rawProducts.map(p => p.id);
    const supplierIds = [...new Set(rawProducts.map(p => p.supplier_id).filter(Boolean))];
    
    const sIdsSafe = supplierIds.length > 0 ? supplierIds : ['0'];
    const pIdsSafe = productIds.length > 0 ? productIds : ['0'];

    try {
        // 1. Fast Redis hmGet (ONLY requested IDs — replaces heavy 25k+ hGetAll!)
        const viewBuffer = preloaded.viewBuffer || await getHmGetViews(redis, pIdsSafe);

        // 2. Skip TiDB queries if caller already loaded them (zero double hits!)
        const [suppliersRes, ratingsRes, discountRes] = await Promise.all([
            preloaded.supplierMap ? Promise.resolve(null) : db.suppliers.query(`SELECT id, verified_status, city, brand_name FROM suppliers WHERE id IN (?)`, [sIdsSafe]).catch(() => [[]]),
            preloaded.ratingMap ? Promise.resolve(null) : db.reviews.query(`SELECT product_id, avg_rating, review_count FROM product_ratings WHERE product_id IN (?)`, [pIdsSafe]).catch(() => [[]]),
            preloaded.discountNameMap ? Promise.resolve(null) : db.inventory.query(`SELECT dp.product_id, d.name FROM discount_products dp JOIN discounts d ON dp.discount_id = d.id WHERE d.is_active = 1 AND dp.product_id IN (?)`, [pIdsSafe]).catch(() => [[]])
        ]);

        const supplierMap = preloaded.supplierMap || new Map((suppliersRes[0] || []).map(s => [String(s.id).trim(), s]));
        const ratingMap = preloaded.ratingMap || new Map((ratingsRes[0] || []).map(r => [String(r.product_id).trim(), r]));
        const discountNameMap = preloaded.discountNameMap || new Map((discountRes[0] || []).map(d => [String(d.product_id).trim(), d.name]));

        return rawProducts.map(p => {
            let image_urls = [];
            try { image_urls = typeof p.image_urls === 'string' ? JSON.parse(p.image_urls) : (p.image_urls || []); } 
            catch (e) { image_urls = p.image_url ? [p.image_url] : []; }

            const sData = supplierMap.get(String(p.supplier_id));
            const rData = ratingMap.get(String(p.id)) || { avg_rating: 0, review_count: 0 };
            
            // 🚨 Real-time Views calculation (Oracle DB + Redis Buffer)
            const dbViews = parseInt(p.views || 0);
            const bufferViews = parseInt(viewBuffer[String(p.id)] || 0);

            const isVerified = sData && String(sData.verified_status).toLowerCase() === 'verified';
            const hasVideo = (p.video_url && p.video_url.length > 5) || (typeof p.image_urls === 'string' && p.image_urls.includes('.mp4'));

            return {
                id: p.id,
                title: p.title,
                slug: p.slug,
                sku: p.sku || 'N/A',
                price: parseFloat(p.price || 0),
                discounted_price: parseFloat(p.discounted_price || p.price || 0),
                discount_label: discountNameMap.get(String(p.id)) || null,
                image_urls: image_urls,
                video_url: p.video_url || null,
                has_video: hasVideo,
                supplier_verified: isVerified,
                supplier: { 
                    verified_status: isVerified ? 'verified' : 'unverified', 
                    city: sData ? sData.city : '',
                    brand_name: sData ? sData.brand_name : 'SJ10 Official'
                },
                avg_rating: parseFloat(rData.avg_rating || 0),
                review_count: parseInt(rData.review_count) || 0,
                views: dbViews + bufferViews, // <--- Dono ko plus kar diya
                quantity: parseInt(p.quantity ?? 0, 10) || 0,
            };
        });
    } catch (e) {
        console.error("🔴 ConstructCard Error:", e.message);
        return rawProducts.map(parseProduct);
    }
};
// --- HELPER: Save Search Keyword Safely (Only if Products > 0) ---
const saveSearchKeyword = async (rawKeyword, productCount) => {
    try {
        // 🔴 RULE 1: Agar 0 products mili hain, tou database mein save MAT KARO (Spam & Soft 404 protection)
        if (!rawKeyword || productCount === 0) return; 
        
        const cleanKeyword = rawKeyword.trim().toLowerCase().replace(/\s+/g, ' ');
        
        // 🔴 RULE 2: Length & Injection Check
        if (cleanKeyword.length < 3 || cleanKeyword.length > 60) return; 
        if (/[<>{}]/.test(cleanKeyword)) return; 

        // 🟢 RULE 3: Insert OR Increment Search Count (Duplicates Prevention)
        const sql = `
            INSERT INTO search_keywords (keyword, search_count)
            VALUES (?, 1)
            ON DUPLICATE KEY UPDATE search_count = search_count + 1;
        `;
        await db.inventory.query(sql, [cleanKeyword]);
        console.log(`📌 [SEO KEYWORD SAVED]: "${cleanKeyword}" (Products Found: ${productCount})`);

    } catch (error) {
        // Silent catch to prevent blocking user search response
        console.error("Keyword Save Error:", error.message);
    }
};
/* ======================================================
   🚀 DARAZ-STYLE DYNAMIC TOKENIZER SEARCH ENGINE (ZERO HARDCODED WORDS)
   ====================================================== */

// 🤖 DARAZ DYNAMIC ALPHANUMERIC TOKENIZER
const tokenizeSearchQuery = (rawQuery) => {
    if (!rawQuery) return [];
    
    let normalized = rawQuery.toLowerCase()
        .replace(/(\d+)([a-zA-Z]+)/g, '$1 $2')  // "3pc" -> "3 pc", "10kg" -> "10 kg"
        .replace(/([a-zA-Z]+)(\d+)/g, '$1 $2')  // "pc3" -> "pc 3"
        .replace(/[^a-zA-Z0-9]/g, ' ');         // Remove hyphens, punctuation -> spaces

    // Extract clean tokens (words & numbers)
    let tokens = normalized.split(/\s+/).filter(w => w.length > 0);
    
    // Dynamic plural stripper ("suits" -> "suit", "pieces" -> "piece")
    tokens = tokens.map(t => {
        if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) {
            return t.slice(0, -1);
        }
        return t;
    });

    return [...new Set(tokens)];
};

// controllers/productController.js

// 🎲 DETERMINISTIC SEEDED SHUFFLE (Prevents duplicate items on load more)
const seededShuffle = (array, seedString) => {
    let seed = 0;
    for (let i = 0; i < seedString.length; i++) {
        seed += seedString.charCodeAt(i);
    }
    const random = () => {
        const x = Math.sin(seed++) * 10000;
        return x - Math.floor(x);
    };
    const shuffled = [...array];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
};

// 🧼 DYNAMIC KEYWORD MATCH SCORER (With Simple Stemming Support)
const calculateMatchScore = (title, tokens) => {
    if (!title) return 0;
    const cleanTitle = title.toLowerCase().replace(/[^a-zA-Z0-9]/g, ' ');
    let score = 0;
    tokens.forEach(token => {
        let rootToken = token;
        // Simple plural stripper ("shoes" -> "shoe", "pieces" -> "piece")
        if (token.length > 3 && token.endsWith('s')) {
            rootToken = token.slice(0, -1);
        }
        if (cleanTitle.includes(rootToken)) {
            score++;
        }
    });
    return score;
};

exports.getSearchResults = async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(80, Math.max(1, parseInt(req.query.limit, 10) || 40));
        const offset = (page - 1) * limit;
        const { q } = req.query;

        if (!q || q.trim() === '') return res.json({ products: [], totalCount: 0, facets: null });

        const rawCleanQ = q.trim().toLowerCase();
        const cacheSlug = rawCleanQ.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'q';
        const pageCacheKey = `search_results_v21_${cacheSlug}_p${page}_l${limit}`;
        const sortedCacheKey = `search_sorted_v21_${cacheSlug}`;

        // 1. Check Full Page Redis Cache
        try {
            const cachedRes = await redis.get(pageCacheKey);
            if (cachedRes) {
                res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
                return res.json(JSON.parse(cachedRes));
            }
        } catch (_) {}

        // 2. EXACT SKU FAST-PATH
        const skuCompact = rawCleanQ.replace(/\s+/g, '');
        const isSkuLike = /^sj10-?[a-z0-9]{4,}$/i.test(skuCompact) || /^\d{5,}$/.test(skuCompact);
        if (isSkuLike && db.oracle) {
            const digitsOnly = skuCompact.replace(/^sj10-?/i, '');
            const normalizedSku = `SJ10-${digitsOnly}`.toUpperCase();
            try {
                const skuRes = await db.oracle.query(
                    `SELECT * FROM products WHERE UPPER(TRIM(sku)) = $1 OR UPPER(TRIM(sku)) = $2 OR UPPER(REPLACE(sku, '-', '')) = $3 ORDER BY (CASE WHEN status = 'in_stock' THEN 0 ELSE 1 END) ASC LIMIT 5`,
                    [normalizedSku, skuCompact.toUpperCase(), normalizedSku.replace('-', '')]
                );
                if (skuRes.rows.length > 0) {
                    const skuProducts = page === 1 ? await constructProductCards(skuRes.rows) : [];
                    const firstP = skuProducts[0];
                    const singleResp = {
                        products: skuProducts,
                        totalCount: skuRes.rows.length,
                        isExactSku: true,
                        facets: { minPrice: firstP ? (firstP.discounted_price || firstP.price || 0) : 0, maxPrice: firstP ? (firstP.discounted_price || firstP.price || 0) : 0, categories: [] }
                    };
                    redis.setEx(pageCacheKey, 600, JSON.stringify(singleResp)).catch(() => {});
                    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600');
                    return res.json(singleResp);
                }
            } catch (_) {}
        }

        // 3. Load 5-min Redis-cached Meta (Active/Paid Promoted + Discounts + Categories)
        const meta = await getCachedSearchMeta(db, redis);
        const catById = new Map((meta.categories || []).map((c) => [c.id, c]));
        const discountNameMap = new Map((meta.discounts || []).map(([pid, name]) => [pid, name]));

        // 4. Check Sorted-IDs Cache (Page 2, Page 3 run in ~50ms without Meilisearch/ranking!)
        let finalSortedCandidates = null;
        try {
            const cachedSorted = await redis.get(sortedCacheKey);
            if (cachedSorted) finalSortedCandidates = JSON.parse(cachedSorted);
        } catch (_) {}

        if (!Array.isArray(finalSortedCandidates)) {
            const { allTokens, coreTokens, modifierTokens, gender } = splitSearchTokens(rawCleanQ);
            const promotedSet = new Set(meta.promotedIds || []);
            const coreCatIds = new Set();
            for (const c of (meta.categories || [])) {
                if (coreTokens.some((tk) => hasWholeWord(c.name.toLowerCase(), tk))) coreCatIds.add(c.id);
            }
            const catIdsArr = Array.from(coreCatIds);
            const searchPrimary = coreTokens.join(' ') || rawCleanQ;

            // Parallel: Meilisearch ('all' -> 'last' fallback) + Category In-Stock Products
            const [meiliIds, catIds] = await Promise.all([
                (async () => {
                    try {
                        const idx = meiliClient.index('products');
                        const r1 = await idx.search(rawCleanQ, { limit: 350, matchingStrategy: 'all', attributesToRetrieve: ['id'] });
                        let hits = (r1.hits || []).map((h) => String(h.id).trim());
                        if (hits.length < 30 && searchPrimary !== rawCleanQ) {
                            const r2 = await idx.search(searchPrimary, { limit: 250, matchingStrategy: 'all', attributesToRetrieve: ['id'] });
                            hits = [...new Set([...hits, ...(r2.hits || []).map((h) => String(h.id).trim())])];
                        }
                        if (hits.length < 15) {
                            const r3 = await idx.search(searchPrimary, { limit: 200, matchingStrategy: 'last', attributesToRetrieve: ['id'] });
                            hits = [...new Set([...hits, ...(r3.hits || []).map((h) => String(h.id).trim())])];
                        }
                        return hits;
                    } catch (_) { return []; }
                })(),
                (catIdsArr.length > 0 && db.oracle)
                    ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND category_id = ANY($1::text[]) ORDER BY views DESC LIMIT 200", [catIdsArr])
                        .then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => [])
                    : Promise.resolve([])
            ]);

            let matchedIds = [...new Set([...catIds, ...meiliIds])];

            // Postgres whole-word fallback (\m..\M) if few hits
            if (matchedIds.length < 10 && db.oracle && coreTokens.length > 0) {
                const pgConds = coreTokens.map((_, i) => `(title ~* $${i + 1} OR LOWER(sku) ILIKE $${coreTokens.length + i + 1})`).join(' OR ');
                const pgParams = [...coreTokens.map((t) => toPgWordRegex(t)), ...coreTokens.map((t) => `%${t}%`)];
                const pgRes = await db.oracle.query(`SELECT id FROM products WHERE status = 'in_stock' AND (${pgConds}) LIMIT 200`, pgParams).catch(() => ({ rows: [] }));
                matchedIds = [...new Set([...matchedIds, ...(pgRes.rows || []).map((r) => String(r.id).trim())])];
            }

            if (matchedIds.length === 0) return res.json({ products: [], totalCount: 0, facets: null });

            // Lightweight Oracle ranking query
            const cappedIds = matchedIds.slice(0, 400);
            const placeholders = cappedIds.map((_, i) => `$${i + 1}`).join(',');
            const lightRes = await db.oracle.query(
                `SELECT id, title, price, discounted_price, views, supplier_id, category_id FROM products WHERE id IN (${placeholders}) AND status = 'in_stock'`,
                cappedIds
            ).catch(() => ({ rows: [] }));
            const lightRows = lightRes.rows || [];
            if (lightRows.length === 0) return res.json({ products: [], totalCount: 0, facets: null });

            const exactIds = lightRows.map((p) => String(p.id).trim());
            const supIds = [...new Set(lightRows.map((p) => String(p.supplier_id || '').trim()).filter(Boolean))];

            // Indexed parallel TiDB queries (NO LOWER(TRIM())!) + Redis hmGet views
            const reviewMap = new Map();
            const favMap = new Map();
            const followersMap = new Map();
            const [, , , viewBuf] = await Promise.all([
                db.reviews ? db.reviews.query('SELECT product_id, avg_rating, review_count FROM product_ratings WHERE product_id IN (?)', [exactIds])
                    .then(([r]) => (r || []).forEach((x) => reviewMap.set(String(x.product_id).trim().toLowerCase(), x))).catch(() => {}) : Promise.resolve(),
                (db.db_social || db.social) ? (db.db_social || db.social).query('SELECT product_id, COUNT(*) AS c FROM product_favorites WHERE product_id IN (?) GROUP BY product_id', [exactIds])
                    .then(([f]) => (f || []).forEach((x) => favMap.set(String(x.product_id).trim().toLowerCase(), parseInt(x.c || 0, 10)))).catch(() => {}) : Promise.resolve(),
                (db.suppliers && supIds.length > 0) ? db.suppliers.query('SELECT id, followers_count FROM suppliers WHERE id IN (?)', [supIds])
                    .then(([s]) => (s || []).forEach((x) => followersMap.set(String(x.id).trim().toLowerCase(), parseInt(x.followers_count || 0, 10)))).catch(() => {}) : Promise.resolve(),
                getHmGetViews(redis, exactIds)
            ]);

            const candidates = lightRows.map((p) => {
                const pidRaw = String(p.id).trim();
                const pidLow = pidRaw.toLowerCase();
                const sidLow = String(p.supplier_id || '').trim().toLowerCase();
                const cid = String(p.category_id || '').trim();
                const catInfo = catById.get(cid);
                const titleLow = String(p.title || '').toLowerCase();
                const catTextLow = catInfo ? catInfo.fullName.toLowerCase() : '';
                const rData = reviewMap.get(pidLow);
                const priceVal = parseFloat(p.price || 0);
                const discVal = parseFloat(p.discounted_price || priceVal);
                const hasPriceCut = priceVal > 0 && discVal > 0 && discVal < priceVal;
                const discountPct = hasPriceCut ? Math.round(((priceVal - discVal) / priceVal) * 100) : 0;

                // Core-Noun (+2000) > Gender Fit (+300 / -900) > Extra Modifier (+100)
                let coreScore = 0;
                for (const tk of coreTokens) {
                    if (hasWholeWord(titleLow, tk) || coreCatIds.has(cid)) coreScore += 2000;
                }
                let modScore = 0;
                for (const tk of modifierTokens) {
                    if (hasWholeWord(titleLow, tk)) modScore += 100;
                }
                const gScore = checkGenderFit(titleLow + ' ' + catTextLow, gender);

                return {
                    id: pidRaw,
                    cid,
                    rel: coreScore + modScore + gScore,
                    is_promoted: promotedSet.has(pidLow),
                    review_count: rData ? parseInt(rData.review_count || 0, 10) : 0,
                    is_discounted: discountNameMap.has(pidLow) || hasPriceCut,
                    discount_pct: discountPct,
                    favorites: favMap.get(pidLow) || 0,
                    followers_count: followersMap.get(sidLow) || 0,
                    views: parseInt(p.views || 0, 10) + parseInt(viewBuf[pidRaw] || 0, 10)
                };
            });

            // Sort: Relevance (Core-Noun + Gender + Category) -> Promoted (active/paid) -> Most Reviewed -> Discounted -> Popular
            candidates.sort((a, b) => {
                if (Math.abs(b.rel - a.rel) >= 250) return b.rel - a.rel;
                if (b.is_promoted !== a.is_promoted) return (b.is_promoted ? 1 : 0) - (a.is_promoted ? 1 : 0);
                if (b.review_count !== a.review_count) return b.review_count - a.review_count;
                if (b.is_discounted !== a.is_discounted) return (b.is_discounted ? 1 : 0) - (a.is_discounted ? 1 : 0);
                if (b.discount_pct !== a.discount_pct) return b.discount_pct - a.discount_pct;
                if (b.favorites !== a.favorites) return b.favorites - a.favorites;
                if (b.followers_count !== a.followers_count) return b.followers_count - a.followers_count;
                return b.views - a.views;
            });

            finalSortedCandidates = candidates.slice(0, 280).map((c) => ({
                id: c.id, cid: c.cid, review_count: c.review_count, favorites: c.favorites, is_promoted: c.is_promoted
            }));
            redis.setEx(sortedCacheKey, 900, JSON.stringify(finalSortedCandidates)).catch(() => {});
        }

        // 5. ID-Level Pagination (only 40 items fetched in full!)
        const paginatedCandidates = finalSortedCandidates.slice(offset, offset + limit);
        const paginatedIds = paginatedCandidates.map((c) => c.id);
        if (paginatedIds.length === 0) return res.json({ products: [], totalCount: finalSortedCandidates.length, facets: null });

        const rawProducts = await getProductsFromOracleByIds(paginatedIds);
        const pageSupIds = [...new Set(rawProducts.map((p) => String(p.supplier_id || '').trim()).filter(Boolean))];
        const pageDiscountMap = new Map();
        for (const p of rawProducts) {
            const dName = discountNameMap.get(String(p.id).trim().toLowerCase());
            if (dName) pageDiscountMap.set(String(p.id).trim(), dName);
        }
        const viewBufferPage = await getHmGetViews(redis, paginatedIds);
        const pageRatingMap = new Map();
        const pageSupMap = new Map();
        await Promise.all([
            db.reviews ? db.reviews.query('SELECT product_id, avg_rating, review_count FROM product_ratings WHERE product_id IN (?)', [paginatedIds])
                .then(([r]) => (r || []).forEach((x) => pageRatingMap.set(String(x.product_id).trim(), x))).catch(() => {}) : Promise.resolve(),
            (db.suppliers && pageSupIds.length > 0) ? db.suppliers.query('SELECT id, verified_status, city, brand_name FROM suppliers WHERE id IN (?)', [pageSupIds])
                .then(([s]) => (s || []).forEach((x) => pageSupMap.set(String(x.id).trim(), x))).catch(() => {}) : Promise.resolve()
        ]);

        const enrichedProducts = await constructProductCards(rawProducts, {
            supplierMap: pageSupMap,
            ratingMap: pageRatingMap,
            discountNameMap: pageDiscountMap,
            viewBuffer: viewBufferPage
        });

        const idOrderMap = new Map(paginatedIds.map((id, idx) => [String(id).toLowerCase(), idx]));
        const candInfoMap = new Map(paginatedCandidates.map((c) => [String(c.id).toLowerCase(), c]));
        enrichedProducts.sort((a, b) => (idOrderMap.get(String(a.id).toLowerCase()) ?? 0) - (idOrderMap.get(String(b.id).toLowerCase()) ?? 0));

        let minPrice = Infinity; let maxPrice = 0;
        const catCountMap = new Map();
        for (const p of enrichedProducts) {
            const cInfo = candInfoMap.get(String(p.id).toLowerCase());
            if (cInfo) {
                p.review_count = cInfo.review_count;
                p.favorites = cInfo.favorites;
                p.is_promoted = cInfo.is_promoted;
                const catName = catById.get(cInfo.cid)?.name;
                if (catName) catCountMap.set(catName, (catCountMap.get(catName) || 0) + 1);
            }
            const itemPrice = p.discounted_price || p.price || 0;
            if (itemPrice > 0 && itemPrice < minPrice) minPrice = itemPrice;
            if (itemPrice > maxPrice) maxPrice = itemPrice;
        }

        const responseData = {
            products: enrichedProducts,
            totalCount: finalSortedCandidates.length,
            facets: {
                minPrice: minPrice === Infinity ? 0 : minPrice,
                maxPrice,
                categories: Array.from(catCountMap.entries()).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 5)
            }
        };

        redis.setEx(pageCacheKey, 1800, JSON.stringify(responseData)).catch(() => {});
        if (page === 1 && typeof saveSearchKeyword === 'function') saveSearchKeyword(rawCleanQ, responseData.totalCount);
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
        return res.json(responseData);
    } catch (e) {
        console.error('Search V21 Error:', e.message);
        return res.status(500).json({ products: [], totalCount: 0, facets: null });
    }
};
/* ======================================================
   🔥 FAST TEXT SUGGESTIONS (TiDB MySQL)
   Fetches from global search history
   ====================================================== */
exports.getSearchSuggestionsText = async (req, res) => {
    try {
        const { q } = req.query;
        if(!q || q.length < 2) return res.json([]);

        console.log(`🟡 [TiDB MySQL] Fetching Text Suggestions for: "${q}"`);

        const searchTerm = `%${q.trim().toLowerCase()}%`;

        // Search the global keywords table in TiDB
        const [rows] = await db.inventory.query(
            `SELECT id, keyword 
             FROM search_keywords 
             WHERE LOWER(keyword) LIKE ? 
             ORDER BY search_count DESC 
             LIMIT 8`, 
            [searchTerm]
        );

        const suggestions = rows.map(row => ({
            id: row.id,
            title: row.keyword,
            slug: row.keyword
        }));

        // Edge Caching for speed
        res.set('Cache-Control', 'public, s-maxage=60'); 
        res.json(suggestions);
        
    } catch(e) { 
        console.error("🔴 TiDB Suggestions Error:", e.message);
        res.json([]); 
    }
};
/* ======================================================
   🔥 EXPLORE FEED (ORACLE DB)
   ====================================================== */
exports.getExploreFeed = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 40;
        const offset = (page - 1) * limit;
        
        const { sort = 'default', search, category_id, supplierId, minPrice, maxPrice } = req.query;

        console.log(`🟢 [ORACLE DB] Fetching Explore Feed -> Page: ${page}`);

        let sql = `SELECT * FROM products WHERE status = 'in_stock'`;
        let countSql = `SELECT COUNT(*) as total FROM products WHERE status = 'in_stock'`;
        let args = [];
        let paramIndex = 1; // Postgres uses $1, $2, $3

        // --- FILTER LOGIC ---
        if (search) { 
            const term = `%${search.trim().toLowerCase()}%`; 
            sql += ` AND LOWER(title) ILIKE $${paramIndex}`; 
            countSql += ` AND LOWER(title) ILIKE $${paramIndex}`; 
            args.push(term); 
            paramIndex++;
        }

        if (supplierId) {
            sql += ` AND supplier_id = $${paramIndex}`;
            countSql += ` AND supplier_id = $${paramIndex}`;
            args.push(supplierId);
            paramIndex++;
        }

        if (category_id && category_id.trim() !== '') {
            const selectedIds = category_id.split(',').map(id => id.trim()).filter(Boolean);
            if (selectedIds.length > 0) {
                const placeholders = selectedIds.map((_, i) => `$${paramIndex + i}`).join(',');
                sql += ` AND category_id IN (${placeholders})`; 
                countSql += ` AND category_id IN (${placeholders})`; 
                args.push(...selectedIds);
                paramIndex += selectedIds.length;
            }
        }

        // --- SORTING ---
        if (sort === 'newest') sql += ` ORDER BY created_at DESC`;
        else if (sort === 'price_low_high') sql += ` ORDER BY price ASC`;
        else if (sort === 'price_high_low') sql += ` ORDER BY price DESC`;
        else sql += ` ORDER BY created_at DESC`;

        sql += ` LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
        const queryArgs = [...args, limit, offset];

        // --- ORACLE EXECUTION ---
        const [pRes, cRes] = await Promise.all([
            db.oracle.query(sql, queryArgs),
            page === 1 ? db.oracle.query(countSql, args) : Promise.resolve({rows: [{total: 0}]})
        ]);

        let finalProducts = await constructProductCards(pRes.rows);

        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=2592000');

        return res.status(200).json({
            products: finalProducts,
            totalCount: page === 1 ? parseInt(cRes.rows[0].total) : undefined
        });

    } catch (e) {
        console.error("🔴 Oracle Explore Error:", e.message);
        res.status(200).json({ products: [], totalCount: 0 });
    }
};

exports.getProductStats = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.json({ views: 0, favorites: 0 });

        // Oracle DB views + Redis Buffer
        const vRes = await db.oracle.query("SELECT views FROM products WHERE id = $1", [id]);
        const dbViews = vRes.rows.length > 0 ? parseInt(vRes.rows[0].views || 0) : 0;
        const bufferViews = parseInt(await redis.hGet('product_views_buffer', String(id)) || 0);

        let favorites = 0;
        if (db.db_social) {
            const [rows] = await db.db_social.query("SELECT COUNT(*) as total FROM product_favorites WHERE product_id = ?", [id]);
            favorites = rows[0].total;
        }

        res.json({ 
            views: dbViews + bufferViews, 
            favorites: favorites 
        });
    } catch (error) {
        res.status(500).json({ views: 0, favorites: 0 });
    }
};

/* ======================================================
   📦 HOMEPAGE MASTER BUNDLE (ORACLE + TiDB + REDIS)
   ====================================================== */
exports.getHomepageData = async (req, res) => {
    // 🔥 Cache Key 'v7' kar di hai taake purana kharab cache clear ho jaye
    const cacheKey = "homepage_master_cache_v8"; 
    
    try {
        // ==========================================
        // 🛡️ 1. REDIS CACHE CHECK (SUPER FAST & SAFE)
        // ==========================================
        if (redis && typeof redis.get === 'function') {
            try {
                const cached = await redis.get(cacheKey);
                if (cached) {
                    console.log("⚡ [REDIS] Homepage data served instantly from Cache");
                    return res.json(JSON.parse(cached));
                }
            } catch (redisErr) {
                console.warn("⚠️ [REDIS WARNING] Could not read from Redis, moving to DB.");
            }
        }

        console.log("🟢 [DB FETCH] Cache Miss! Fetching Homepage Bundle from Databases...");

        // ==========================================
        // 🛡️ 2. FETCH FROM TiDB / MYSQL (100% CRASH PROOF)
        // Agar db connect na ho tab bhi Promise.resolve se empty array bhej dega
        // ==========================================
        const [bannersRes, catsRes, promotedRows, topReviewedRows, topFavoritedRows] = await Promise.all([
            db.inventory ? db.inventory.query("SELECT id, image_url, link_url FROM banners WHERE is_active = 1").catch(() => [[ ]]) : Promise.resolve([[ ]]),
            db.inventory ? db.inventory.query("SELECT id, name, image_url, slug, parent_id FROM categories ORDER BY name ASC").catch(() => [[ ]]) : Promise.resolve([[ ]]),
            db.inventory ? db.inventory.query("SELECT product_id FROM promoted_products WHERE payment_status = 'paid' AND start_date <= NOW() AND end_date >= NOW() ORDER BY start_date DESC LIMIT 50").catch(() => [[ ]]) : Promise.resolve([[ ]]),
            db.reviews ? db.reviews.query("SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 50").catch(() => [[ ]]) : Promise.resolve([[ ]]),
            db.db_social ? db.db_social.query("SELECT product_id, COUNT(*) as f_count FROM product_favorites GROUP BY product_id ORDER BY f_count DESC LIMIT 50").catch(()=>[[ ]]) : Promise.resolve([[ ]])
        ]);

        // ==========================================
        // 🛡️ 3. ORACLE POSTGRES QUERIES
        // ==========================================
        let topViewedRes = { rows: [] };
        if (db.oracle) {
            try { 
                topViewedRes = await db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' ORDER BY views DESC LIMIT 50"); 
            } catch(e) {
                console.warn("⚠️ Oracle views fetch failed:", e.message);
            }
        }

        // --- 🎯 SMART ID MERGING FOR POPULAR PRODUCTS ---
        const promotedIds = [...new Set((promotedRows[0] || []).map(r => String(r.product_id)))];
        const viralIdsPool = [
            ...(topReviewedRows[0] || []).map(r => String(r.product_id)),
            ...(topFavoritedRows[0] || []).map(r => String(r.product_id)),
            ...(topViewedRes.rows || []).map(r => String(r.id))
        ];
        // Sirf top 60 unique viral IDs utha rahay hain
        const finalViralIds = [...new Set(viralIdsPool)].slice(0, 60);

        // ==========================================
        // 🛡️ 4. FETCH FULL DETAILS FROM ORACLE
        // ==========================================
        let promotedRaw = [], viralRaw = [], latestRaw = { rows: [] };
        if (db.oracle) {
            try {
                [promotedRaw, viralRaw, latestRaw] = await Promise.all([
                    getProductsFromOracleByIds(promotedIds).catch(() => []),
                    getProductsFromOracleByIds(finalViralIds).catch(() => []),
                    db.oracle.query("SELECT * FROM products WHERE status = 'in_stock' ORDER BY created_at DESC LIMIT 50").catch(() => ({ rows: [] }))
                ]);
            } catch(e) {
                console.warn("⚠️ Oracle Product Detail Fetch failed:", e.message);
            }
        }

        // ==========================================
        // 🛡️ 5. ENRICH PRODUCTS (Attach badges, suppliers, etc)
        // ==========================================
        const [promotedTop50, viralEnriched, latestProducts] = await Promise.all([
            constructProductCards(promotedRaw || []),
            constructProductCards(viralRaw || []),
            constructProductCards(latestRaw.rows || [])
        ]);

        // --- 🔥 POPULAR SORTING LOGIC (Safely handled) ---
        const popularProducts = (viralEnriched || []).sort((a, b) => {
            if (b.review_count !== a.review_count) return (b.review_count || 0) - (a.review_count || 0);
            return (b.views || 0) - (a.views || 0); 
        }).slice(0, 50);

        const subCategoriesAll = (catsRes[0] || []).filter(cat => cat.parent_id);

        // ==========================================
        // 🛡️ 6. FINAL RESPONSE BUNDLE
        // ==========================================
        const response = {
            banners: bannersRes[0] || [],
            subCatRow1: subCategoriesAll || [],
            promotedTop50: promotedTop50 || [],
            popularProducts: popularProducts || [], 
            latestProducts: latestProducts || []
        };

        // ==========================================
        // 🛡️ 7. SAVE TO REDIS CACHE FOR 10 MINUTES
        // ==========================================
        if (redis && typeof redis.setEx === 'function') {
            try {
                await redis.setEx(cacheKey, 600, JSON.stringify(response));
                console.log(`✅ [REDIS] Homepage Bundle Cached successfully.`);
            } catch (redisSetErr) {
                console.warn("⚠️ [REDIS WARNING] Failed to save cache.");
            }
        }

        console.log(`✅ [DB SUCCESS] Homepage Bundle Sent to Frontend. Promoted: ${promotedTop50.length}, Popular: ${popularProducts.length}`);
        return res.json(response);

    } catch (error) {
        console.error("🔴 CRITICAL Oracle Homepage Master Error:", error);
        // Fallback: Agar kisi wajah se poora block gir jaye, toh API frontend ko blank data bhej degi crash ki bajaye
        return res.json({ banners: [], subCatRow1: [], promotedTop50: [], popularProducts: [], latestProducts: [] });
    }
};
exports.getHomepageCategories = async (req, res) => {
    try {
        // Only fetch what we need: Categories
        const [allCats] = await db.inventory.query(
            "SELECT id, name, image_url, slug, parent_id FROM categories ORDER BY name ASC"
        );

        // Logic to split them into rows (Moved from getHomepageData)
        const subCategoriesAll = allCats.filter(cat => cat.parent_id);
        const subCatRow1 = subCategoriesAll.slice(0, 16);
        const subCatRow2 = subCategoriesAll.slice(16, 32);
        const subCatRow3 = subCategoriesAll.slice(32, 48);

        // Aggressive Caching for Categories (They rarely change)
        res.set('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=600');
        
        res.json({ subCatRow1, subCatRow2, subCatRow3 });
    } catch (error) {
        console.error("Homepage Cats Error:", error);
        res.status(500).json({ subCatRow1: [], subCatRow2: [], subCatRow3: [] });
    }
};




exports.getMainCategories = async (req, res) => {
    try {
        const [mainCategories] = await db.inventory.query("SELECT id, name, slug FROM categories WHERE parent_id IS NULL ORDER BY name ASC");
        res.json({ categories: mainCategories });
    } catch (error) { res.status(500).json({ categories: [] }); }
};

// Duplicate getCategoriesWithSubcategories removed cleanly

/* ======================================================
   🔥 INSTANT SEARCH SUGGESTIONS (REDIS CACHED + MINIMAL SQL)
   ====================================================== */
exports.getSearchSuggestions = async (req, res) => {
    try {
        const { q } = req.query;
        if (!q || q.length < 2) return res.json([]);

        const cleanQ = q.trim().toLowerCase();
        const cacheKey = `search_sug_v2_${cleanQ}`;

        // 1. ⚡ CHECK REDIS CACHE FIRST (Sub-5ms response)
        const cached = await redis.get(cacheKey);
        if (cached) {
            return res.json(JSON.parse(cached));
        }

        console.log(`🟡 [Search Suggestions] Cache Miss for: "${cleanQ}"`);
        const searchTerm = `%${cleanQ}%`;

        // 2. Query Minimal MySQL Table (search_keywords)
        const [rows] = await db.inventory.query(
            "SELECT keyword FROM search_keywords WHERE keyword LIKE ? ORDER BY search_count DESC LIMIT 6",
            [searchTerm]
        );

        let suggestions = rows.map(r => r.keyword);

        // 3. Fallback to Postgres Product Titles if keyword table is empty
        if (suggestions.length === 0 && db.oracle) {
            const prodRes = await db.oracle.query(
                "SELECT DISTINCT title FROM products WHERE title ILIKE $1 LIMIT 6",
                [`%${cleanQ}%`]
            );
            prodRes.rows.forEach(p => suggestions.push(p.title));
        }

        // 4. 💾 Save to Redis Cache for 1 Hour (3600 seconds)
        await redis.setEx(cacheKey, 3600, JSON.stringify(suggestions));

        res.json(suggestions);

    } catch (e) {
        console.error("🔴 Suggestions Error:", e.message);
        res.json([]);
    }
};
// controllers/productController.js -> Replace getProductBySlug

exports.getProductBySlug = async (req, res) => {
    try {
        const rawParam = req.params.slug || '';
        const decodedParam = decodeURIComponent(rawParam).trim();
        if (!decodedParam || decodedParam === 'undefined') {
            return res.status(400).json({ message: "Invalid slug" });
        }

        const productCacheKey = `product_${decodedParam}`;
        const CACHE_HEADER = 'public, max-age=3600';

        // 1. Check Redis Cache
        const cachedProduct = await redis.get(productCacheKey);
        if (cachedProduct) {
            console.log(`⚡ [REDIS HIT] Serving Product "${decodedParam}" from Cache`);
            await redis.hIncrBy('product_views_buffer', JSON.parse(cachedProduct).id, 1);
            res.setHeader('Cache-Control', CACHE_HEADER);
            return res.json(JSON.parse(cachedProduct));
        }

        console.log(`🟢 [ORACLE DB] Cache Miss! Fetching Product "${decodedParam}" from Postgres...`);

        // 2. 🟢 SQL Query (Added warranty_type & warranty_details)
        let result = await db.oracle.query(
            "SELECT id, supplier_id, category_id, title, description, price, discounted_price, quantity, status, sku, slug, image_url, image_urls, video_url, package_information, colors, sizes, season, warranty_type, warranty_details FROM products WHERE id = $1 OR slug = $1 LIMIT 1", 
            [decodedParam]
        );

        // Smart SKU Peeling Fallback
        if (result.rows.length === 0 && decodedParam.includes('-')) {
            const parts = decodedParam.split('-');
            const lastPart = parts[parts.length - 1];
            const secondLastPart = parts[parts.length - 2];
            const fullSku = `${secondLastPart}-${lastPart}`;
            const peeledSlug = parts.slice(0, parts.length - 2).join('-');

            result = await db.oracle.query(
                "SELECT id, supplier_id, category_id, title, description, price, discounted_price, quantity, status, sku, slug, image_url, image_urls, video_url, package_information, colors, sizes, season, warranty_type, warranty_details FROM products WHERE sku = $1 OR sku = $2 OR slug = $3 OR id = $2 LIMIT 1", 
                [fullSku, lastPart, peeledSlug]
            );
        }

        if (result.rows.length === 0) return res.status(404).json({ message: "Not found" });

        const product = result.rows[0];

        // Views calculation
        const dbViews = parseInt(product.views || 0);
        const bufferViews = parseInt(await redis.hGet('product_views_buffer', String(product.id)) || 0);
        const totalViews = dbViews + bufferViews;

        // controllers/productController.js (Inside getProductBySlug function)

// controllers/productController.js (Inside getProductBySlug function)

const [varRes, supRes, revRes, relRes, catRes, promotedRes, favCountRes, discountRes] = await Promise.all([
    db.oracle.query("SELECT id, custom_color as color, custom_size as size, price, stock, sku, image_url as image FROM variants WHERE product_id = $1", [product.id]), 
    db.suppliers.query("SELECT id, brand_name, profile_pic, verified_status, supplier_code, average_rating, followers_count, total_products, city FROM suppliers WHERE LOWER(TRIM(id)) = LOWER(TRIM(?)) LIMIT 1", [String(product.supplier_id || '').trim()]),
    db.reviews.query("SELECT id, user_name, rating, comment, image_urls, created_at FROM reviews WHERE product_id = ? ORDER BY created_at DESC LIMIT 10", [product.id]),
    db.oracle.query("SELECT id, title, slug, sku, price, discounted_price, quantity, image_url, image_urls, video_url, supplier_id FROM products WHERE category_id = $1 AND id != $2 AND status='in_stock' LIMIT 8", [product.category_id || '0', product.id]),
    db.inventory.query("SELECT c1.name as sub_name, c1.slug as sub_slug, c2.name as parent_name, c2.slug as parent_slug FROM categories c1 LEFT JOIN categories c2 ON c1.parent_id = c2.id WHERE c1.id = ?", [product.category_id || '0']),
    db.inventory.query("SELECT id FROM promoted_products WHERE product_id = ? AND payment_status='paid' AND end_date > NOW() LIMIT 1", [product.id]),
    (db.db_social || db.social) ? (db.db_social || db.social).query("SELECT COUNT(*) as total FROM product_favorites WHERE product_id = ?", [product.id]) : Promise.resolve([[{total: 0}]]),
    
    // 🟢 FIX: Select ALL columns (d.*) from discounts table to catch 'expiration' column
    db.inventory.query("SELECT d.* FROM discount_products dp JOIN discounts d ON dp.discount_id = d.id WHERE d.is_active = 1 AND dp.product_id = ? LIMIT 1", [product.id]).catch(() => [[ ]])
]);

        let relatedRaw = relRes.rows || [];
        if (relatedRaw.length === 0) {
            const fallbackRes = await db.oracle.query(
                "SELECT id, title, slug, sku, price, discounted_price, quantity, image_url, image_urls, video_url, supplier_id FROM products WHERE id != $1 AND status='in_stock' ORDER BY created_at DESC LIMIT 8",
                [product.id]
            );
            relatedRaw = fallbackRes.rows || [];
        }

        const parsed = parseProduct(product);
        const relatedEnriched = await constructProductCards(relatedRaw);

        const supplierInfo = supRes[0][0] || null;
        const brandName = supplierInfo ? supplierInfo.brand_name : 'SJ10 Official';

        // 🟢 3. PRESERVE ALL IMAGES (DO NOT DELETE parsed.image_urls)
        const allProductImages = Array.isArray(parsed.image_urls) && parsed.image_urls.length > 0 
            ? parsed.image_urls 
            : (parsed.image_url ? [parsed.image_url] : []);

        // 🟢 1. CLEAR & EASY DISCOUNT EXTRACTION
        const discountRows = discountRes[0] || [];
        const activeDiscount = discountRows[0] || null;

        // Discount ka Name (e.g. "Agust Special")
        const discountName = activeDiscount ? activeDiscount.name : null;

        // Discount ki Expiry Date (Chahe DB mein column ka naam 'expiration' ho, 'end_time' ho ya 'end_date' ho)
        const discountEndTime = activeDiscount 
            ? (activeDiscount.expiration || activeDiscount.end_time || activeDiscount.end_date || activeDiscount.valid_until || null)
            : null;

        // 🟢 2. FINAL RESPONSE OBJECT
        const response = {
            id: parsed.id,
            supplier_id: product.supplier_id,
            category_id: product.category_id,
            title: parsed.title,
            slug: parsed.slug,
            sku: parsed.sku,
            description: parsed.description,
            price: parseFloat(parsed.price || 0),
            discounted_price: parseFloat(parsed.discounted_price || parsed.price || 0),
            quantity: parseInt(product.quantity || 0),
            status: product.status || 'in_stock',
            
            image_url: parsed.image_url,
            image_urls: allProductImages,
             video_url: product.video_url || null,

            warranty_type: product.warranty_type || null,
            warranty_details: product.warranty_details || null,
            warranty: product.warranty_details || product.warranty_type || "No Warranty Available",

            package_information: parsed.package_information || "",
            colors: parsed.colors ? String(parsed.colors).replace(/[\[\]"]/g, '').split(',') : ["Standard"],
            sizes: parsed.sizes ? String(parsed.sizes).replace(/[\[\]"]/g, '').split(',') : ["Standard"],
            season: parsed.season || "All Season",
            views: totalViews,
            stats: {
                views: totalViews,
                favorites: parseInt(favCountRes[0][0]?.total || 0)
            },
            brand_name: brandName, 
            supplier: supplierInfo ? {
                id: supplierInfo.id,
                name: brandName, 
                brand_name: brandName,
                profile_pic: supplierInfo.profile_pic,
                verified_status: supplierInfo.verified_status,
                supplier_code: supplierInfo.supplier_code,
                average_rating: parseFloat(supplierInfo.average_rating || 0),
                followers_count: parseInt(supplierInfo.followers_count || 0),
                total_products: parseInt(supplierInfo.total_products || 0),
                city: supplierInfo.city
            } : null,
            variants: varRes.rows || [], 
            reviews: revRes[0] || [], 
            
            related_products: relatedEnriched, 
            relatedProducts: relatedEnriched,  
            seller_products: relatedEnriched,  
            sellerProducts: relatedEnriched,   
            
            category_info: {
                name: catRes[0][0]?.sub_name || "Collection",
                slug: catRes[0][0]?.sub_slug || "all",
                parent_name: catRes[0][0]?.parent_name || null,
                parent_slug: catRes[0][0]?.parent_slug || null
            },
            
            // 🟢 CLEAN DISCOUNT FIELDS
            is_promoted: promotedRes[0]?.length > 0,
            discount_label: discountName,       // "Agust Special"
            discount_end_time: discountEndTime   // "2026-09-09..."
        };

        // Save to Redis Cache
        await redis.setEx(productCacheKey, 86400, JSON.stringify(response));

        await redis.hIncrBy('product_views_buffer', String(product.id), 1);

        res.setHeader('Cache-Control', CACHE_HEADER);
        res.json(response);

    } catch (e) {
        console.error("🔴 Detail Error:", e.message);
        res.status(500).json({ message: "Server Error" });
    }
};
/* ======================================================
   3. CATEGORY ROWS (UPDATED: Selecting the SKU column)
   ====================================================== */
/* ======================================================
   🔥 CATEGORY ROWS (ORACLE DB)
   ====================================================== */
/* ======================================================
   🔥 CATEGORY ROWS (VIRAL SORTING + ORACLE DB)
   Priority: Reviews > Favorites > Views
   ====================================================== */
exports.getCategoryRows = async (req, res) => {
    // 🔥 YEH LOG SAB SE OOPAR HAI
    console.log("📡 [REQUEST] Frontend calling: getCategoryRows");

    try {
        console.log("🟢 [ORACLE DB] Fetching Viral Category Rows from Oracle...");
        const [allCats] = await db.inventory.query("SELECT id, name, slug, parent_id FROM categories ORDER BY name ASC");

        const parents = allCats.filter(c => !c.parent_id);
        const children = allCats.filter(c => c.parent_id); 

        const childMap = new Map();
        children.forEach(c => {
            if (!childMap.has(c.parent_id)) childMap.set(c.parent_id, []);
            childMap.get(c.parent_id).push(c.id);
        });

        const promises = parents.map(async p => {
            const subIds = childMap.get(p.id) || [];
            const ids = [p.id, ...subIds];

            if (ids.length === 0) return null;

            try {
                // Postgres placeholders
                const placeholders = ids.map((_, i) => `$${i + 1}`).join(',');
                
                // Fetch 30 products to sort them by "Viral" metrics
                const sql = `
                    SELECT * FROM products 
                    WHERE category_id IN (${placeholders}) 
                    AND status='in_stock' 
                    LIMIT 30
                `;
                
                // 🚨 ORACLE SE DATA LAA RAHAY HAIN
                const res = await db.oracle.query(sql, ids);
                
                if(res.rows.length > 0) {
                    let enriched = await constructProductCards(res.rows);
                    
                    // Add Favorites Count for sorting
                    let favMap = new Map();
                    if (db.db_social) {
                        try {
                            const pIds = enriched.map(ep => String(ep.id));
                            const [fCounts] = await db.db_social.query("SELECT product_id, COUNT(*) as c FROM product_favorites WHERE product_id IN (?) GROUP BY product_id", [pIds.length ? pIds : ['0']]);
                            fCounts.forEach(f => favMap.set(String(f.product_id), f.c));
                        } catch(e) {}
                    }
                    
                    enriched.forEach(ep => ep.favorites = favMap.get(String(ep.id)) || 0);

                    // 🔥 VIRAL SORTING ALGORITHM 🔥
                    enriched.sort((a, b) => {
                        if (b.review_count !== a.review_count) return b.review_count - a.review_count; // P1: Reviews
                        if (b.favorites !== a.favorites) return b.favorites - a.favorites; // P2: Favorites
                        return b.views - a.views; // P3: Views
                    });

                    // Top 10 viral products nikal lo
                    return { category_id: p.id, category_name: p.name, category_slug: p.slug, products: enriched.slice(0, 10) };
                }
            } catch(e) {
                console.error(`🔴 Oracle Category Row Error (Cat ID: ${p.id}):`, e.message);
            }
            return null;
        });

        const rows = (await Promise.all(promises)).filter(r => r);

        res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=3600');
        res.json(rows);

    } catch (e) { 
        console.error("🔴 CategoryRows Master Error:", e.message);
        res.json([]); 
    }
};
/* ======================================================
   🔥 CATEGORY PRODUCTS FEED (100% ORACLE DB)
   ====================================================== */
exports.getProductsByCategorySlug = async (req, res) => {
    try {
        const { slug } = req.params;
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 40;
        const offset = (page - 1) * limit;
        
        const { sort = 'default', search, maxPrice, hasVideo, showVerified } = req.query;

        console.log(`🟢 [ORACLE DB] Fetching Products for Category: ${slug}`);

        // 1. Get Category Info from TiDB (MySQL)
        const [catRows] = await db.inventory.query("SELECT id, name, slug FROM categories WHERE slug = ?", [slug]);
        if (catRows.length === 0) return res.status(404).json({ message: "Category not found" });
        const category = catRows[0];

        // 2. Get All Subcategory IDs (taake parent category mein children ka data bhi aaye)
        const [children] = await db.inventory.query("SELECT id FROM categories WHERE parent_id = ?", [category.id]);
        const allCategoryIds = [category.id, ...children.map(c => c.id)];

        // 3. Build Oracle (Postgres) Query
        let sql = `SELECT * FROM products WHERE status = 'in_stock'`;
        let countSql = `SELECT COUNT(*) as total FROM products WHERE status = 'in_stock'`;
        let args = [];
        let pIndex = 1; // Postgres uses $1, $2...

        // --- A. Category Filter ---
        const placeholders = allCategoryIds.map((_, i) => `$${pIndex + i}`).join(',');
        sql += ` AND category_id IN (${placeholders})`;
        countSql += ` AND category_id IN (${placeholders})`;
        args.push(...allCategoryIds);
        pIndex += allCategoryIds.length;

        // --- B. Search Filter (ILIKE for case-insensitive) ---
        if (search) {
            sql += ` AND (title ILIKE $${pIndex} OR description ILIKE $${pIndex})`;
            countSql += ` AND (title ILIKE $${pIndex} OR description ILIKE $${pIndex})`;
            args.push(`%${search.trim()}%`);
            pIndex++;
        }

        // --- C. Price Filter (Uses actual selling price) ---
        if (maxPrice) {
            sql += ` AND COALESCE(discounted_price, price) <= $${pIndex}`;
            countSql += ` AND COALESCE(discounted_price, price) <= $${pIndex}`;
            args.push(parseFloat(maxPrice));
            pIndex++;
        }

        // --- D. Video Filter ---
        if (hasVideo === 'true') {
            const videoClause = ` AND (video_url IS NOT NULL AND video_url != '' OR image_urls LIKE '%.mp4%')`;
            sql += videoClause;
            countSql += videoClause;
        }

        // --- E. Sorting (Uses actual selling price) ---
        if (sort === 'price_high') sql += ` ORDER BY COALESCE(discounted_price, price) DESC`;
        else if (sort === 'price_low') sql += ` ORDER BY COALESCE(discounted_price, price) ASC`;
        else sql += ` ORDER BY created_at DESC`;

        // --- F. Pagination ---
        sql += ` LIMIT $${pIndex} OFFSET $${pIndex + 1}`;
        const finalArgs = [...args, limit, offset];

        // 4. Parallel Execution in Oracle
        const [pRes, cRes] = await Promise.all([
            db.oracle.query(sql, finalArgs),
            db.oracle.query(countSql, args)
        ]);

        // 5. Enrich with Supplier Data & Badges
        let enrichedProducts = await constructProductCards(pRes.rows);
        
        // --- G. Verified Supplier Filter (In-Memory) ---
        if (showVerified === 'true') {
            enrichedProducts = enrichedProducts.filter(p => p.supplier_verified === true);
        }

        res.set('Cache-Control', 'public, max-age=3600');
        res.json({ 
            category, 
            products: enrichedProducts, 
            total: parseInt(cRes.rows[0].total), 
            totalPages: Math.ceil(parseInt(cRes.rows[0].total) / limit), 
            currentPage: page 
        });

    } catch (e) { 
        console.error("🔴 Oracle Category Fetch Error:", e.message);
        res.status(500).json({message: "Server Error"}); 
    }
};
exports.incrementProductView = async (req, res) => {
    try {
        const { id } = req.params;
        if (!id || id === 'undefined') return res.json({ status: "ignored" });

        // 🔥 Redis Increment
        const newCount = await redis.hIncrBy('product_views_buffer', String(id), 1);
        
        // terminal mein log dikhane ke liye
        console.log(`📈 [VIEW] Product ID: ${id.substring(0,8)}... | New Buffer Count: ${newCount}`);

        res.json({ status: "ok" });
    } catch(e) {
        console.error("🔴 Redis View Error:", e.message);
        res.json({ status: "error" });
    }
};



exports.getActivePromotionalTimer = async (req, res) => {
    try {
        const [t] = await db.inventory.query("SELECT name, end_time, logo_url FROM promotional_timers WHERE is_active=1 AND end_time > NOW() LIMIT 1");
        res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=10');
        res.json(t[0] || null);
    } catch(e) { res.json(null); }
};

exports.getCategoriesWithSubcategories = async (req, res) => {
    try {
        const [parentsPromise, childrenPromise] = [
            db.inventory.query("SELECT id, name, image_url, slug FROM categories WHERE parent_id IS NULL ORDER BY name ASC"),
            db.inventory.query("SELECT id, name, image_url, slug, parent_id FROM categories WHERE parent_id IS NOT NULL")
        ];
        const [[parents], [children]] = await Promise.all([parentsPromise, childrenPromise]);
        const parentMap = new Map();
        parents.forEach(p => { p.subcategories = []; parentMap.set(p.id, p); });
        children.forEach(child => { if (parentMap.has(child.parent_id)) { parentMap.get(child.parent_id).subcategories.push(child); } });
        const response = { mainCats: parents };
        res.set('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=60'); 
        res.status(200).json(response);
    } catch (error) { res.status(500).json({ mainCats: [] }); }
};

/* ======================================================
   🔥 GET PRODUCT BY ID (ORACLE DB)
   ====================================================== */
exports.getProductById = async (req, res) => {
    try {
        const { id } = req.params;
        console.log(`🟢 [ORACLE DB] Fetching Product by ID: ${id}`);

        // 1. Fetch Product from Oracle
        const result = await db.oracle.query("SELECT * FROM products WHERE id = $1 LIMIT 1", [id]);
        
        if (result.rows.length === 0) {
            return res.status(404).json({ message: "Product not found in Oracle" });
        }

        const product = result.rows[0];

        // 2. Fetch Variants from Oracle
        let variants = [];
        try {
            const variantRes = await db.oracle.query("SELECT * FROM variants WHERE product_id = $1", [product.id]);
            variants = variantRes.rows;
        } catch (e) {
            console.error("🔴 Oracle Variants Error:", e.message);
        }

        const finalProduct = parseProduct(product);
        finalProduct.variants = variants; 
        
        res.json(finalProduct);

    } catch (error) {
        console.error("🔴 Oracle Get Product By ID Error:", error.message);
        res.status(500).json({ message: "Server Error" });
    }
};

// --- THIS LINE ALSO NEEDS TO BE IN THE FILE to export getExploreFeed correctly if you replaced getAllProducts logic completely




/* ======================================================
   🔥 ULTIMATE SITEMAP GENERATOR (ORACLE + REDIS)
   Cache Timing: 24 Hours (86400s)
   ====================================================== */
exports.getSitemapUrls = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 1000;
        const offset = (page - 1) * limit;
        const cacheKey = `sitemap_urls_v2_p${page}_l${limit}`;

        // 1. Check Redis Super Cache
        const cached = await redis.get(cacheKey);
        if (cached) {
            console.log(`⚡ [REDIS] Serving Sitemap Page ${page} from Cache`);
            return res.json(JSON.parse(cached));
        }

        console.log(`🟢 [ORACLE DB] Cache Miss! Generating Sitemap Page ${page}...`);

        // 2. Fetch from Oracle Postgres (Single Query, No Shards)
        const sql = `
            SELECT title, slug, sku, created_at as lastmod, image_urls, video_url, LEFT(description, 200) as short_desc 
            FROM products 
            ORDER BY id ASC 
            LIMIT $1 OFFSET $2
        `;
        
        // Parallel queries: Data + Total Count
        const [dataRes, countRes] = await Promise.all([
            db.oracle.query(sql, [limit, offset]),
            db.oracle.query("SELECT COUNT(*) as total FROM products")
        ]);

        const response = {
            products: dataRes.rows,
            totalCount: parseInt(countRes.rows[0].total)
        };

        // 3. Save to Redis for 24 Hours
        await redis.setEx(cacheKey, 86400, JSON.stringify(response));

        res.json(response);

    } catch (e) {
        console.error("🔴 Oracle Sitemap Error:", e.message);
        res.status(500).json({ products: [], totalCount: 0 });
    }
};

/* ======================================================
   🔥 LIGHTWEIGHT COUNT ENDPOINT (ORACLE + REDIS)
   ====================================================== */
exports.getSitemapCount = async (req, res) => {
    const cacheKey = "sitemap_total_count_v2";
    try {
        // 1. Check Redis
        const cachedCount = await redis.get(cacheKey);
        if (cachedCount) {
            console.log("⚡ [REDIS] Serving Sitemap Count from Cache");
            return res.json({ total: parseInt(cachedCount) });
        }

        console.log("🟢 [ORACLE DB] Cache Miss! Fetching Total Product Count...");

        // 2. Query Oracle (Direct Count)
        const result = await db.oracle.query("SELECT COUNT(id) as total FROM products");
        const totalCount = parseInt(result.rows[0].total || 0);

        // 3. Save to Redis for 24 Hours
        await redis.setEx(cacheKey, 86400, String(totalCount));

        // Browser Cache Header (1 Hour)
        res.set('Cache-Control', 'public, s-maxage=3600'); 
        res.json({ total: totalCount });

    } catch (e) {
        console.error("🔴 Sitemap Count Oracle Error:", e.message);
        res.status(500).json({ total: 0 });
    }
};
exports.getGoogleShoppingProducts = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 1000;
        const offset = (page - 1) * limit;
        const cacheKey = `google_json_feed_pg_${page}`;

        // 1. Check Redis Super Cache
        const cachedData = await redis.get(cacheKey);
        if (cachedData) {
            console.log(`⚡ [REDIS] Serving Google JSON Feed Page ${page} from Cache`);
            return res.json(JSON.parse(cachedData));
        }

        console.log(`🟢 [ORACLE DB] Cache Miss! Generating Google JSON Feed Page ${page}...`);

        // 2. Fetch from Oracle
        const sql = `SELECT id, title, slug, sku, description, price, discounted_price, image_urls, image_url as thumbnail, brand
                     FROM products WHERE status = 'in_stock' ORDER BY id ASC LIMIT $1 OFFSET $2`;
        const pRes = await db.oracle.query(sql, [limit, offset]);
        const products = pRes.rows;

        if (products.length === 0) return res.json({ products: [], totalCount: 0 });

        const pIds = products.map(p => p.id);
        const vRes = await db.oracle.query(`SELECT * FROM variants WHERE product_id IN (${pIds.map((_, i) => `$${i + 1}`).join(',')})`, pIds);
        const allVariants = vRes.rows;

        const finalProducts = products.map(p => {
            let imageList = [];
            try {
                const parsed = typeof p.image_urls === 'string' ? JSON.parse(p.image_urls) : p.image_urls;
                imageList = Array.isArray(parsed) ? parsed : [p.thumbnail || p.image_url].filter(Boolean);
            } catch(e) { imageList = [p.thumbnail || p.image_url].filter(Boolean); }

            return {
                id: p.sku || `SJ10-${p.id}`,
                title: p.title,
                description: p.description,
                link: `https://www.sj10.pk/products/${p.slug}${p.sku ? '-' + p.sku : ''}`,
                image_links: imageList, 
                price: parseFloat(p.price || 0),
                sale_price: parseFloat(p.discounted_price || p.price || 0),
                brand: (p.brand && p.brand.trim() !== "") ? p.brand : "SJ10",
                variants: allVariants.filter(v => v.product_id === p.id)
            };
        });

        const countRes = await db.oracle.query("SELECT COUNT(*) FROM products WHERE status = 'in_stock'");
        const response = { products: finalProducts, totalCount: parseInt(countRes.rows[0].count) };

        // 3. Save to Redis for 2 Hours
        await redis.setEx(cacheKey, 7200, JSON.stringify(response));

        res.json(response);
    } catch (e) {
        console.error("🔴 JSON Feed Error:", e.message);
        res.status(500).json({ products: [] });
    }
};
exports.getGoogleShoppingMasterFeed = async (req, res) => {
  const cacheKey = "google_shopping_xml_master";
  try {
    // 1. Check Redis First
    const cachedXml = await redis.get(cacheKey);
    if (cachedXml) {
        console.log("⚡ [REDIS] Serving Master XML Feed from Super Cache");
        res.set('Content-Type', 'application/xml');
        return res.send(cachedXml);
    }

    console.log("🟢 [ORACLE DB] Cache Miss! Generating Massive Master XML Feed...");

    const BASE_URL = "https://www.sj10.pk";
    const result = await db.oracle.query("SELECT id, title, slug, sku, description, price, discounted_price, image_urls, image_url FROM products WHERE status = 'in_stock'");
    const allProducts = result.rows;

    const escapeXml = (str) => String(str || "").replace(/[<>&'"]/g, (c) => ({'<':'&lt;','>':'&gt;','&':'&amp;','\'':'&apos;','"':'&quot;'}[c] || c));

    let xml = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n<title>SJ10.pk Master Product Feed</title>\n<link>${BASE_URL}</link>\n<description>Best Online Shopping in Pakistan</description>`;

    allProducts.forEach(p => {
        const fullLink = `${BASE_URL}/products/${p.slug}${p.sku ? '-' + p.sku : ''}`;
        let imageUrl = p.image_url || "";
        try {
            if (p.image_urls) {
                const arr = typeof p.image_urls === 'string' ? JSON.parse(p.image_urls) : p.image_urls;
                if(Array.isArray(arr) && arr.length > 0) imageUrl = arr[0];
            }
        } catch(e) {}

        xml += `\n<item>\n  <g:id>${escapeXml(p.sku || p.id)}</g:id>\n  <g:title>${escapeXml(p.title)}</g:title>\n  <g:description>${escapeXml(p.description ? p.description.substring(0, 2000) : p.title)}</g:description>\n  <g:link>${escapeXml(fullLink)}</g:link>\n  <g:image_link>${escapeXml(imageUrl)}</g:image_link>\n  <g:availability>in stock</g:availability>\n  <g:price>${parseFloat(p.price)} PKR</g:price>\n  ${parseFloat(p.discounted_price) < parseFloat(p.price) ? `<g:sale_price>${parseFloat(p.discounted_price)} PKR</g:sale_price>` : ''}\n  <g:brand>SJ10</g:brand>\n</item>`;
    });

    xml += `\n</channel>\n</rss>`;

    // 2. Save entire XML string to Redis for 4 Hours
    await redis.setEx(cacheKey, 14400, xml);

    res.set('Content-Type', 'application/xml');
    res.send(xml);
  } catch (e) {
    console.error("🔴 XML Feed Error:", e.message);
    res.status(500).send("Error generating feed");
  }
};
/* ======================================================
   🚀 REAL-TIME LATEST PRODUCTS (NO-CACHE)
   Fetches the 40 most recent entries across all shards
   ====================================================== */
/* ======================================================
   🚀 REAL-TIME LATEST PRODUCTS (ORACLE DB)
   ====================================================== */
exports.getLatestProductsRealTime = async (req, res) => {
    try {
        // 🔥 YEH LOG TERMINAL MEIN AAYEGA TOU MATLAB ORACLE CHAL RAHA HAI
        console.log("🟢 [ORACLE DB] Fetching Latest Real-Time Products...");

        // Seedha Oracle se 40 latest products uthao (No Turso Shards!)
        const sql = `
            SELECT id, title, slug, sku, price, discounted_price, quantity, 
                   image_urls, video_url, supplier_id, created_at 
            FROM products 
            WHERE status = 'in_stock'
            ORDER BY created_at DESC 
            LIMIT 40
        `;
        
        const result = await db.oracle.query(sql);

        // Enrich with Supplier Badges and Ratings
        const finalProducts = await constructProductCards(result.rows || []);

        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.status(200).json(finalProducts);

    } catch (error) {
        console.error("🔴 Latest Products Oracle Error:", error.message);
        res.status(500).json({ message: "Failed to fetch fresh products from Oracle" });
    }
};


/**
 * 🔥 LIGHTWEIGHT PRODUCT CARDS API (100% ORACLE DB)
 * Optimized for: Extreme speed, Low Bandwidth, and Oracle Postgres
 */
exports.getProductCards = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 40; 
        const offset = (page - 1) * limit;

        console.log(`🟢 [ORACLE DB] Fetching Lite Product Cards -> Page: ${page}`);

        // 1. Fetch from Oracle (No Shards needed!)
        const sql = `
            SELECT id, title, slug, sku, price, discounted_price, quantity, 
                   image_url, image_urls, video_url, supplier_id 
            FROM products 
            WHERE status = 'in_stock'
            ORDER BY created_at DESC 
            LIMIT $1 OFFSET $2
        `;
        const args = [limit, offset];

        const result = await db.oracle.query(sql, args);
        const rawProducts = result.rows;

        if (rawProducts.length === 0) {
            return res.json({ products: [], hasMore: false });
        }

        // 2. Prepare for Cross-DB Enrichment (TiDB MySQL)
        const productIds = rawProducts.map(p => p.id);
        const supplierIds = [...new Set(rawProducts.map(p => p.supplier_id).filter(Boolean))];
        
        let supplierMap = new Map();
        let ratingsMap = new Map();

        // 3. Parallel Enrichment from TiDB
        const enrichmentPromises = [];

        if (supplierIds.length > 0) {
            enrichmentPromises.push(
                db.suppliers.query("SELECT id, verified_status, brand_name FROM suppliers WHERE id IN (?)", [supplierIds])
                .then(([rows]) => rows.forEach(s => {
                    supplierMap.set(String(s.id), {
                        isVerified: String(s.verified_status).toLowerCase() === 'verified',
                        brand: s.brand_name
                    });
                }))
            );
        }

        if (productIds.length > 0) {
            enrichmentPromises.push(
                db.reviews.query("SELECT product_id, avg_rating, review_count FROM product_ratings WHERE product_id IN (?)", [productIds])
                .then(([rows]) => rows.forEach(r => {
                    ratingsMap.set(String(r.product_id), {
                        rating: parseFloat(r.avg_rating),
                        count: parseInt(r.review_count)
                    });
                }))
            );
        }

        await Promise.all(enrichmentPromises).catch(e => console.error("Enrichment Error:", e.message));

        // 4. Format to Ultra-Lite Shorthand Object
        const optimizedProducts = rawProducts.map(p => {
            const sInfo = supplierMap.get(String(p.supplier_id)) || { isVerified: false, brand: 'SJ10 Official' };
            const rInfo = ratingsMap.get(String(p.id)) || { rating: 0, count: 0 };

            // Image and Video logic
            let finalImg = p.image_url;
            try {
                const parsedImgs = typeof p.image_urls === 'string' ? JSON.parse(p.image_urls) : p.image_urls;
                if (Array.isArray(parsedImgs) && parsedImgs.length > 0) finalImg = parsedImgs[0];
            } catch(e) {}

            const hasVideo = (p.video_url && p.video_url.length > 5) || (typeof p.image_urls === 'string' && p.image_urls.includes('.mp4'));

            return {
                id: p.id,
                t: p.title,               // title
                s: p.slug,                // slug
                sku: p.sku || 'N/A',      // sku
                p: parseFloat(p.price),   // price
                dp: parseFloat(p.discounted_price || p.price), // discounted price
                img: finalImg,            // image
                v: sInfo.isVerified,      // verified
                b: sInfo.brand,           // brand
                r: rInfo.rating,          // rating
                rc: rInfo.count,          // review count
                hv: hasVideo,             // has video
                q: parseInt(p.quantity ?? 0, 10) || 0
            };
        });

        // 🔥 Edge Caching Headers
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=2592000');

        res.json({
            products: optimizedProducts,
            page,
            hasMore: rawProducts.length === limit
        });

    } catch (error) {
        console.error("🔴 Oracle Lite Cards Error:", error.message);
        res.status(500).json({ message: "Error fetching cards" });
    }
};

// 1. Dedicated Banners API (12 Hours)
exports.getBanners = async (req, res) => {
    try {
        const [banners] = await db.inventory.query("SELECT id, image_url, link_url FROM banners WHERE is_active = 1");
        // 12 Hour Cache (43,200 seconds)
        res.setHeader('Cache-Control', 'public, s-maxage=43200, stale-while-revalidate=3600');
        res.json(banners);
    } catch (e) { res.json([]); }
};

/* ======================================================
   🔥 SMART POPULAR PRODUCTS API (VIRAL LOGIC + ORACLE DB)
   Priority: Reviews (Proxy for Sales) > Favorites > Views
   Features: Zero Turso Hits, Highly Scalable, Postgres Optimized
   ====================================================== */
exports.getPopularProducts = async (req, res) => {
    try {
        console.log("🟢 [ORACLE DB] Fetching VIRAL & POPULAR Products...");

        // 1. Get IDs of the most reviewed products from TiDB MySQL (Proxy for High Sales)
        const [reviewedRows] = await db.reviews.query("SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 45");
        const revIds = reviewedRows.map(r => String(r.product_id));

        // 2. Get IDs of the most favorited products from TiDB MySQL (Social DB)
        let favIds = [];
        if ((db.db_social || db.social)) {
            try {
                const [favRows] = await (db.db_social || db.social).query("SELECT product_id, COUNT(*) as fav_count FROM product_favorites GROUP BY product_id ORDER BY fav_count DESC LIMIT 45");
                favIds = favRows.map(r => String(r.product_id));
            } catch(e) { console.error("Social DB Query Warning:", e.message); }
        }

        // 3. 🚨 CORE FIX: Get IDs of most viewed products from Oracle Postgres (Bypasses viewsClient)
        let viewIds = [];
        try {
            const viewedRes = await db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' ORDER BY views DESC LIMIT 45");
            viewIds = viewedRes.rows.map(v => String(v.id));
        } catch(e) { console.error("Oracle Views Query Warning:", e.message); }

        // Combine all unique IDs
        let popularIds = [...new Set([...revIds, ...favIds, ...viewIds])].slice(0, 60);

        if (popularIds.length === 0) {
            // Fallback to latest products if no stats exist
            const fallback = await db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' ORDER BY created_at DESC LIMIT 40");
            popularIds = fallback.rows.map(r => String(r.id));
        }

        // 4. Fetch Products directly from Oracle PostgreSQL (Server 1)
        const rawProducts = await getProductsFromOracleByIds(popularIds);
        
        // Enrich Products using our optimized cards constructor
        let enriched = await constructProductCards(rawProducts);

        // Fetch exact favorites counts for these products from TiDB (Social DB)
        let favMap = new Map();
        if ((db.db_social || db.social) && popularIds.length > 0) {
            try {
                const [fCounts] = await (db.db_social || db.social).query("SELECT product_id, COUNT(*) as c FROM product_favorites WHERE product_id IN (?) GROUP BY product_id", [popularIds]);
                fCounts.forEach(f => favMap.set(String(f.product_id), f.c));
            } catch(e){}
        }

        // Apply Favorites counts to products for sorting
        enriched.forEach(p => p.favorites = favMap.get(String(p.id)) || 0);

        // 5. 🔥 THE ULTIMATE POPULARITY SORTING ALGORITHM 🔥
        enriched.sort((a, b) => {
            // Priority 1: Reviews Count (Best proxy for high sales)
            if (b.review_count !== a.review_count) return b.review_count - a.review_count;
            // Priority 2: Favorites Count (Highly desired)
            if (b.favorites !== a.favorites) return b.favorites - a.favorites;
            // Priority 3: Views (Most Viral)
            return b.views - a.views;
        });

        // Slice to return top 40 highly popular and sold products
        const finalProducts = enriched.slice(0, 40);

        res.setHeader('Cache-Control', 'public, s-maxage=7200, stale-while-revalidate=600');
        res.json(finalProducts);

    } catch (error) {
        console.error("🔴 Oracle Popular Algorithm Error:", error.message);
        res.status(200).json([]); 
    }
};
exports.getActiveStripBanners = async (req, res) => {
    try {
        const [rows] = await db.inventory.query(
            "SELECT video_url, redirect_link, device_type FROM strip_banners WHERE is_active = 1"
        );

        // 🔥 10-Day Edge Caching (864,000 seconds)
        // This ensures Cloudflare serves the response instantly to the App and Web
        res.setHeader('Cache-Control', 'public, s-maxage=864000, stale-while-revalidate=3600');
        
        res.status(200).json(rows);
    } catch (error) {
        console.error("Strip Banner Error:", error);
        res.status(500).json({ message: "Error fetching banners" });
    }
};

// Background Worker: Redis to Oracle
const syncViewsToOracle = async () => {
    try {
        const data = await redis.hGetAll('product_views_buffer');
        const ids = Object.keys(data);

        if (ids.length === 0) return;

        console.log(`\n☁️  [ORACLE SYNC] Moving ${ids.length} views from Redis to Database...`);

        for (const id of ids) {
            const count = parseInt(data[id]);
            if (count > 0) {
                // Oracle Query
                await db.oracle.query(
                    "UPDATE products SET views = COALESCE(views, 0) + $1 WHERE id = $2",
                    [count, id]
                );
            }
        }

        await redis.del('product_views_buffer');
        console.log("✅ [ORACLE SYNC] Success. Database is now updated.\n");

    } catch (error) {
        console.error("🔴 [ORACLE SYNC] Error:", error.message);
    }
};

// 🕒 Timer: 5 minute = 300,000 milliseconds
// Isay file ke end par check karein aur update kar dein:
setInterval(syncViewsToOracle, 5 * 60 * 1000);


/* ======================================================
   🔥 1. SEARCH SITEMAP MASTER INDEX (/sitemap-search.xml)
   Fixed: 1,000 Keywords Per Chunk Calculation
   ====================================================== */
exports.getSearchSitemapIndex = async (req, res) => {
    const cacheKey = "google_search_sitemap_master_index_xml_v2";
    try {
        const cachedXml = await redis.get(cacheKey);
        if (cachedXml) {
            res.set('Content-Type', 'application/xml');
            return res.send(cachedXml);
        }

        const BASE_URL = "https://www.sj10.pk";

        // Count total keywords in DB
        const [countRes] = await db.inventory.query(
            "SELECT COUNT(*) as total FROM search_keywords WHERE has_results = 1"
        ).catch(() => [[{ total: 0 }]]);

        const total = parseInt(countRes[0]?.total || 0);
        const perPage = 1000; // 🚨 STRICT 1,000 KEYWORDS PER PAGE
        const totalPages = Math.max(1, Math.ceil(total / perPage));

        let xml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
        xml += `<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n`;

        for (let i = 1; i <= totalPages; i++) {
            xml += `  <sitemap>\n`;
            xml += `    <loc>${BASE_URL}/sitemap-search-${i}.xml</loc>\n`;
            xml += `    <lastmod>${new Date().toISOString()}</lastmod>\n`;
            xml += `  </sitemap>\n`;
        }

        xml += `</sitemapindex>`;

        await redis.setEx(cacheKey, 86400, xml);
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
        res.send(xml);

    } catch (e) {
        console.error("🔴 Search Sitemap Index Error:", e.message);
        res.status(500).send("Error generating sitemap index");
    }
};
/* ======================================================
   🖼️ 2. SEARCH SITEMAP PAGE CHUNK (/sitemap-search-:page.xml)
   With Screen Debugger Comment
   ====================================================== */
exports.getSearchSitemapChunk = async (req, res) => {
    const rawPage = String(req.params.page || '1').replace(/[^0-9]/g, '');
    const page = parseInt(rawPage, 10) || 1;
    const limit = 1000;
    const offset = (page - 1) * limit;
    const cacheKey = `google_search_sitemap_chunk_v13_page_${page}`;

    try {
        const cachedXml = await redis.get(cacheKey).catch(() => null);
        if (cachedXml) {
            res.set('Content-Type', 'application/xml');
            res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
            return res.send(cachedXml);
        }

        const BASE_URL = 'https://www.sj10.pk';
        const R2_URL = process.env.CF_PUBLIC_URL || 'https://media.sj10.pk';

        // 1. Fetch keywords + 1 cached pool of popular products (1 DB hit instead of 1,000 sequential ILIKE queries!)
        const poolCacheKey = 'sitemap_prod_img_pool_v1';
        const getProdPool = async () => {
            try {
                const cPool = await redis.get(poolCacheKey);
                if (cPool) return JSON.parse(cPool);
            } catch (_) {}
            const resPg = await db.oracle.query(
                "SELECT title, image_url, image_urls FROM products WHERE status = 'in_stock' ORDER BY views DESC LIMIT 2000"
            ).catch(() => ({ rows: [] }));
            const compactPool = (resPg.rows || []).map((p) => {
                let rawImg = p.image_url;
                if (!rawImg && p.image_urls) {
                    try {
                        const arr = typeof p.image_urls === 'string' ? JSON.parse(p.image_urls) : p.image_urls;
                        if (Array.isArray(arr) && arr[0]) rawImg = arr[0];
                    } catch (_) {}
                }
                let imgUrl = `${BASE_URL}/logo.png`;
                if (rawImg) {
                    if (rawImg.startsWith('http')) imgUrl = rawImg;
                    else if (rawImg.startsWith('/')) imgUrl = `${BASE_URL}${rawImg}`;
                    else imgUrl = `${R2_URL}/${rawImg.replace(/^\//, '')}`;
                }
                return { t: String(p.title || ''), tl: String(p.title || '').toLowerCase(), img: imgUrl };
            });
            if (compactPool.length > 0) {
                redis.setEx(poolCacheKey, 7200, JSON.stringify(compactPool)).catch(() => {});
            }
            return compactPool;
        };

        const [[keywords], prodPool] = await Promise.all([
            db.inventory.query(
                `SELECT keyword FROM search_keywords WHERE has_results = 1 ORDER BY search_count DESC LIMIT ${limit} OFFSET ${offset}`
            ).catch(() => [[]]),
            getProdPool()
        ]);

        if (!keywords || keywords.length === 0) {
            const emptyXml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`;
            return res.status(200).type('application/xml').send(emptyXml);
        }

        const escapeXml = (str) => String(str || '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c] || c));
        const nowIso = new Date().toISOString();

        // Build fast first-word index in RAM (<2ms)
        const wordIndex = new Map();
        for (const item of prodPool) {
            const words = item.tl.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
            for (const w of words) {
                if (!wordIndex.has(w)) wordIndex.set(w, item);
            }
        }

        const chunks = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">'
        ];

        for (const row of keywords) {
            const cleanKw = String(row.keyword || '').trim().toLowerCase();
            if (!cleanKw) continue;
            const fullUrl = `${BASE_URL}/search?q=${encodeURIComponent(cleanKw)}`;
            const kwWords = cleanKw.split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
            let matched = null;
            for (const w of kwWords) {
                if (wordIndex.has(w)) { matched = wordIndex.get(w); break; }
            }
            const imageUrl = matched ? matched.img : `${BASE_URL}/logo.png`;
            const imageTitle = matched ? matched.t : `${cleanKw} Online Shopping in Pakistan SJ10`;

            chunks.push(
                `  <url><loc>${escapeXml(fullUrl)}</loc><lastmod>${nowIso}</lastmod><changefreq>daily</changefreq><priority>0.8</priority>` +
                `<image:image><image:loc>${escapeXml(imageUrl)}</image:loc><image:title>${escapeXml(imageTitle)}</image:title></image:image></url>`
            );
        }

        chunks.push('</urlset>');
        const xml = chunks.join('\n');

        redis.setEx(cacheKey, 86400, xml).catch(() => {});
        res.set('Content-Type', 'application/xml');
        res.set('Cache-Control', 'public, max-age=3600, s-maxage=86400');
        return res.send(xml);
    } catch (e) {
        console.error('Sitemap Chunk Error:', e.message);
        return res.status(500).send('Error generating sitemap chunk');
    }
};
exports.getSearchSitemapCount = async (req, res) => {
    try {
        const [countRes] = await db.inventory.query("SELECT COUNT(*) as total FROM search_keywords WHERE has_results = 1");
        res.json({ total: parseInt(countRes[0]?.total || 0) });
    } catch(e) {
        res.json({ total: 254 });
    }
};

/* ======================================================
   🔥 DEDICATED VERTICAL BANNERS (TiDB + REDIS CACHE)
   Used strictly for Desktop view with Edge Caching
   ====================================================== */
exports.getVerticalBanners = async (req, res) => {
    const cacheKey = "vertical_banners_master_cache_v1";

    try {
        // 1. ⚡ Check Redis Super Cache first (Sub-2ms response)
        if (redis && typeof redis.get === 'function') {
            try {
                const cached = await redis.get(cacheKey);
                if (cached) {
                    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=43200');
                    return res.json(JSON.parse(cached));
                }
            } catch (redisErr) {
                console.warn("⚠️ [REDIS WARNING] Vertical banners cache read failed.");
            }
        }

        console.log("🟢 [TiDB MySQL] Fetching Vertical Banners from database...");

        // 2. Query TiDB MySQL db.inventory
        const [banners] = await db.inventory.query(
            "SELECT id, title, image_url, link_url, display_order FROM vertical_banners WHERE is_active = 1 ORDER BY display_order ASC LIMIT 10"
        );

        const bannerList = banners || [];

        // 3. 💾 Save to Redis for 24 Hours (86400 seconds)
        if (redis && typeof redis.setEx === 'function' && bannerList.length > 0) {
            try {
                await redis.setEx(cacheKey, 86400, JSON.stringify(bannerList));
            } catch (redisSetErr) {
                console.warn("⚠️ [REDIS WARNING] Failed to set vertical banners cache.");
            }
        }

        // 4. 🔥 Cloudflare Edge & Browser Caching Headers
        res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=43200');
        return res.status(200).json(bannerList);

    } catch (error) {
        console.error("🔴 Vertical Banners Fetch Error:", error.message);
        return res.status(200).json([]); // Crash proof fallback
    }
};
```

### 📁 `controllers/reviewController.js`
```javascript
// controllers/reviewController.js (Product Backend - Reviews + Fixed Supplier Push Bridge)
const db = require('../config/database');
const axios = require('axios');

// --- HELPER: Fast Oracle Product Lookup ---
const getProductFromOracle = async (productId) => {
    try {
        const res = await db.oracle.query(
            "SELECT title, supplier_id, image_url, image_urls FROM products WHERE id = $1 LIMIT 1", 
            [productId]
        );
        return res.rows[0] || null;
    } catch (e) {
        console.error("🔴 Oracle Fetch Error in Reviews:", e.message);
        return null;
    }
};

// ==============================================================
// 1. GET PRODUCT REVIEWS (For Product Detail Page)
// ==============================================================
exports.getProductReviews = async (req, res) => {
    try {
        const { productId } = req.params;
        const [reviews] = await db.reviews.query(
            "SELECT id, rating, comment, user_name, created_at, image_urls, order_id FROM reviews WHERE product_id = ? ORDER BY created_at DESC", 
            [productId]
        );
        
        const parsedReviews = reviews.map(r => ({
            ...r,
            rating: Math.max(1, Math.min(5, parseInt(r.rating) || 5)),
            image_urls: typeof r.image_urls === 'string' ? JSON.parse(r.image_urls || '[]') : (r.image_urls || [])
        }));

        res.set('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=10');
        res.status(200).json(parsedReviews);
    } catch (error) {
        console.error("Get Reviews Error:", error);
        res.status(500).json({ message: "Failed to fetch reviews." });
    }
};

// ==============================================================
// 2. GET USER REVIEWS (For Orders & Profile Page)
// ==============================================================
exports.getUserReviews = async (req, res) => {
    try {
        const userId = req.user.id;
        const [rows] = await db.reviews.query(
            "SELECT id, product_id, order_id, rating, comment, image_urls, created_at FROM reviews WHERE user_id = ? ORDER BY created_at DESC",
            [userId]
        );
        
        const reviews = rows.map(r => ({
            ...r,
            rating: Math.max(1, Math.min(5, parseInt(r.rating) || 5)),
            image_urls: typeof r.image_urls === 'string' ? JSON.parse(r.image_urls || '[]') : (r.image_urls || [])
        }));

        res.json(reviews);
    } catch (error) {
        console.error("Get User Reviews Error:", error);
        res.status(500).json({ message: "Error fetching user reviews" });
    }
};

// ==============================================================
// 🟢 3. CREATE REVIEW (With Instant Supplier App Notification)
// ==============================================================
exports.createReview = async (req, res) => {
    const reviewsConnection = await db.reviews.getConnection();
    const suppliersConnection = await db.suppliers.getConnection();

    try {
        const userId = req.user.id;
        const { productId } = req.params;
        const { rating, comment, userName, image_url, orderId } = req.body; 

        if (!rating) return res.status(400).json({ message: "Rating is required." });

        // 1. Fetch Product from Oracle
        const productInfo = await getProductFromOracle(productId);
        if (!productInfo) return res.status(404).json({ message: "Product not found in Oracle DB." });

        const { title: productName, supplier_id: supplierId } = productInfo;
        const cleanRating = Math.max(1, Math.min(5, parseInt(rating) || 5));

        // Start Transaction
        await reviewsConnection.beginTransaction();
        await suppliersConnection.beginTransaction();

        // 2. Parse Image URLs safely
        let finalImageUrls = [];
        try {
            finalImageUrls = typeof image_url === 'string' ? JSON.parse(image_url) : (image_url || []);
        } catch (e) {
            finalImageUrls = image_url ? [image_url] : [];
        }

        // 3. Insert Review into TiDB
        await reviewsConnection.execute(
            `INSERT INTO reviews 
            (product_id, supplier_id, user_id, rating, comment, user_name, image_urls, order_id, created_at) 
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
            [
                productId, 
                supplierId, 
                userId, 
                cleanRating, 
                comment || 'Satisfied with product.', 
                userName || 'Valued Customer', 
                JSON.stringify(finalImageUrls), 
                orderId || null
            ]
        );

        // 4. Update Supplier Overall Stats
        const [stats] = await reviewsConnection.query(
            "SELECT COUNT(*) as total, AVG(rating) as average FROM reviews WHERE supplier_id = ?",
            [supplierId]
        );
        
        await suppliersConnection.execute(
            "UPDATE suppliers SET total_reviews = ?, average_rating = ? WHERE id = ?",
            [stats[0].total, parseFloat(stats[0].average || 0).toFixed(1), supplierId]
        );

        // 5. Update Product Ratings
        const [prodStats] = await reviewsConnection.query(
            "SELECT COUNT(*) as total, AVG(rating) as average FROM reviews WHERE product_id = ?",
            [productId]
        );
        
        await reviewsConnection.execute(
            `INSERT INTO product_ratings (product_id, avg_rating, review_count) 
             VALUES (?, ?, ?) 
             ON DUPLICATE KEY UPDATE avg_rating = VALUES(avg_rating), review_count = VALUES(review_count)`,
            [productId, parseFloat(prodStats[0].average || 0).toFixed(1), prodStats[0].total]
        );

        await reviewsConnection.commit();
        await suppliersConnection.commit();

        // 🟢 6. GUARANTEED SUPPLIER NOTIFICATION DISPATCH (Async Bridge)
        const supplierBackendRaw = process.env.SUPPLIER_BACKEND_URL;
        if (supplierBackendRaw && supplierId) {
            const supplierBackendUrl = `${supplierBackendRaw.replace(/\/$/, '')}/api/internal/notify/new-review`;
            const internalKey = (process.env.INTERNAL_API_KEY || 'Sj10_Internal_AounAbbas_!@2025_#_TopSecret').replace(/['"]/g, '').trim();

            let firstThumb = finalImageUrls[0] || productInfo.image_url || null;

            axios.post(supplierBackendUrl, {
                supplierId: supplierId,
                productId: productId,
                productName: productName,
                rating: cleanRating,
                user_name: userName || 'A Customer',
                image: firstThumb,
                orderId: orderId || null
            }, { 
                headers: { 
                    'x-internal-api-key': internalKey,
                    'Content-Type': 'application/json'
                },
                timeout: 8000
            }).then(() => {
                console.log(`✅ [Review Sync Success] Supplier ${supplierId} alerted for ${cleanRating}★ review on "${productName}"`);
            }).catch(e => {
                console.error(`🔴 [Supplier Review Alert Failed]:`, e.response?.data || e.message);
            });
        }

        res.status(201).json({ 
            success: true, 
            message: "Review submitted successfully!", 
            rating: cleanRating 
        });

    } catch (error) {
        if (reviewsConnection) await reviewsConnection.rollback();
        if (suppliersConnection) await suppliersConnection.rollback();
        console.error("🔴 Review Submit Fatal Error:", error);
        res.status(500).json({ message: "Failed to submit review." });
    } finally {
        reviewsConnection.release();
        suppliersConnection.release();
    }
};
```

### 📁 `controllers/socialController.js`
```javascript
// controllers/socialController.js (Product Backend - With Full Diagnostic Logs)
const db = require('../config/database');
const axios = require('axios');

const ORDERS_BACKEND_URL = (process.env.ORDERS_BACKEND_URL || 'https://orders.sj10.pk').replace(/\/$/, '');
const SUPPLIER_BACKEND_URL = (process.env.SUPPLIER_BACKEND_URL || 'https://sj1osupplierbackend1.vercel.app').replace(/\/$/, '');
const INTERNAL_API_KEY = (process.env.INTERNAL_API_KEY || 'Sj10_Internal_AounAbbas_!@2025_#_TopSecret').replace(/['"]/g, '').trim();

// 🟢 ASYNC PUSH DISPATCHERS WITH FULL ERROR LOGGING
const sendPushToCustomerApp = (userId, title, body, imageUrl, url) => {
    setImmediate(async () => {
        try {
            await axios.post(`${ORDERS_BACKEND_URL}/api/internal/notify/broadcast`, {
                userIds: [userId],
                title,
                body,
                url: url || '/profile/favorites',
                imageUrl: imageUrl || null
            }, {
                headers: { 'x-internal-api-key': INTERNAL_API_KEY, 'Content-Type': 'application/json' },
                timeout: 8000
            });
            console.log(`✅ [User Push Sent] Delivered to User: ${userId}`);
        } catch (err) {
            console.error(`🔴 [User Push Error]:`, err.response?.data || err.message);
        }
    });
};

const sendPushToSupplierApp = (supplierId, title, body, imageUrl, url, type) => {
    setImmediate(async () => {
        try {
            console.log(`📡 [Supplier Ping] Attempting to notify Supplier: ${supplierId} at ${SUPPLIER_BACKEND_URL}/api/internal/notify/social-alert...`);
            
            const res = await axios.post(`${SUPPLIER_BACKEND_URL}/api/internal/notify/social-alert`, {
                supplierId,
                title,
                body,
                imageUrl: imageUrl || null,
                url: url || '/social/followers',
                type: type || 'social'
            }, {
                headers: { 'x-internal-api-key': INTERNAL_API_KEY, 'Content-Type': 'application/json' },
                timeout: 8000
            });
            console.log(`✅ [Supplier Ping SUCCESS] Response from Supplier Backend:`, res.data);
        } catch (err) {
            console.error(`🔴 [Supplier Ping FAILED] Status: ${err.response?.status} | Error:`, err.response?.data || err.message);
        }
    });
};

// --- Helper: Fetch Products from Oracle PostgreSQL ---
const getProductsFromOracleByIds = async (productIds) => {
    if (!productIds || productIds.length === 0) return [];
    try {
        const placeholders = productIds.map((_, i) => `$${i + 1}`).join(',');
        const sql = `SELECT id, title, image_urls, image_url, price, discounted_price, quantity, sku, slug, supplier_id FROM products WHERE id IN (${placeholders})`;
        const res = await db.oracle.query(sql, productIds);
        return res.rows || [];
    } catch (e) { 
        console.error("🔴 Oracle Fetch Error:", e.message);
        return []; 
    }
};

// ==============================================================
// 1. GET MY FAVORITES
// ==============================================================
exports.getMyFavorites = async (req, res) => {
    try {
        const userId = req.user.id;
        const [favRows] = await db.db_social.query(
            "SELECT product_id, created_at FROM product_favorites WHERE user_id = ? ORDER BY created_at DESC", 
            [userId]
        );

        if (!favRows || favRows.length === 0) return res.json([]);

        const productIds = favRows.map(row => row.product_id);
        const products = await getProductsFromOracleByIds(productIds);

        const detailedFavorites = products.map(p => {
            const favInfo = favRows.find(f => String(f.product_id) === String(p.id)); 
            let images = [];
            try { 
                if (Array.isArray(p.image_urls)) images = p.image_urls;
                else if (typeof p.image_urls === 'string' && p.image_urls.startsWith('[')) images = JSON.parse(p.image_urls);
                else images = [p.image_url || p.image_urls].filter(Boolean);
            } catch (e) { images = ["/placeholder.jpg"]; }

            return { 
                ...p, 
                price: parseFloat(p.price || 0),
                discounted_price: parseFloat(p.discounted_price || p.price || 0),
                image_urls: images, 
                favorited_at: favInfo ? favInfo.created_at : null 
            };
        });

        detailedFavorites.sort((a, b) => new Date(b.favorited_at) - new Date(a.favorited_at));
        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
        res.json(detailedFavorites);
    } catch (error) {
        res.status(500).json({ message: "Error fetching favorites" });
    }
};

// ==============================================================
// 🟢 2. TOGGLE PRODUCT FAVORITE (WITH DIRECT SUPPLIER DISPATCH)
// ==============================================================
exports.toggleFavoriteProduct = async (req, res) => {
    const connection = await db.db_social.getConnection();
    try {
        const userId = req.user.id;
        const { productId } = req.params;
        await connection.beginTransaction();

        const [existing] = await connection.query(
            "SELECT id FROM product_favorites WHERE user_id = ? AND product_id = ?", 
            [userId, productId]
        );

        let isFavorite = false;

        if (existing.length > 0) {
            await connection.query("DELETE FROM product_favorites WHERE id = ?", [existing[0].id]);
            await connection.commit();
            isFavorite = false;
        } else {
            await connection.query("INSERT INTO product_favorites (user_id, product_id, created_at) VALUES (?, ?, NOW())", [userId, productId]);
            await connection.commit();
            isFavorite = true;

            // 🟢 BACKGROUND NOTIFICATIONS
            setImmediate(async () => {
                try {
                    const [userRows] = await db.users.query("SELECT full_name FROM users WHERE id = ?", [userId]);
                    const userName = userRows[0]?.full_name || "A Customer";

                    const products = await getProductsFromOracleByIds([productId]);
                    if (products.length > 0) {
                        const product = products[0];
                        const supplierId = product.supplier_id;
                        const productTitle = product.title || "Product";

                        console.log(`📦 [Favorite Debug] Product: "${productTitle}" | Found Supplier ID: "${supplierId}"`);

                        let firstImage = null;
                        if (product.image_urls) {
                            try {
                                if (Array.isArray(product.image_urls)) firstImage = product.image_urls[0];
                                else if (typeof product.image_urls === 'string' && product.image_urls.startsWith('[')) firstImage = JSON.parse(product.image_urls)[0];
                                else firstImage = product.image_urls;
                            } catch (e) { firstImage = product.image_url; }
                        }

                        // A. User Notification
                        const userTitle = "❤️ Added to Wishlist!";
                        const userBody = `"${productTitle}" has been added to your favorites.`;
                        sendPushToCustomerApp(userId, userTitle, userBody, firstImage, `/products/${productId}`);

                        // B. Supplier Notification
                        if (supplierId && supplierId !== 'sj10-official' && supplierId !== 'unknown') {
                            const [supRows] = await db.suppliers.query("SELECT brand_name, full_name FROM suppliers WHERE id = ?", [supplierId]);
                            const supplierName = supRows[0]?.brand_name || supRows[0]?.full_name || "Store";

                            const supTitle = "❤️ Product Added to Favorites";
                            const supBody = `Dear ${supplierName}, ${userName} added "${productTitle}" to their favorites.`;

                            sendPushToSupplierApp(supplierId, supTitle, supBody, firstImage, `/products/${productId}`, "product_favorite");
                        } else {
                            console.warn(`⚠️ [Supplier Skipped] Invalid supplier_id: "${supplierId}" for Product ID: ${productId}`);
                        }
                    }
                } catch (favErr) {
                    console.error("🔴 Favorite Dispatch Error:", favErr.message);
                }
            });
        }

        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
        res.status(200).json({ 
            success: true, 
            message: isFavorite ? "Added to favorites" : "Removed from favorites", 
            isFavorite 
        });

    } catch (error) {
        if (connection) await connection.rollback();
        console.error("🔴 Toggle Favorite Error:", error.message);
        res.status(500).json({ message: "Action failed" });
    } finally {
        connection.release();
    }
};

// 3. CHECK FAVORITE STATUS
exports.checkFavoriteStatus = async (req, res) => {
    try {
        const [rows] = await db.db_social.query(
            "SELECT id FROM product_favorites WHERE user_id = ? AND product_id = ?", 
            [req.user.id, req.params.productId]
        );
        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
        res.status(200).json({ isFavorite: rows.length > 0 });
    } catch (error) {
        res.status(200).json({ isFavorite: false });
    }
};

// ==============================================================
// 🟢 4. TOGGLE FOLLOW SUPPLIER
// ==============================================================
exports.toggleFollowSupplier = async (req, res) => {
    const socialConnection = await db.db_social.getConnection();
    try {
        const userId = req.user.id;
        const { supplierId } = req.params;

        await socialConnection.beginTransaction();

        const [existing] = await socialConnection.query(
            "SELECT id FROM supplier_followers WHERE user_id = ? AND supplier_id = ?", 
            [userId, supplierId]
        );

        let isFollowing = false;

        if (existing.length > 0) {
            await socialConnection.query("DELETE FROM supplier_followers WHERE id = ?", [existing[0].id]);
            await db.suppliers.query(
                "UPDATE suppliers SET followers_count = GREATEST(0, followers_count - 1) WHERE id = ?", 
                [supplierId]
            );
            isFollowing = false;
        } else {
            await socialConnection.query(
                "INSERT INTO supplier_followers (user_id, supplier_id, created_at) VALUES (?, ?, NOW())", 
                [userId, supplierId]
            );
            await db.suppliers.query(
                "UPDATE suppliers SET followers_count = followers_count + 1 WHERE id = ?", 
                [supplierId]
            );
            isFollowing = true;
        }

        await socialConnection.commit();

        setImmediate(async () => {
            try {
                const [userRows] = await db.users.query("SELECT full_name, profile_pic FROM users WHERE id = ?", [userId]);
                const [supRows] = await db.suppliers.query("SELECT brand_name, full_name, profile_pic FROM suppliers WHERE id = ?", [supplierId]);

                const user = userRows[0] || { full_name: "Valued Customer", profile_pic: null };
                const supplier = supRows[0] || { brand_name: "SJ10 Store", profile_pic: null };

                const userDp = user.profile_pic || "https://www.sj10.pk/default-avatar.png";
                const storeLogo = supplier.profile_pic || "https://www.sj10.pk/default-store.png";
                const storeName = supplier.brand_name || supplier.full_name || "SJ10 Store";
                const userName = user.full_name || "A Customer";

                if (isFollowing) {
                    const supTitle = "👤 New Store Follower";
                    const supBody = `Dear ${storeName}, ${userName} started following your shop.`;
                    const userTitle = "🏪 Store Followed";
                    const userBody = `Dear ${userName}, you started following "${storeName}". You'll receive updates on their latest products!`;

                    sendPushToSupplierApp(supplierId, supTitle, supBody, userDp, "/social/followers", "new_follower");
                    sendPushToCustomerApp(userId, userTitle, userBody, storeLogo, "/profile/followed-shops");
                } else {
                    const supUnfollowTitle = "⚠️ Store Unfollowed";
                    const supUnfollowBody = `Dear ${storeName}, ${userName} unfollowed your shop.`;
                    const userUnfollowTitle = "👋 Store Unfollowed";
                    const userUnfollowBody = `Dear ${userName}, you unfollowed "${storeName}".`;

                    sendPushToSupplierApp(supplierId, supUnfollowTitle, supUnfollowBody, userDp, "/social/followers", "unfollow");
                    sendPushToCustomerApp(userId, userUnfollowTitle, userUnfollowBody, storeLogo, "/profile/followed-shops");
                }
            } catch (asyncErr) {
                console.error("🔴 Follow Notification Error:", asyncErr.message);
            }
        });

        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
        res.status(200).json({ 
            success: true, 
            isFollowing,
            message: isFollowing ? "Store followed." : "Store unfollowed." 
        });

    } catch (error) {
        if (socialConnection) await socialConnection.rollback();
        console.error("🔴 Follow Error:", error.message);
        res.status(500).json({ message: "Action failed" });
    } finally {
        socialConnection.release();
    }
};

// 5. CHECK FOLLOW STATUS
exports.checkFollowStatus = async (req, res) => {
    try {
        const [existing] = await db.db_social.query(
            "SELECT id FROM supplier_followers WHERE user_id = ? AND supplier_id = ?", 
            [req.user.id, req.params.supplierId]
        );
        res.setHeader('Cache-Control', 'private, no-cache, no-store, must-revalidate');
        res.status(200).json({ isFollowing: existing.length > 0 });
    } catch (error) {
        res.status(200).json({ isFollowing: false });
    }
};
```

### 📁 `controllers/supplierController.js`
```javascript
const db = require('../config/database');
const redis = require('../config/redis');

// api/controllers/supplierController.js

exports.getSupplierById = async (req, res) => {
    try {
        const { supplierId } = req.params;
        const cacheKey = `supplier_profile_v2_${supplierId}`;

        if (!db.suppliers) {
            return res.status(500).json({ message: "Database not configured." });
        }

        // 1. ⚡ Check Redis Cache First
        const cachedSupplier = await redis.get(cacheKey);
        if (cachedSupplier) {
            console.log(`⚡ [REDIS] Serving Supplier Profile: ${supplierId}`);
            return res.json(JSON.parse(cachedSupplier));
        }

        console.log(`🟡 [TiDB MySQL] Cache Miss! Fetching Supplier: ${supplierId}`);

        // 2. Fetch from TiDB MySQL
        const sqlQuery = `
            SELECT 
                id, brand_name, full_name, profile_pic, followers_count, 
                average_rating, total_reviews, verified_status, total_products, city
            FROM suppliers 
            WHERE id = ?
            LIMIT 1
        `;
        
        const [rows] = await db.suppliers.query(sqlQuery, [supplierId]);

        if (rows.length === 0) {
            return res.status(404).json({ message: "Supplier not found." });
        }

        const supplier = rows[0];
        const responseData = {
            ...supplier,
            name: supplier.brand_name || supplier.full_name || 'SJ10 Seller'
        };

        // 3. 💾 Save to Redis for 30 Minutes (1800 seconds)
        // Supplier profiles don't change very often, so 30 mins is safe.
        await redis.setEx(cacheKey, 1800, JSON.stringify(responseData));
        
        // Browser/CDN Caching
        res.set('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=600');
        res.json(responseData);

    } catch (error) {
        console.error("🔴 [Supplier Controller] Error:", error.message);
        res.status(500).json({ message: "Server Error" });
    }
};

exports.getAllSupplierIds = async (req, res) => {
    const cacheKey = "all_verified_supplier_ids";
    try {
        // Check Cache for sitemap data
        const cachedIds = await redis.get(cacheKey);
        if (cachedIds) return res.json(JSON.parse(cachedIds));

        // Fetch all verified/active suppliers quickly from TiDB
        const [rows] = await db.suppliers.query(
            "SELECT id FROM suppliers WHERE verified_status = 'verified' OR verified_status = '1'"
        );
        
        const ids = rows.map(r => r.id);

        // Cache for 1 Hour (Sitemap data doesn't need to be real-time)
        await redis.setEx(cacheKey, 3600, JSON.stringify(ids));

        res.json(ids);
    } catch (error) {
        console.error("🔴 Supplier IDs Error:", error.message);
        res.status(500).json([]);
    }
};

/* ======================================================
   🔥 SHOP DISCOVERY: Search Suppliers by Name or Code
   Priority: SJ10 Official > Exact Match > Suggestions
   ====================================================== */
exports.searchSuppliers = async (req, res) => {
    try {
        const { q } = req.query; // Search Term
        if (!q || q.length < 2) return res.json({ shop: null, suggestions: [] });

        console.log(`🔍 [SHOP SEARCH] Searching for: "${q}"`);

        const searchTerm = `%${q.trim().toLowerCase()}%`;
        const exactTerm = q.trim();

        // 1. Logic:
        // - brand_name = 'SJ10 Official' ko priority 1 di hai (Hamesha Top)
        // - Exact Match (Name ya Code) ko priority 2 di hai
        // - Like Match ko priority 3 di hai
        const sqlQuery = `
            SELECT 
                id, brand_name, profile_pic, supplier_code, verified_status, city, average_rating
            FROM suppliers 
            WHERE 
                (LOWER(brand_name) LIKE ? OR LOWER(supplier_code) LIKE ?)
                AND status = 'active'
            ORDER BY 
                (CASE 
                    WHEN brand_name = 'SJ10 Official' THEN 1 
                    WHEN brand_name = ? OR supplier_code = ? THEN 2
                    WHEN verified_status = 'verified' THEN 3
                    ELSE 4 
                END) ASC,
                followers_count DESC
            LIMIT 10
        `;

        const [rows] = await db.suppliers.query(sqlQuery, [searchTerm, searchTerm, exactTerm, exactTerm]);

        if (rows.length === 0) {
            return res.json({ shop: null, suggestions: [] });
        }

        // 2. Exact Match ki check (For Direct Redirect)
        // Agar pehla result user ki query se exact match karta hai tou usay 'shop' mein bhejo
        const firstResult = rows[0];
        const isExactMatch = 
            firstResult.brand_name.toLowerCase() === exactTerm.toLowerCase() || 
            firstResult.supplier_code.toLowerCase() === exactTerm.toLowerCase();

        res.json({
            shop: isExactMatch ? firstResult : null, // Frontend isay direct open kar sakta hai
            suggestions: rows.map(s => ({
                id: s.id,
                name: s.brand_name,
                code: s.supplier_code,
                image: s.profile_pic,
                verified: s.verified_status === 'verified',
                city: s.city,
                rating: s.average_rating
            }))
        });

    } catch (error) {
        console.error("🔴 Shop Search Error:", error.message);
        res.status(500).json({ shop: null, suggestions: [] });
    }
};
```

### 📁 `controllers/uploadController.js`
```javascript
// controllers/uploadController.js (Product Backend - High Efficiency R2 WebP Engine)
const sharp = require('sharp');
const { PutObjectCommand } = require('@aws-sdk/client-s3');
const r2ReviewClient = require('../config/r2ReviewClient');
const crypto = require('crypto');

exports.uploadReviewImages = async (req, res) => {
    try {
        const { productId, orderId } = req.body;
        const files = req.files;

        // 1. Basic Validation
        if (!files || files.length === 0) {
            return res.status(400).json({ message: "No images provided." });
        }
        if (files.length > 3) {
            return res.status(400).json({ message: "Maximum 3 images allowed." });
        }

        if (!productId) {
            return res.status(400).json({ message: "Product ID is required." });
        }

        const safeOrderId = (orderId && orderId !== 'undefined' && orderId !== 'null') ? String(orderId).trim() : 'general';
        const cleanProductId = String(productId).trim();

        console.log(`📸 [R2 UPLOAD] Processing ${files.length} review image(s) for Product: ${cleanProductId} | Order: ${safeOrderId}`);

        const now = new Date();
        const dateStr = now.toISOString().split('T')[0]; // e.g. 2026-10-16
        const bucketName = process.env.R2_REVIEW_BUCKET_NAME || 'sj10-reviews-media';
        const publicBaseUrl = (process.env.R2_REVIEW_PUBLIC_URL || '').replace(/\/$/, '');

        // 2. Compress & Upload in Parallel
        const uploadPromises = files.map(async (file, index) => {
            const uniqueId = crypto.randomBytes(4).toString('hex');
            const imageNumber = index + 1;

            // 🟢 ⚡ SHARP ULTRA ENGINE: Max Compression, Zero Quality Loss
            const optimizedBuffer = await sharp(file.buffer)
                .rotate() // Mobile camera EXIF auto-orientation fix
                .resize({ 
                    width: 1080, 
                    height: 1080, 
                    fit: 'inside', // Aspect ratio 100% safe
                    withoutEnlargement: true 
                })
                .webp({ 
                    quality: 78,          // Perfect visual balance
                    effort: 6,           // 0-6 CPU Effort: Maximum possible byte reduction
                    smartSubsample: true 
                })
                .toBuffer();

            const fileName = `review-uploads/${dateStr}/order-${safeOrderId}/${cleanProductId}-img-${imageNumber}-${uniqueId}.webp`;

            // Cloudflare R2 Upload
            await r2ReviewClient.send(new PutObjectCommand({
                Bucket: bucketName,
                Key: fileName,
                Body: optimizedBuffer,
                ContentType: 'image/webp',
                CacheControl: 'public, max-age=31536000, immutable' 
            }));

            return `${publicBaseUrl}/${fileName}`;
        });

        const urls = await Promise.all(uploadPromises);
        console.log(`✅ [R2 UPLOAD SUCCESS] Uploaded ${urls.length} WebP images to R2.`);

        return res.status(200).json({ 
            success: true,
            message: "Images successfully optimized and uploaded.", 
            urls: urls 
        });

    } catch (error) {
        console.error("🔴 [Upload Controller Error]:", error);
        return res.status(500).json({ success: false, message: "Failed to upload and compress review images." });
    }
};
```

### 📁 `db_schema.json`
```json
{
  "products": [
    {
      "column": "id",
      "dataType": "character varying",
      "nullable": false,
      "default": null
    },
    {
      "column": "supplier_id",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "category_id",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "title",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "description",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "price",
      "dataType": "numeric",
      "nullable": true,
      "default": null
    },
    {
      "column": "discounted_price",
      "dataType": "numeric",
      "nullable": true,
      "default": null
    },
    {
      "column": "quantity",
      "dataType": "integer",
      "nullable": true,
      "default": "0"
    },
    {
      "column": "status",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "brand",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "sizes",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "colors",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "size_data",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "material_type",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "age_group",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "imported_region",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "warranty_type",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "warranty_details",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "image_url",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "image_urls",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "video_url",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "fabric",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "season",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "attributes",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "package_information",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "shipping_details",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "views",
      "dataType": "integer",
      "nullable": true,
      "default": "0"
    },
    {
      "column": "sku",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "slug",
      "dataType": "text",
      "nullable": true,
      "default": null
    },
    {
      "column": "is_deleted",
      "dataType": "integer",
      "nullable": true,
      "default": "0"
    },
    {
      "column": "created_at",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "price_checked",
      "dataType": "integer",
      "nullable": true,
      "default": "0"
    },
    {
      "column": "cj_pid",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "last_synced_at",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "markaz_code",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "shard_key",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "markaz_url",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    }
  ],
  "variants": [
    {
      "column": "id",
      "dataType": "character varying",
      "nullable": false,
      "default": null
    },
    {
      "column": "product_id",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "custom_color",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "custom_size",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "price",
      "dataType": "numeric",
      "nullable": true,
      "default": null
    },
    {
      "column": "stock",
      "dataType": "integer",
      "nullable": true,
      "default": "0"
    },
    {
      "column": "sku",
      "dataType": "character varying",
      "nullable": true,
      "default": null
    },
    {
      "column": "is_custom",
      "dataType": "integer",
      "nullable": true,
      "default": "1"
    },
    {
      "column": "created_at",
      "dataType": "timestamp without time zone",
      "nullable": true,
      "default": "CURRENT_TIMESTAMP"
    },
    {
      "column": "image_url",
      "dataType": "text",
      "nullable": true,
      "default": null
    }
  ]
}
```

### 📁 `debug.js`
```javascript
require('dotenv').config();

const testKey = "TURSO_WOMEN_URL";
const url = process.env[testKey];

console.log("---------------------------------------------------");
console.log(`Testing Key: ${testKey}`);
console.log(`Value Read:  ${url}`);
console.log("---------------------------------------------------");

if (!url) {
    console.error("❌ ERROR: The variable is empty! Check your .env file.");
} else if (url.startsWith("libsql://")) {
    console.warn("⚠️ WARNING: You are using 'libsql://'. This causes 400 Errors on some networks.");
} else if (url.startsWith("https://")) {
    console.log("✅ SUCCESS: You are using 'https://'. This is correct for your network.");
} else {
    console.error("❌ ERROR: URL format is unrecognized.");
}
```

### 📁 `deploy-products.cjs`
```javascript
// deploy-products.cjs
// 1-Click Auto Deploy for SJ10 Product Backend (Local Git Push + SSH p1 & p2 ./update.sh)
// Run:
//   node deploy-products.cjs                 (Auto push if changes + deploy p1 & p2)
//   node deploy-products.cjs "my message"    (Custom git commit message + deploy p1 & p2)
//   node deploy-products.cjs --no-push       (Skip git push, only run ./update.sh on p1 & p2)
//   node deploy-products.cjs --only=p1       (Deploy only p1)
//   node deploy-products.cjs --only=p2       (Deploy only p2)

const { spawnSync, execSync } = require('child_process');
const path = require('path');

// ---- SETTINGS (Yahan agar server naam ya path change ho to edit kar dein) ----
const LOCAL_DIR = __dirname;
const REMOTE_PATH = '~/sj10-products-backend';
const SERVERS = ['p1', 'p2'];
// -----------------------------------------------------------------------------

const args = process.argv.slice(2);
const skipPush = args.includes('--no-push');
const onlyArg = args.find((a) => a.startsWith('--only='));
const onlyServer = onlyArg ? onlyArg.split('=')[1].trim() : null;
const commitMsgArg = args.find((a) => !a.startsWith('--'));
const commitMsg = commitMsgArg || 'deploy: update product backend';

const targetServers = onlyServer ? [onlyServer] : SERVERS;

const line = () => console.log('====================================================');
const nowSec = () => Date.now();

function runStep(cmd, cmdArgs, cwd = LOCAL_DIR) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd,
    stdio: 'inherit',
    shell: false
  });
  return {
    ok: res.status === 0 && !res.error,
    code: res.status,
    error: res.error ? res.error.message : null
  };
}

function hasUncommittedChanges() {
  try {
    const out = execSync('git status --porcelain', { cwd: LOCAL_DIR, encoding: 'utf8' }).trim();
    return out.length > 0;
  } catch (e) {
    return false;
  }
}

line();
console.log('🚀 SJ10 PRODUCT BACKEND — 1-CLICK AUTO DEPLOY');
console.log('Local Folder :', LOCAL_DIR);
console.log('Servers      :', targetServers.join(', '));
console.log('Remote Path  :', REMOTE_PATH);
line();

// 1. LOCAL GIT COMMIT & PUSH (Optional)
if (!skipPush) {
  console.log('\n[STEP 1] Checking local git changes...');
  if (hasUncommittedChanges()) {
    console.log('📦 Changes mil gaye — committing & pushing to GitHub...');
    const addRes = runStep('git', ['add', '-A']);
    if (!addRes.ok) {
      console.error('❌ [ERROR] git add failed! Deploy roka ja raha hai.');
      process.exit(1);
    }
    const comRes = runStep('git', ['commit', '-m', commitMsg]);
    if (!comRes.ok) {
      console.error('❌ [ERROR] git commit failed! Deploy roka ja raha hai.');
      process.exit(1);
    }
    const pushRes = runStep('git', ['push']);
    if (!pushRes.ok) {
      console.error('❌ [ERROR] git push failed! Internet/GitHub check karein.');
      process.exit(1);
    }
    console.log('✅ Local changes GitHub par push ho gaye!');
  } else {
    console.log('ℹ️ Koi naya uncommitted change nahi — seedha servers update kar rahe hain...');
  }
} else {
  console.log('\n[STEP 1] --no-push flag detected (Git push skipped).');
}

// 2. REMOTE SSH DEPLOY (p1, p2 sequentially with live logs & per-server error isolation)
const results = [];

for (const server of targetServers) {
  console.log('\n');
  line();
  console.log(`🔄 [DEPLOYING] Server: ${server}  -->  ${REMOTE_PATH}/update.sh`);
  line();

  const started = nowSec();
  const remoteCmd = `set -e; cd ${REMOTE_PATH} && chmod +x ./update.sh 2>/dev/null || true; ./update.sh`;

  const res = runStep('ssh', [
    '-o', 'ConnectTimeout=12',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    server,
    remoteCmd
  ]);

  const elapsedSec = ((nowSec() - started) / 1000).toFixed(1);

  if (res.ok) {
    console.log(`\n✅ [${server}] UPDATE SUCCESSFUL (${elapsedSec}s)`);
    results.push({ server, ok: true, elapsedSec, reason: 'OK' });
  } else {
    const reason = res.error || `Exit Code ${res.code}`;
    console.error(`\n❌ [${server}] DEPLOY FAILED (${elapsedSec}s) — Reason: ${reason}`);
    results.push({ server, ok: false, elapsedSec, reason });
  }
}

// 3. FINAL SUMMARY
console.log('\n');
line();
console.log('📊 FINAL DEPLOY SUMMARY');
line();
let failedCount = 0;
for (const r of results) {
  if (r.ok) {
    console.log(`  ✅ ${r.server.padEnd(6)} : SUCCESS  (${r.elapsedSec}s)`);
  } else {
    failedCount++;
    console.log(`  ❌ ${r.server.padEnd(6)} : FAILED   (${r.elapsedSec}s)  -->  ${r.reason}`);
  }
}
line();

if (failedCount > 0) {
  console.error(`\n⚠️ ${failedCount} server(s) mein issue aaya — upar ka log dekh lein!\n`);
  process.exit(1);
}

console.log('\n🎉 ALL SERVERS UPDATED SUCCESSFULLY!\n');
process.exit(0);
```

### 📁 `deploy.bat`
```
@echo off
echo ====================================
echo   [1/2] Updating p1...
echo ====================================
ssh -o ConnectTimeout=12 p1 "cd ~/sj10-products-backend && ./update.sh"
if errorlevel 1 (
    echo [ERROR] p1 UPDATE FAILED!
) else (
    echo [OK] p1 UPDATED!
)

echo.
echo ====================================
echo   [2/2] Updating p2...
echo ====================================
ssh -o ConnectTimeout=12 p2 "cd ~/sj10-products-backend && ./update.sh"
if errorlevel 1 (
    echo [ERROR] p2 UPDATE FAILED!
) else (
    echo [OK] p2 UPDATED!
)
echo.
echo DONE!
```

### 📁 `links.txt`
```

https://www.markaz.app/shop/home-page/Cosmetics
https://www.markaz.app/shop/home-page/Cosmetics/Skin%20Care
https://www.markaz.app/shop/home-page/Cosmetics/Hair%20Dryers
https://www.markaz.app/shop/home-page/Cosmetics/Shavers%20%26%20Trimmers
https://www.markaz.app/shop/home-page/Cosmetics/Hair%20Care
https://www.markaz.app/shop/home-page/Cosmetics/Curlers%20%26%20Straighteners
https://www.markaz.app/shop/home-page/Cosmetics/K-Beauty
https://www.markaz.app/shop/home-page/Cosmetics/Face
https://www.markaz.app/shop/home-page/Cosmetics/Serum%20%26%20Oil
https://www.markaz.app/shop/home-page/Cosmetics/Lip
https://www.markaz.app/shop/home-page/Cosmetics/Hair%20Removal
https://www.markaz.app/shop/home-page/Cosmetics/Grooming%20Accessories
https://www.markaz.app/shop/home-page/Cosmetics/Makeup%20Accessories
https://www.markaz.app/shop/home-page/Cosmetics/Eye
https://www.markaz.app/shop/home-page/Cosmetics/Bundles
https://www.markaz.app/shop/home-page/Cosmetics/Personal%20Care
https://www.markaz.app/shop/home-page/Cosmetics/Nails
https://www.markaz.app/shop/home-page/Cosmetics/Mehndi
https://www.markaz.app/shop/home-page/Women's%20Unstitched
https://www.markaz.app/shop/home-page/Women's%20Unstitched/Shirt%20
https://www.markaz.app/shop/home-page/Women's%20Unstitched/2%20Piece%20Suits
https://www.markaz.app/shop/home-page/Women's%20Unstitched/3%20Piece%20Suits
https://www.markaz.app/shop/home-page/Women's%20Stitched
https://www.markaz.app/shop/home-page/Women's%20Stitched/Shirt%20
https://www.markaz.app/shop/home-page/Women's%20Stitched/2%20Piece%20Suits
https://www.markaz.app/shop/home-page/Women's%20Stitched/West
https://www.markaz.app/shop/home-page/Women's%20Stitched/Women's%20Hoodies
https://www.markaz.app/shop/home-page/Women's%20Stitched/Women's%20Coat
https://www.markaz.app/shop/home-page/Women's%20Stitched/Women's%20Sweater
https://www.markaz.app/shop/home-page/Women's%20Stitched/3%20Piece%20Suits
https://www.markaz.app/shop/home-page/Women's%20Stitched/Maxi
https://www.markaz.app/shop/home-page/Women's%20Stitched/Dupatta
https://www.markaz.app/shop/home-page/Women's%20Stitched/Women's%20Kurta
https://www.markaz.app/shop/home-page/Women's%20Stitched/Lehenga
https://www.markaz.app/shop/home-page/Women's%20Stitched/Swimwear
https://www.markaz.app/shop/home-page/Women's%20Stitched/Trouser
https://www.markaz.app/shop/home-page/Women's%20Stitched/Sleep%20Wear
https://www.markaz.app/shop/home-page/Women's%20Stitched/Women's%20Track%20Suit
https://www.markaz.app/shop/home-page/Women's%20Stitched/Sweaters%20%26%20Sweatshirts
https://www.markaz.app/shop/home-page/Men's%20Unstitched
https://www.markaz.app/shop/home-page/Men's%20Unstitched/Cotton
https://www.markaz.app/shop/home-page/Men's%20Unstitched/Khaddar
https://www.markaz.app/shop/home-page/Men's%20Unstitched/Boski
https://www.markaz.app/shop/home-page/Men's%20Unstitched/Wool
https://www.markaz.app/shop/home-page/Men's%20Unstitched/Wash%20n%20Wear
https://www.markaz.app/shop/home-page/Men's%20Unstitched/Karandi
https://www.markaz.app/shop/home-page/Kids%20Clothing
https://www.markaz.app/shop/home-page/Kids%20Clothing/Full%20Dress
https://www.markaz.app/shop/home-page/Kids%20Clothing/Kids%20Formal%20Wear
https://www.markaz.app/shop/home-page/Kids%20Clothing/Girl's%20Kurta
https://www.markaz.app/shop/home-page/Kids%20Clothing/Kids%20Bathrobes
https://www.markaz.app/shop/home-page/Kids%20Clothing/Kids%20Hoodies
https://www.markaz.app/shop/home-page/Kids%20Clothing/Kid's%20Trouser
https://www.markaz.app/shop/home-page/Kids%20Clothing/Kids%20Track%20Suits
https://www.markaz.app/shop/home-page/Kids%20Clothing/Kid's%20Jacket
https://www.markaz.app/shop/home-page/Kids%20Clothing/Kids%20Sleep%20Wear
https://www.markaz.app/shop/home-page/Kids%20Clothing/Costumes
https://www.markaz.app/shop/home-page/Kids%20Clothing/West
https://www.markaz.app/shop/home-page/Kids%20Clothing/Bottoms
https://www.markaz.app/shop/home-page/Women's%20Handbags
https://www.markaz.app/shop/home-page/Women's%20Handbags/Clutches
https://www.markaz.app/shop/home-page/Women's%20Handbags/Shoulder%20Bags
https://www.markaz.app/shop/home-page/Women's%20Handbags/Hand%20Bags
https://www.markaz.app/shop/home-page/Women's%20Handbags/Purse
https://www.markaz.app/shop/home-page/Men's%20Stitched
https://www.markaz.app/shop/home-page/Men's%20Stitched/T-Shirts
https://www.markaz.app/shop/home-page/Men's%20Stitched/Hoodies
https://www.markaz.app/shop/home-page/Men's%20Stitched/Track%20Suit
https://www.markaz.app/shop/home-page/Men's%20Stitched/Men's%20Jacket
https://www.markaz.app/shop/home-page/Men's%20Stitched/Pants%20%26%20Trousers
https://www.markaz.app/shop/home-page/Men's%20Stitched/Men's%20Shirt
https://www.markaz.app/shop/home-page/Men's%20Stitched/Waist%20Coat
https://www.markaz.app/shop/home-page/Men's%20Stitched/Men's%20Sweater
https://www.markaz.app/shop/home-page/Men's%20Stitched/Men's%20Sleep%20Wear
https://www.markaz.app/shop/home-page/Kids%20Accessories
https://www.markaz.app/shop/home-page/Kids%20Accessories/Kids%20Shoes
https://www.markaz.app/shop/home-page/Kids%20Accessories/Bags
https://www.markaz.app/shop/home-page/Kids%20Accessories/Styling%20Accessories
https://www.markaz.app/shop/home-page/Kids%20Accessories/Educational%20Toys
https://www.markaz.app/shop/home-page/Kids%20Accessories/Classic%20Toys
https://www.markaz.app/shop/home-page/Kids%20Accessories/Sports%20%26%20Outdoor%20Toys
https://www.markaz.app/shop/home-page/Jewellery
https://www.markaz.app/shop/home-page/Jewellery/Necklace
https://www.markaz.app/shop/home-page/Jewellery/Artificial%20Sets
https://www.markaz.app/shop/home-page/Jewellery/Earrings
https://www.markaz.app/shop/home-page/Jewellery/Rings%20
https://www.markaz.app/shop/home-page/Jewellery/Bangles%20%26%20Bracelets
https://www.markaz.app/shop/home-page/Jewellery/Tikka
https://www.markaz.app/shop/home-page/Jewellery/Jewellery%20Accessories
https://www.markaz.app/shop/home-page/Jewellery/Anklets
https://www.markaz.app/shop/home-page/Jewellery/Jewellery%20Organizers
https://www.markaz.app/shop/home-page/Kitchenware
https://www.markaz.app/shop/home-page/Kitchenware/Kitchen%20Accessories
https://www.markaz.app/shop/home-page/Kitchenware/Kitchen%20Organizers
https://www.markaz.app/shop/home-page/Kitchenware/Kitchen%20Appliances
https://www.markaz.app/shop/home-page/Kitchenware/Utensils
https://www.markaz.app/shop/home-page/Kitchenware/Cookware
https://www.markaz.app/shop/home-page/Kitchenware/Bakeware
https://www.markaz.app/shop/home-page/Kitchenware/Cleaning%20Accessories
https://www.markaz.app/shop/home-page/Kitchenware/Bottles
https://www.markaz.app/shop/home-page/Kitchenware/Cutlery
https://www.markaz.app/shop/home-page/Kitchenware/Trays%20%26%20Dishes
https://www.markaz.app/shop/home-page/Kitchenware/Glasses%20%26%20Cups
https://www.markaz.app/shop/home-page/Kitchenware/Plates%20%26%20Bowls
https://www.markaz.app/shop/home-page/Fashion%20Accessories
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Men%E2%80%99s%20Watches
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Women's%20Watches
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Men%E2%80%99s%20Wallets
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Socks%20%26%20Hosiery
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Hats%20%26%20Caps
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Women%E2%80%99s%20Wallets
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Gloves%20%26%20Mufflers
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Women's%20Belt
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Men's%20Belt
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Men's%20Cufflinks
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Scarves%20%26%20Stoles
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Laces
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Sunglasses
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Unisex%20Wallets
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Couple%20Watches
https://www.markaz.app/shop/home-page/Fashion%20Accessories/Hair%20Accessories
https://www.markaz.app/shop/home-page/Home%20Essentials
https://www.markaz.app/shop/home-page/Home%20Essentials/Home%20Accessories
https://www.markaz.app/shop/home-page/Home%20Essentials/Home%20Organizers
https://www.markaz.app/shop/home-page/Home%20Essentials/Home%20Appliances
https://www.markaz.app/shop/home-page/Home%20Essentials/Bathroom%20Essentials
https://www.markaz.app/shop/home-page/Home%20Essentials/Health%20Accessories
https://www.markaz.app/shop/home-page/Home%20Essentials/Travel%20Accessories
https://www.markaz.app/shop/home-page/Home%20Essentials/Hardware%20%26%20Tools
https://www.markaz.app/shop/home-page/Home%20Essentials/Gardening%20Tools
https://www.markaz.app/shop/home-page/Bedding
https://www.markaz.app/shop/home-page/Bedding/Single%20Bedsheets
https://www.markaz.app/shop/home-page/Bedding/Double%20Bed%20Sheets
https://www.markaz.app/shop/home-page/Bedding/Comforter%20Sets
https://www.markaz.app/shop/home-page/Bedding/Razai%20Sets
https://www.markaz.app/shop/home-page/Bedding/Bridal%20Sets
https://www.markaz.app/shop/home-page/Bedding/Blankets
https://www.markaz.app/shop/home-page/Bedding/Mattress%20%26%20Covers
https://www.markaz.app/shop/home-page/Bedding/Bed%20Pillows
https://www.markaz.app/shop/home-page/Bedding/Pillow%20Covers
https://www.markaz.app/shop/home-page/Bedding/Bedspread
https://www.markaz.app/shop/home-page/Bedding/Fitted%20Sheets
https://www.markaz.app/shop/home-page/Shoes
https://www.markaz.app/shop/home-page/Shoes/Women%E2%80%99s%20Khussa
https://www.markaz.app/shop/home-page/Shoes/Women's%20Flats
https://www.markaz.app/shop/home-page/Shoes/Women'%20Sandals
https://www.markaz.app/shop/home-page/Shoes/Women's%20Pumps
https://www.markaz.app/shop/home-page/Shoes/Women's%20Heels
https://www.markaz.app/shop/home-page/Shoes/Men's%20Shoes
https://www.markaz.app/shop/home-page/Shoes/Men's%20Slippers
https://www.markaz.app/shop/home-page/Shoes/Men's%20Sandals
https://www.markaz.app/shop/home-page/Shoes/Men's%20Joggers
https://www.markaz.app/shop/home-page/Shoes/Women's%20Joggers
https://www.markaz.app/shop/home-page/Shoes/Shoes%20Accessories
https://www.markaz.app/shop/home-page/Shoes/Men's%20Chappals
https://www.markaz.app/shop/home-page/Shoes/Men's%20Boots
https://www.markaz.app/shop/home-page/Festive%20Collection
https://www.markaz.app/shop/home-page/Festive%20Collection/Nikkah%20Dupatta
https://www.markaz.app/shop/home-page/Festive%20Collection/Fancy%20Stitched
https://www.markaz.app/shop/home-page/Festive%20Collection/2%20Piece%20Unstitched
https://www.markaz.app/shop/home-page/Festive%20Collection/3%20Piece%20Unstitched
https://www.markaz.app/shop/home-page/Festive%20Collection/2%20Piece%20Stitched
https://www.markaz.app/shop/home-page/Festive%20Collection/3%20Piece%20Stitched
https://www.markaz.app/shop/home-page/Festive%20Collection/Saree
https://www.markaz.app/shop/home-page/Home%20Decor
https://www.markaz.app/shop/home-page/Home%20Decor/Wall%20Clocks
https://www.markaz.app/shop/home-page/Home%20Decor/Decoration
https://www.markaz.app/shop/home-page/Home%20Decor/Wall%20Decor
https://www.markaz.app/shop/home-page/Home%20Decor/Rugs%20%26%20Carpets
https://www.markaz.app/shop/home-page/Home%20Decor/Decor%20Lights
https://www.markaz.app/shop/home-page/Home%20Decor/Artificial%20Plants%20%26%20Flowers
https://www.markaz.app/shop/home-page/Islamic%20Accessories
https://www.markaz.app/shop/home-page/Islamic%20Accessories/Prayer%20Mats
https://www.markaz.app/shop/home-page/Islamic%20Accessories/Tasbeeh
https://www.markaz.app/shop/home-page/Islamic%20Accessories/Caps
https://www.markaz.app/shop/home-page/Islamic%20Accessories/Abaya
https://www.markaz.app/shop/home-page/Islamic%20Accessories/Scarf
https://www.markaz.app/shop/home-page/Islamic%20Accessories/Umrah%20Accessories
https://www.markaz.app/shop/home-page/Islamic%20Accessories/Romal
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Baby%20Bags
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Feeder%20%26%20Pacifier
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Baby%20Accessories
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Baby%20Toys
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Baby%20Shoes
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Baby%20Health
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Diapers
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Baby%20Clothes
https://www.markaz.app/shop/home-page/Mother%20%26%20Baby/Baby%20Care
https://www.markaz.app/shop/home-page/Brands
https://www.markaz.app/shop/home-page/Brands/Black%20Camel
https://www.markaz.app/shop/home-page/Brands/Farmland%20pk
https://www.markaz.app/shop/home-page/Brands/Zero%20%26%20Beyond
https://www.markaz.app/shop/home-page/Brands/Sei%20Bella
https://www.markaz.app/shop/home-page/Brands/Moon%20Touch
https://www.markaz.app/shop/home-page/Women%20Undergarments
https://www.markaz.app/shop/home-page/Women%20Undergarments/Bras
https://www.markaz.app/shop/home-page/Women%20Undergarments/Bra%20Sets
https://www.markaz.app/shop/home-page/Women%20Undergarments/Panties
https://www.markaz.app/shop/home-page/Women%20Undergarments/Lingerie
https://www.markaz.app/shop/home-page/Women%20Undergarments/Women's%20Thermals
https://www.markaz.app/shop/home-page/Women%20Undergarments/Camisoles
https://www.markaz.app/shop/home-page/Women%20Undergarments/Undergarment%20Accessories
https://www.markaz.app/shop/home-page/Men's%20Undergarments
https://www.markaz.app/shop/home-page/Men's%20Undergarments/Undershirts
https://www.markaz.app/shop/home-page/Men's%20Undergarments/Men's%20Underwear
https://www.markaz.app/shop/home-page/Men's%20Undergarments/Men's%20Thermals
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Autobiography
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Biography
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Fiction%20Books%20
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Kid's%20Books
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Learning%20Books
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Non-Fiction%20Books
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Novels
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Poetry%20Books
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Political%20%26%20History%20Books
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Self-Help%20Learning%20Books
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Stationery
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Office%20Supplies
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/Party%20Supplies
https://www.markaz.app/shop/home-page/Books%20%26%20Stationery/School%20Bags
https://www.markaz.app/shop/home-page/Electronic%20Accessories
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Headphones%20%26%20Headsets
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Smart%20Watches
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Speakers
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Chargers%20%26%20Cables
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Power%20Banks
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Ring%20Lights
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Tripods%20%26%20Stands
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Mobile%20Accessories
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Computer%20Accessories
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Mobile%20Cover
https://www.markaz.app/shop/home-page/Electronic%20Accessories/Handsfree
https://www.markaz.app/shop/home-page/Perfumes
https://www.markaz.app/shop/home-page/Perfumes/Women's%20Perfumes
https://www.markaz.app/shop/home-page/Perfumes/Men's%20Perfumes
https://www.markaz.app/shop/home-page/Perfumes/Perfume%20Oil
https://www.markaz.app/shop/home-page/Perfumes/Unisex%20Perfumes
https://www.markaz.app/shop/home-page/Men's%20Shawls
https://www.markaz.app/shop/home-page/Men's%20Shawls/Wool%20Shawls
https://www.markaz.app/shop/home-page/Men's%20Shawls/Velvet%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Pashmina%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Cashmere%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Cape%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Lawn%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Woolen%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Linen%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Swiss%20Shawls
https://www.markaz.app/shop/home-page/Women's%20Shawls/Velvet%20Shawls
https://www.markaz.app/shop/home-page/Bags
https://www.markaz.app/shop/home-page/Bags/Travel%20Bags
https://www.markaz.app/shop/home-page/Bags/Duffel%20Bags
https://www.markaz.app/shop/home-page/Bags/Crossbody%20Bags
https://www.markaz.app/shop/home-page/Bags/Laptop%20Bags
https://www.markaz.app/shop/home-page/Home%20Linen
https://www.markaz.app/shop/home-page/Home%20Linen/Sofa%20Covers
https://www.markaz.app/shop/home-page/Home%20Linen/Towels
https://www.markaz.app/shop/home-page/Home%20Linen/Covers
https://www.markaz.app/shop/home-page/Home%20Linen/Curtains
https://www.markaz.app/shop/home-page/Home%20Linen/Cushion%20Covers
https://www.markaz.app/shop/home-page/Home%20Linen/Roti%20Covers
https://www.markaz.app/shop/home-page/Home%20Linen/Kitchen%20%26%20Table%20Linen
https://www.markaz.app/shop/home-page/Auto%20%26%20Bike%20Accessories
https://www.markaz.app/shop/home-page/Auto%20%26%20Bike%20Accessories/Car%20Accessories
https://www.markaz.app/shop/home-page/Auto%20%26%20Bike%20Accessories/Bike%20Accessories
https://www.markaz.app/shop/home-page/Auto%20%26%20Bike%20Accessories/Bi-Cycle%20Accessories
https://www.markaz.app/shop/home-page/Fitness
https://www.markaz.app/shop/home-page/Fitness/Gym
https://www.markaz.app/shop/home-page/Fitness/Sports
https://www.markaz.app/shop/home-page/Electronics
https://www.markaz.app/shop/home-page/Electronics/Lights
https://www.markaz.app/shop/home-page/Electronics/Electrical%20Power%20Accessories
https://www.markaz.app/shop/home-page/Electronics/Cameras%20%26%20Accessories
https://www.markaz.app/shop/home-page/Electronics/Massager
https://www.markaz.app/shop/home-page/Electronics/Mobile%20Phones
https://www.markaz.app/shop/home-page/Unisex%20Clothing
https://www.markaz.app/shop/home-page/Unisex%20Clothing/Unisex%20Shirts
https://www.markaz.app/shop/home-page/Unisex%20Clothing/Unisex%20Tracksuit
https://www.markaz.app/shop/home-page/Other
https://www.markaz.app/shop/home-page/Other/Gift%20Items
```

### 📁 `middleware/authenticateUser.js`
```javascript
const jwt = require("jsonwebtoken");

const authenticateUser = (req, res, next) => {
  try {
    const authHeader = req.headers["authorization"];
    const token = authHeader && authHeader.split(" ")[1];

    if (!token) return res.status(401).json({ message: "Access denied." });

    jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
      if (err) return res.status(403).json({ message: "Invalid token." });
      req.user = { id: decoded.id, email: decoded.email };
      next();
    });
  } catch (err) {
    res.status(500).json({ message: "Auth Error" });
  }
};

module.exports = authenticateUser;
```

### 📁 `package.json`
```json
{
  "name": "sj10-products-backend",
  "version": "1.0.0",
  "main": "api/index.js",
  "scripts": {
    "start": "node api/index.js"
  },
  "dependencies": {
    "@aws-sdk/client-s3": "^3.969.0",
    "@libsql/client": "^0.15.15",
    "axios": "^1.16.0",
    "cheerio": "^1.2.0",
    "compression": "^1.7.4",
    "cors": "^2.8.5",
    "dotenv": "^16.6.1",
    "express": "^4.18.2",
    "express-rate-limit": "^8.5.2",
    "helmet": "^8.2.0",
    "jsonwebtoken": "^9.0.0",
   "meilisearch": "^0.40.0",
    "multer": "^2.0.2",
    "mysql2": "^3.6.0",
    "pg": "^8.22.0",
    "puppeteer-core": "^24.42.0",
    "redis": "^6.1.0",
    "sharp": "^0.34.5",
    "uuid": "^14.0.0",
    "ws": "^8.20.0"
  }
}

```

### 📁 `patch_products_stock.cjs`
```javascript
const fs = require('fs');
const path = require('path');

const file = path.join(process.cwd(), 'controllers/productController.js');
if (!fs.existsSync(file)) {
  console.log('[MISS] controllers/productController.js not found!');
  process.exit(1);
}

let s = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

// 1. Bump search cache key to v20
s = s.replace(/search_results_v\d+_/g, 'search_results_v20_');

// 2. Replace heavy Steps 2-8 with Parallel + Lightweight + Exact Priority Ranking
const startMarker = '        // 2. FETCH ALL ACTIVE PROMOTED IDs FROM MYSQL';
const endMarker = '        // 9. FETCH FULL DETAILS ONLY FOR THE PAGINATED CHUNK (40 items)';

const startIdx = s.indexOf(startMarker);
const endIdx = s.indexOf(endMarker);

if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
  console.log('[FAIL] Could not locate Steps 2-8 markers in productController.js');
  process.exit(1);
}

const optimizedBlock = `        // 2 & 3. PARALLEL: Promoted IDs + Active Discounts + Meilisearch (Limit 400 for blazing speed)
        const promotedSet = new Set();
        const discountSet = new Set();
        let matchedIds = [];

        const fetchPromoted = db.inventory
            ? db.inventory.query(
                "SELECT product_id FROM promoted_products WHERE payment_status IN ('paid', 'approved', 'active', 'verification_pending')"
              ).then(([rows]) => (rows || []).forEach(r => {
                const id = String(r.product_id || '').trim().toLowerCase();
                if (id) promotedSet.add(id);
              })).catch(() => {})
            : Promise.resolve();

        const fetchDiscountedIds = db.inventory
            ? db.inventory.query(
                "SELECT dp.product_id FROM discount_products dp JOIN discounts d ON dp.discount_id = d.id WHERE d.is_active = 1"
              ).then(([rows]) => (rows || []).forEach(r => {
                const id = String(r.product_id || '').trim().toLowerCase();
                if (id) discountSet.add(id);
              })).catch(() => {})
            : Promise.resolve();

        const fetchMeili = (async () => {
            try {
                const index = meiliClient.index('products');
                const searchRes = await index.search(rawCleanQ, {
                    limit: 400,
                    offset: 0,
                    attributesToRetrieve: ['id']
                });
                matchedIds = (searchRes.hits || []).map(hit => String(hit.id).trim().toLowerCase());
                console.log(\`✅ [MEILISEARCH] Found \${matchedIds.length} candidate matches.\`);
            } catch (e) {
                console.warn("Meili Offline, falling back to Postgres");
            }
        })();

        await Promise.all([fetchPromoted, fetchDiscountedIds, fetchMeili]);

        // B. Postgres Fallback (ignore generic 'sj10' prefix when other tokens exist)
        const effectiveTokens = tokens.filter(t => t !== 'sj10');
        const pgTokens = effectiveTokens.length > 0 ? effectiveTokens : tokens;
        if (matchedIds.length === 0 && db.oracle && pgTokens.length > 0) {
            try {
                const pgConditions = pgTokens.map((_, idx) => \`LOWER(REPLACE(title, '-', ' ')) ILIKE $\${idx + 1}\`);
                const pgParams = pgTokens.map(t => \`%\${t}%\`);
                const pgSql = \`
                    SELECT id FROM products
                    WHERE status = 'in_stock' AND (\${pgConditions.map((cond, idx) => \`(\${cond} OR LOWER(sku) ILIKE $\${idx + 1})\`).join(' OR ')})
                    LIMIT 400
                \`;
                const pgRes = await db.oracle.query(pgSql, pgParams);
                matchedIds = (pgRes.rows || []).map(r => String(r.id).trim().toLowerCase());
                console.log(\`🟢 [POSTGRES FALLBACK] Found \${matchedIds.length} matches.\`);
            } catch (pgErr) {
                console.error("Postgres Tokenizer Error:", pgErr.message);
            }
        }

        if (matchedIds.length === 0) {
            return res.json({ products: [], totalCount: 0, facets: null });
        }

        // 4. LIGHTWEIGHT ORACLE FETCH (ONLY ranking columns -> ~92% less DB transfer!)
        const cappedIds = [...new Set(matchedIds)].slice(0, 400);
        const rankPlaceholders = cappedIds.map((_, i) => \`$\${i + 1}\`).join(',');
        const lightRes = await db.oracle.query(
            \`SELECT id, title, price, discounted_price, views, supplier_id FROM products WHERE id IN (\${rankPlaceholders}) AND status = 'in_stock'\`,
            cappedIds
        ).catch(() => ({ rows: [] }));
        const lightweightProducts = lightRes.rows || [];

        if (lightweightProducts.length === 0) {
            return res.json({ products: [], totalCount: 0, facets: null });
        }

        const pIdsNormalized = lightweightProducts.map(p => String(p.id).trim().toLowerCase());
        const supplierIdsList = [...new Set(lightweightProducts.map(p => String(p.supplier_id || '').trim().toLowerCase()))].filter(Boolean);

        // 5. PARALLEL METRICS BATCH (Reviews + Favorites + Supplier Followers)
        const reviewMap = new Map();
        const favMap = new Map();
        const supplierFollowersMap = new Map();

        await Promise.all([
            db.reviews ? db.reviews.query("SELECT LOWER(TRIM(product_id)) as pid, avg_rating, review_count FROM product_ratings WHERE LOWER(TRIM(product_id)) IN (?)", [pIdsNormalized])
                .then(([ratings]) => (ratings || []).forEach(r => reviewMap.set(String(r.pid), r)))
                .catch(() => {}) : Promise.resolve(),

            (db.db_social || db.social) ? (db.db_social || db.social).query("SELECT LOWER(TRIM(product_id)) as pid, COUNT(*) as c FROM product_favorites WHERE LOWER(TRIM(product_id)) IN (?) GROUP BY product_id", [pIdsNormalized])
                .then(([fCounts]) => (fCounts || []).forEach(f => favMap.set(String(f.pid), parseInt(f.c || 0))))
                .catch(() => {}) : Promise.resolve(),

            db.suppliers && supplierIdsList.length > 0 ? db.suppliers.query("SELECT LOWER(TRIM(id)) as sid, followers_count FROM suppliers WHERE LOWER(TRIM(id)) IN (?)", [supplierIdsList])
                .then(([sups]) => (sups || []).forEach(sup => supplierFollowersMap.set(String(sup.sid), parseInt(sup.followers_count || 0))))
                .catch(() => {}) : Promise.resolve()
        ]);

        // 6. ATTACH RANKING METRICS
        const totalTokens = pgTokens.length;
        const candidates = lightweightProducts.map(p => {
            const pid = String(p.id).trim().toLowerCase();
            const sid = String(p.supplier_id || '').trim().toLowerCase();
            const rData = reviewMap.get(pid);
            const priceVal = parseFloat(p.price || 0);
            const discVal = parseFloat(p.discounted_price || priceVal);
            const hasPriceCut = priceVal > 0 && discVal > 0 && discVal < priceVal;
            const discountPct = hasPriceCut ? Math.round(((priceVal - discVal) / priceVal) * 100) : 0;
            const matchScore = calculateMatchScore(p.title, pgTokens);

            return {
                id: p.id,
                is_promoted: promotedSet.has(pid),
                match_score: matchScore,
                is_full_match: totalTokens <= 1 || matchScore >= totalTokens,
                review_count: rData ? parseInt(rData.review_count || 0) : 0,
                is_discounted: discountSet.has(pid) || hasPriceCut,
                discount_pct: discountPct,
                favorites: favMap.get(pid) || 0,
                followers_count: supplierFollowersMap.get(sid) || 0,
                views: parseInt(p.views || 0)
            };
        });

        // 7. STRICT PRIORITY ORDER:
        //    (Multi-word full match guard) -> Promoted -> Most Reviewed -> Discounted (% OFF) -> Popular (Favorites -> Followers -> Views)
        candidates.sort((a, b) => {
            if (b.is_full_match !== a.is_full_match) return (b.is_full_match ? 1 : 0) - (a.is_full_match ? 1 : 0);
            if (b.is_promoted !== a.is_promoted) return (b.is_promoted ? 1 : 0) - (a.is_promoted ? 1 : 0);
            if (b.review_count !== a.review_count) return b.review_count - a.review_count;
            if (b.is_discounted !== a.is_discounted) return (b.is_discounted ? 1 : 0) - (a.is_discounted ? 1 : 0);
            if (b.discount_pct !== a.discount_pct) return b.discount_pct - a.discount_pct;
            if (b.favorites !== a.favorites) return b.favorites - a.favorites;
            if (b.followers_count !== a.followers_count) return b.followers_count - a.followers_count;
            return b.views - a.views;
        });

        const finalSortedCandidates = candidates;

        // 8. ID-LEVEL PAGINATION
        const paginatedCandidates = finalSortedCandidates.slice(offset, offset + limit);
        const paginatedIds = paginatedCandidates.map(c => String(c.id).trim().toLowerCase());

        if (paginatedIds.length === 0) {
            return res.json({ products: [], totalCount: finalSortedCandidates.length, facets: null });
        }

`;

s = s.slice(0, startIdx) + optimizedBlock + s.slice(endIdx);
fs.writeFileSync(file, s, 'utf8');
console.log('[OK] Search speed & exact priority ranking (Promoted > Most Reviewed > Discounted > Popular) applied!');
console.log('Commit & deploy sj10-products-backend vercel.');
```

### 📁 `routes/analyticsRoutes.js`
```javascript
const express = require('express');
const router = express.Router();
const analyticsService = require('../services/analyticsService');

router.post('/event', analyticsService.recordAnalyticsEvent);
router.post('/bot-hit', analyticsService.recordAnalyticsEvent);

router.post('/flush', async (req, res) => {
  const apiKey = req.headers['x-internal-api-key'];
  if (!apiKey || apiKey !== process.env.INTERNAL_API_KEY) {
    return res.status(403).json({ message: 'Forbidden' });
  }
  const result = await analyticsService.flushAndCompactAnalytics();
  res.json({ success: true, result });
});

module.exports = router;

```

### 📁 `routes/internalRoutes.js`
```javascript
// api/routes/internalRoutes.js
const express = require('express');
const router = express.Router();
const aiProductController = require('../controllers/aiProductController');

// Middleware to check API Key
const verifyInternalKey = (req, res, next) => {
    const apiKey = req.headers['x-internal-api-key'];
    if (apiKey === process.env.INTERNAL_API_KEY) {
        next();
    } else {
        res.status(403).json({ message: 'Forbidden' });
    }
};

router.use(verifyInternalKey);

// ✅ ROUTE: Receive Order Updates from Supplier Watcher
router.post('/notify/order-update', (req, res) => {
    const { orderId, title, body, type } = req.body;
    
    console.log(`[Internal] Received Update for Order ${orderId}: ${title}`);
    
    // Here you can implement Logic to save notification to User DB if needed
    // For now, we return 200 OK so the Supplier Backend stops crashing.
    
    res.status(200).json({ message: "Update received" });
});

// ✅ ROUTE: Receive New Review Notification (If supplier sends one back)
router.post('/notify/new-review', (req, res) => {
    console.log("[Internal] Review Sync Received");
    res.status(200).json({ message: "Review sync received" });
});

router.post('/ai/search-products', aiProductController.aiSearchProducts);

module.exports = router;
```

### 📁 `routes/productRoutes.js`
```javascript
// user_backend/routes/productRoutes.js
const express = require('express');
const router = express.Router();
const productController = require('../controllers/productController');
const reviewController = require('../controllers/reviewController');
const authenticateUser = require('../middleware/authenticateUser');

// ==========================================================
// 🚨 1. SITEMAP ROUTES (MUST BE AT THE VERY TOP OF FILE!)
// ==========================================================
router.get('/sitemap-search.xml', productController.getSearchSitemapIndex);
router.get('/sitemap-search-:page.xml', productController.getSearchSitemapChunk);
router.get('/sitemap-search-count', productController.getSearchSitemapCount);

// --- HOMEPAGE & STATIC DATA ---
router.get('/search', productController.getSearchResults);
router.get('/search-results', productController.getSearchResults);
router.get('/suggestions-text', productController.getSearchSuggestionsText);
router.get('/suggestions', productController.getSearchSuggestions);
router.get('/google-shopping-master.xml', productController.getGoogleShoppingMasterFeed);
router.get('/sitemap-count', productController.getSitemapCount);
router.get('/shopping-feed', productController.getGoogleShoppingProducts);

// 🟢 HOMEPAGE ROUTES (Dono Support Kardiye Hain)
router.get('/homepage-data', productController.getHomepageData);
router.get('/homepage-master', productController.getHomepageData); // Alias Added!

router.get('/sitemap-urls', productController.getSitemapUrls);
router.get('/category-rows', productController.getCategoryRows);
router.get('/categories-with-subcategories', productController.getCategoriesWithSubcategories);
router.get('/active-timer', productController.getActivePromotionalTimer);
router.get('/homepage-categories', productController.getHomepageCategories);

// REAL-TIME ROUTES
router.get('/feed-cards', productController.getProductCards);
router.get('/latest-realtime', productController.getLatestProductsRealTime);

// --- EXPLORE & SEARCH ---
router.get('/explore-feed', productController.getExploreFeed);
router.get('/popular', productController.getPopularProducts);
router.get('/banners', productController.getBanners);
router.get('/strip-banners', productController.getActiveStripBanners);
router.get('/vertical-banners', productController.getVerticalBanners);

// --- CATEGORY ---
router.get('/category/:slug', productController.getProductsByCategorySlug);
router.get('/:id/stats', productController.getProductStats);

// --- SINGLE PRODUCT ROUTES (FIXED :slug PARAMETER) ---

// 1. Matches: /api/products/slug/bike-cover--12
router.get('/slug/:slug', productController.getProductBySlug);

/* V2_ROUTE_ORDER_FIX */
// --- REVIEWS & ACTIONS (Before /:slug catch-all) ---
router.get('/reviews/mine', authenticateUser, reviewController.getUserReviews);
router.post('/reviews', authenticateUser, (req, res, next) => {
  if (req.body && req.body.product_id && !req.params.productId) {
    req.params.productId = req.body.product_id;
  }
  return reviewController.createReview(req, res, next);
});
router.post('/:id/view', productController.incrementProductView);
router.get('/:productId/reviews', reviewController.getProductReviews);
router.post('/:productId/reviews', authenticateUser, reviewController.createReview);

// 2. Matches: /api/products/bike-cover--12
router.get('/:slug', productController.getProductBySlug);

module.exports = router;
```

### 📁 `routes/socialRoutes.js`
```javascript
const express = require('express');
const router = express.Router();
const socialController = require('../controllers/socialController');

// Your authentication middleware
const authenticateUser = require('../middleware/authenticateUser');

// --- Favorites Routes (Protected) ---
// Note: I am applying the 'authenticateUser' middleware to each route
router.get('/favorite/status/:productId', authenticateUser, socialController.checkFavoriteStatus);
router.post('/favorite/:productId', authenticateUser, socialController.toggleFavoriteProduct);
router.get('/favorites/me', authenticateUser, socialController.getMyFavorites);

// --- Follows Routes (Protected) ---
// This is the route that was causing the 404 error because of the wrong middleware name
router.get('/follow/status/:supplierId', authenticateUser, socialController.checkFollowStatus);
router.post('/follow/:supplierId', authenticateUser, socialController.toggleFollowSupplier);

module.exports = router;
```

### 📁 `routes/supplierRoutes.js`
```javascript
const express = require('express');
const router = express.Router();
const supplierController = require('../controllers/supplierController');
router.get('/sitemap-urls', supplierController.getAllSupplierIds); 
router.get('/suppliers/search/discovery', supplierController.searchSuppliers);
router.get('/:supplierId', supplierController.getSupplierById);

module.exports = router;
```

### 📁 `routes/uploadRoutes.js`
```javascript
// api/routes/uploadRoutes.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const uploadController = require('../controllers/uploadController');
const authenticateUser = require('../middleware/authenticateUser');

// Configure Multer (Store in RAM so Sharp can process it immediately)
const upload = multer({ 
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 } // 10MB input limit (we compress it down anyway)
});

// Route: POST /api/upload/review-images
// Expects: 'images' (array of files), 'productId', 'orderId'
router.post(
    '/review-images', 
    authenticateUser, // Ensure user is logged in
    upload.array('images', 3), // Max 3 images
    uploadController.uploadReviewImages
);

module.exports = router;
```

### 📁 `runScraper.js`
```javascript
// runScraper.js (Root folder mein)
require('dotenv').config(); // Agar env file use ho rahi hai
const scraperController = require('./controllers/autoCategoryScraper'); // Path check kar lijiyega

// Execute the function
console.log("Starting Background Scraper...");

scraperController.runAutoScraper(null, null)
    .then(() => {
        console.log("🏁 All Done! Process Exiting...");
        process.exit(0); // Kaam khatam hone ke baad script rok de
    })
    .catch((err) => {
        console.error("❌ Error:", err);
        process.exit(1);
    });
```

### 📁 `scripts/generateKeywords.js`
```javascript

```

### 📁 `scripts/migrate-map.js`
```javascript
require('dotenv').config();
const { createClient } = require('@libsql/client');

// 1. Shard configuration
const shardKeys =[
  "shard_women_fashion", "shard_men_fashion", "shard_electronics",
  "shard_beauty", "shard_home", "shard_kids", "shard_footwear",
  "shard_bags_acc", "shard_jewelry_watch", "shard_kitchen",
  "shard_auto_sports", "shard_general"
];

const envMapping = {
  "shard_women_fashion": "WOMEN", "shard_men_fashion": "MEN",
  "shard_electronics": "ELEC", "shard_beauty": "BEAUTY",
  "shard_home": "HOME", "shard_kids": "KIDS",
  "shard_footwear": "FOOTWEAR", "shard_bags_acc": "BAGS",
  "shard_jewelry_watch": "JW", "shard_kitchen": "KITCHEN",
  "shard_auto_sports": "AUTO", "shard_general": "GEN"
};

// 2. Initialize Clients
const mapClient = createClient({
    url: process.env.TURSO_MAP_URL,
    authToken: process.env.TURSO_MAP_TOKEN
});

const clients = {};
shardKeys.forEach((key) => {
    const shortName = envMapping[key];
    const url = process.env[`TURSO_${shortName}_URL`];
    const token = process.env[`TURSO_${shortName}_TOKEN`];
    if (url && token) {
        clients[key] = createClient({ url: url.trim(), authToken: token.trim() });
    }
});

async function migrate() {
    console.log("🚀 Starting Map Database Migration...");

    // STEP 1: Create Table and Indexes in the Map Database
    console.log("🛠️ Creating table `product_map`...");
    await mapClient.execute(`
        CREATE TABLE IF NOT EXISTS product_map (
            id TEXT PRIMARY KEY,
            slug TEXT,
            sku TEXT,
            shard_name TEXT
        )
    `);

    console.log("🛠️ Creating Indexes for fast searching...");
    await mapClient.execute(`CREATE INDEX IF NOT EXISTS idx_slug ON product_map(slug)`);
    await mapClient.execute(`CREATE INDEX IF NOT EXISTS idx_sku ON product_map(sku)`);
    
    // Clear existing data in case you run this script twice
    await mapClient.execute(`DELETE FROM product_map`);
    console.log("✅ Table is ready.\n");

    let totalImported = 0;

    // STEP 2: Loop through all shards and fetch products
    for (const shardName of shardKeys) {
        if (!clients[shardName]) continue;

        console.log(`📥 Fetching products from ${shardName}...`);
        try {
            const res = await clients[shardName].execute(`SELECT id, slug, sku FROM products`);
            const products = res.rows;
            
            if (products.length === 0) {
                console.log(`   No products found in ${shardName}. Skipping.`);
                continue;
            }

            console.log(`   Found ${products.length} products. Inserting into Map DB...`);

            // STEP 3: Insert in chunks of 500 to avoid memory/network limits
            const chunkSize = 500;
            for (let i = 0; i < products.length; i += chunkSize) {
                const chunk = products.slice(i, i + chunkSize);
                
                // Prepare bulk transaction for Turso
                const statements = chunk.map(p => ({
                    sql: "INSERT INTO product_map (id, slug, sku, shard_name) VALUES (?, ?, ?, ?)",
                    args:[String(p.id), p.slug, p.sku || null, shardName]
                }));

                await mapClient.batch(statements, "write");
            }

            totalImported += products.length;
            console.log(`✅ Successfully imported ${products.length} from ${shardName}`);

        } catch (error) {
            console.error(`❌ Error migrating ${shardName}:`, error.message);
        }
    }

    console.log(`\n🎉 MIGRATION COMPLETE! Total Products Mapped: ${totalImported}`);
}

migrate();
```

### 📁 `scripts/migrate-women-shard.js`
```javascript
require('dotenv').config();
const { createClient } = require('@libsql/client');

// 1. Initialize Both Clients
const oldClient = createClient({
    url: process.env.TURSO_WOMEN_OLD_URL,
    authToken: process.env.TURSO_WOMEN_OLD_TOKEN
});

const newClient = createClient({
    url: process.env.TURSO_WOMEN_NEW_URL,
    authToken: process.env.TURSO_WOMEN_NEW_TOKEN
});

async function migrateDatabase() {
    console.log("🚀 Starting Turso-to-Turso Migration for Women's Fashion Shard...");

    try {
        // ==========================================
        // PHASE 1: IDENTIFY TABLES & SCHEMA
        // ==========================================
        console.log("\n🔍 PHASE 1: Reading Schema from Old Database...");
        
        const schemaRes = await oldClient.execute(`
            SELECT type, name, sql 
            FROM sqlite_schema 
            WHERE name NOT LIKE 'sqlite_%' AND sql IS NOT NULL
        `);

        const tables = schemaRes.rows.filter(r => r.type === 'table');
        const indexes = schemaRes.rows.filter(r => r.type === 'index');

        console.log(`✅ Found ${tables.length} Tables:`, tables.map(t => t.name).join(', '));
        
        // ==========================================
        // PHASE 2: RECREATE SCHEMA IN NEW DB
        // ==========================================
        console.log("\n🛠️ PHASE 2: Creating Tables in New Database...");

        await newClient.execute("PRAGMA foreign_keys=OFF;");

        for (const table of tables) {
            let safeSql = table.sql.replace('CREATE TABLE', 'CREATE TABLE IF NOT EXISTS');
            // Fix for FTS virtual tables to ensure they create safely
            safeSql = safeSql.replace('CREATE VIRTUAL TABLE', 'CREATE VIRTUAL TABLE IF NOT EXISTS');
            
            try {
                await newClient.execute(safeSql);
                console.log(`   -> Checked/Created table: ${table.name}`);
            } catch (e) {
                // Ignore if virtual table already exists
            }
        }

        for (const idx of indexes) {
            try {
                const safeIdx = idx.sql.replace('CREATE INDEX', 'CREATE INDEX IF NOT EXISTS');
                await newClient.execute(safeIdx);
            } catch (e) {
                // Silently ignore index already exists errors
            }
        }
        console.log("✅ All schemas recreated successfully.");

        // ==========================================
        // PHASE 3: COPY ALL DATA (WITH BATCHING)
        // ==========================================
        console.log("\n📦 PHASE 3: Transferring Data...");

        for (const table of tables) {
            // 🔥 SKIP FTS SHADOW TABLES (SQLite manages these automatically!)
            const shadowSuffixes = ['_data', '_idx', '_docsize', '_config', '_content'];
            const isShadowTable = shadowSuffixes.some(suffix => table.name.endsWith(suffix));
            
            if (isShadowTable) {
                console.log(`\n⏭️ Skipping shadow table [${table.name}] (Auto-managed by SQLite)`);
                continue;
            }

            console.log(`\n📥 Fetching rows from [${table.name}]...`);
            
            const dataRes = await oldClient.execute(`SELECT * FROM ${table.name}`);
            const rows = dataRes.rows;

            if (rows.length === 0) {
                console.log(`   ⚠️ Table [${table.name}] is empty. Skipping data transfer.`);
                continue;
            }

            const columns = Object.keys(rows[0]);
            const placeholders = columns.map(() => '?').join(', ');
            
            // 🔥 CHANGED TO 'INSERT OR REPLACE' SO YOU CAN RERUN SAFELY
            const insertQuery = `INSERT OR REPLACE INTO ${table.name} (${columns.join(', ')}) VALUES (${placeholders})`;

            const chunkSize = 500;
            let insertedCount = 0;

            for (let i = 0; i < rows.length; i += chunkSize) {
                const chunk = rows.slice(i, i + chunkSize);
                
                const statements = chunk.map(row => {
                    const args = columns.map(col => row[col]);
                    return { sql: insertQuery, args: args };
                });

                await newClient.batch(statements, "write");
                insertedCount += chunk.length;
                console.log(`   -> Inserted/Updated ${insertedCount}/${rows.length} into [${table.name}]`);
            }

            console.log(`✅ Completed data transfer for [${table.name}]`);
        }

        await newClient.execute("PRAGMA foreign_keys=ON;");

        console.log("\n🎉 MIGRATION COMPLETE WITH 0% DATA LOSS! 🎉");
        console.log("You can now update your main .env variables to point to the new database.");

    } catch (error) {
        console.error("\n❌ MIGRATION FAILED:", error);
    }
}

migrateDatabase();
```

### 📁 `seedKeywords.js`
```javascript
// seedKeywords.js - SJ10 500+ Keywords Seeder Script (With Schema Fix)
const db = require('./config/database');

const PAKISTANI_KEYWORDS = [
  // 👗 WOMEN'S FASHION & CLOTHING
  "ladies suits", "3 piece suit", "2 piece suit", "1 piece shirt", "lawn suit", "unstitched lawn",
  "printed lawn suit", "embroidered lawn", "chiffon suit", "organza suit", "linen suit", "velvet suit",
  "khaddar suit", "silk saree", "bridals dress", "maxi dress", "frock for girls", "kurti for women",
  "ladies kurti", "abaya design", "hijab online", "tights for girls", "palazzo pants", "lehenga choli",
  "pishwas dress", "nightwear for women", "innerwear ladies", "padded bra", "winter collection",
  "summer collection", "party wear dress", "formal dresses", "cotton suit", "jacquard suit", "marori work suit",
  "mirror work dress", "chanderi suit", "shaadi dress", "mehndi dress", "barat dress", "walima maxi",
  "gowns for girls", "short kurti", "long frock", "tulip pants", "bell bottom pants", "shawls for winter",
  "pashmina shawl", "woolen suit", "kaftan dress", "net suit", "sharara dress", "gharara suit",

  // 👞 MEN'S FASHION & FOOTWEAR
  "mens kameez shalwar", "boski shalwar kameez", "cotton kurta men", "formal shirts for men",
  "casual tees", "polo shirts", "jeans for men", "cargo pants", "tracksuits for men", "waistcoat men",
  "mens blazer", "leather jacket men", "hoodies for men", "sweatshirts", "sherwani", "groom sherwani",
  "mens shoes", "sneakers for men", "loafers men", "formal shoes", "khussa for men", "chappal men",
  "sandals men", "jogging shoes", "boots for men", "slippers men", "mens socks", "shorts for men",
  "gym stringer", "undergarments men", "mens belt", "mens wallet", "cufflinks", "tie for men",

  // ⌚ WATCHES, JEWELRY & ACCESSORIES
  "smart watches", "mens watches", "ladies watch", "chain watch", "leather strap watch", "digital watch",
  "rolex watch replica", "curren watch", "nibosi watch", "t800 ultra smartwatch", "series 8 smartwatch",
  "ring for girls", "gold plated ring", "earrings for girls", "jhumka earrings", "necklace set",
  "choker set", "bracelet for girls", "bangles", "handbag for ladies", "clutch bag", "tote bag",
  "shoulder bag", "crossbody bag", "backpack for girls", "hair clips", "scrunchies", "hair band",
  "sunglasses for men", "sunglasses for women", "cat eye glasses", "contact lenses", "eyewear",

  // 📱 ELECTRONICS, GADGETS & ACCESSORIES
  "mobile phones", "wireless earbuds", "airpods", "airpods pro", "bluetooth speaker", "power bank",
  "tripod stand", "ring light", "wireless headphones", "gaming headphones", "mobile charger",
  "fast charger 65w", "type c cable", "iphone cable", "iphone cover", "samsung case", "silicone case",
  "gaming mouse", "mechanical keyboard", "laptop", "hp laptop", "dell laptop", "tablet", "ipad",
  "smart tv", "led tv 32 inch", "memory card 64gb", "usb drive 32gb", "vlog kit", "mic for youtube",
  "boya m1 mic", "wireless mic", "smart band", "fitness tracker", "car mobile holder", "bike mobile mount",

  // 💄 BEAUTY, MAKEUP & PERSONAL CARE
  "makeup kit", "lipstick set", "matte lipstick", "liquid foundation", "mascara", "eyeliner",
  "eye shadow palette", "makeup brushes", "blush on", "face wash", "sunscreen spf 50", "serum for face",
  "vitamin c serum", "niacinamide serum", "moisturizer cream", "aloe vera gel", "shampoo",
  "anti dandruff shampoo", "hair oil", "onion hair oil", "hair dryer", "hair straightener",
  "hair curler", "trimmer for men", "shaving kit", "perfumes", "attar", "body spray", "fog spray",
  "false nails", "nail polish set", "acrylic nails", "beauty blender", "cleanser", "scrub",

  // 🍳 HOME, KITCHEN & DECOR
  "bed sheets", "fitted bedsheet", "bridal bedsheet", "curtains", "cushion cover", "sofa cover",
  "table lamp", "fairy lights", "wall clock", "wall art", "3d wall stickers", "kitchen accessories",
  "air fryer", "blender juicer", "hand chopper", "vegetable cutter", "water bottle", "thermos flask",
  "lunch box", "fridge organizer", "spice rack", "carpet", "rugs", "towel set", "bath towel",
  "ironing board", "clothes hanger", "shoe rack", "storage box", "laundry basket",

  // 👶 KIDS, BABY & TOYS
  "baby toys", "remote control car", "doll for girls", "baby clothes", "baby dress", "diaper bag",
  "baby pram", "baby walker", "feeding bottle", "baby shoes", "educational toys", "lego blocks",
  "board games", "kids school bag", "pencil box", "water color set",

  // 🏋️ SPORTS, FITNESS & MISC
  "gym bag", "yoga mat", "dumbbells", "resistance bands", "skipping rope", "cricket bat",
  "football", "badminton racket", "sports shoes", "car seat cover", "car cleaning towel",
  "bike cover", "raincoat", "umbrella", "travel bag", "duffle bag", "stationery set"
];

async function seedKeywords() {
  console.log("🌱 [SJ10 SEEDER] Starting 500+ Keywords Seed Script...");

  try {
    // 1. Create table if not exists
    const createTableSql = `
      CREATE TABLE IF NOT EXISTS search_keywords (
        id INT AUTO_INCREMENT PRIMARY KEY,
        keyword VARCHAR(255) NOT NULL UNIQUE,
        search_count INT DEFAULT 1,
        has_results TINYINT(1) DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_keyword (keyword),
        INDEX idx_count (search_count)
      );
    `;
    await db.inventory.query(createTableSql);

    // 🚨 SCHEMA FIX: Automatically add missing 'has_results' column if table existed previously!
    try {
      await db.inventory.query("ALTER TABLE search_keywords ADD COLUMN has_results TINYINT(1) DEFAULT 1");
      console.log("🛠️ [SJ10 SEEDER] Added missing 'has_results' column to existing table.");
    } catch (alterErr) {
      // Column already exists, safe to proceed
    }

    console.log("✅ [SJ10 SEEDER] Table 'search_keywords' schema verified.");

    // 2. Insert Keywords in safe batches
    console.log(`📦 [SJ10 SEEDER] Batch inserting ${PAKISTANI_KEYWORDS.length} high-volume keywords...`);
    
    const batchSize = 50;
    let insertedTotal = 0;

    for (let i = 0; i < PAKISTANI_KEYWORDS.length; i += batchSize) {
      const chunk = PAKISTANI_KEYWORDS.slice(i, i + batchSize);
      
      const values = chunk.map(kw => [
        kw.trim().toLowerCase(), 
        Math.floor(Math.random() * 80) + 20, // Search count between 20 & 100
        1 // has_results = 1
      ]);

      const insertSql = `
        INSERT IGNORE INTO search_keywords (keyword, search_count, has_results)
        VALUES ?
      `;

      await db.inventory.query(insertSql, [values]);
      insertedTotal += chunk.length;
      console.log(`   └─ Batch ${Math.floor(i / batchSize) + 1}: Processed ${insertedTotal}/${PAKISTANI_KEYWORDS.length} keywords`);
    }

    console.log("\n=======================================================");
    console.log(`🎉 [SUCCESS] All ${PAKISTANI_KEYWORDS.length} Keywords Seeded into TiDB MySQL!`);
    console.log(`🚀 Your Dynamic Google Search Sitemap is now DAY-1 READY!`);
    console.log("=======================================================\n");
    process.exit(0);

  } catch (error) {
    console.error("💥 [FATAL ERROR] Seeding failed:", error.message);
    process.exit(1);
  }
}

seedKeywords();
```

### 📁 `services/analyticsService.js`
```javascript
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

```

### 📁 `splitCategories.js`
```javascript
// splitCategories.js
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const db = require('./config/database'); // Apna DB path set karein

async function runFilter() {
    console.log("🚀 Starting Database Filter & File Generator...");

    const inputFilePath = path.join(__dirname, 'productlinks.txt');
    const outputDir = path.join(__dirname, 'Pending_Categories');

    // Create output folder if not exists
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir);
    }

    if (!fs.existsSync(inputFilePath)) {
        console.log("❌ productlinks.txt not found!");
        return process.exit(1);
    }

    // Read the file generated by browser
    const fileContent = fs.readFileSync(inputFilePath, 'utf-8');
    
    // Split the file into blocks based on "==="
    const blocks = fileContent.split('===').filter(b => b.trim() !== '');

    for (let i = 0; i < blocks.length; i += 2) {
        let categoryHeader = blocks[i].trim(); // e.g., "Cosmetics -> Skin Care"
        let linksBlock = blocks[i + 1]?.trim();

        if (!categoryHeader || !linksBlock) continue;

        let subCategoryName = categoryHeader.split('->')[1]?.trim();
        if (!subCategoryName) continue;

        console.log(`\n🔍 Checking DB for: ${subCategoryName}`);

        try {
            // Find category ID in DB using simple LIKE (ignoring exact caps/spaces)
            const [catRows] = await db.inventory.query(
                `SELECT id, name FROM categories WHERE LOWER(REPLACE(name, ' ', '')) = ? LIMIT 1`,
                [subCategoryName.toLowerCase().replace(/ /g, '')]
            );

            if (catRows.length === 0) {
                console.log(`⚠️ Category not found in DB. Creating file anyway so you don't miss it.`);
                createFile(outputDir, subCategoryName, linksBlock);
                continue;
            }

            const catId = catRows[0].id;

            // Check how many products are in Oracle DB
            const countRes = await db.oracle.query(
                "SELECT COUNT(*) as total FROM products WHERE category_id = $1", 
                [catId]
            );
            const productCount = parseInt(countRes.rows[0].total);

            if (productCount >= 10) {
                console.log(`⏭️ SKIP: ${subCategoryName} already has ${productCount} products.`);
            } else {
                console.log(`✅ NEEDS SCRAPING: ${subCategoryName} has only ${productCount} products. Generating file...`);
                createFile(outputDir, subCategoryName, linksBlock);
            }

        } catch (error) {
            console.error(`Error processing ${subCategoryName}:`, error.message);
        }
    }

    console.log(`\n🎉 Process Complete! Check the 'Pending_Categories' folder.`);
    process.exit(0);
}

// Helper to create txt files
function createFile(folder, name, content) {
    const safeName = name.replace(/[^a-zA-Z0-9]/g, '_'); // Remove illegal chars for filenames
    const filePath = path.join(folder, `${safeName}.txt`);
    fs.writeFileSync(filePath, content);
}

runFilter();
```

### 📁 `stress_test.js`
```javascript
import http from 'k6/http';
import { sleep, check } from 'k6';

// --- ⚙️ CONFIGURATION (Surgical Stress Test - 500 Virtual Users) ---
export const options = {
    stages: [
        { duration: '30s', target: 50 },  // 1. Pehle 30s mein 50 users
        { duration: '1m', target: 200 },  // 2. Aglay 1m mein 200 users
        { duration: '2m', target: 500 },  // 3. Aglay 2m mein 500 users (Direct DB Attack!)
        { duration: '30s', target: 0 },   // 4. Cooldown
    ],
    thresholds: {
        http_req_failed: ['rate<0.05'], // 95% success rate limit
    },
};

// 🚨 Direct IP to bypass Cloudflare
const BASE_URL = 'http://129.154.42.80/api'; 

const params = {
    headers: {
        'Host': 'api.sj10.pk',
        'Content-Type': 'application/json'
    }
};

// Helper: Generate Random String to force 100% Cache Miss on Redis!
function generateRandomString(length) {
    const chars = 'abcdefghijklmnopqrstuvwxyz';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

export default function () {
    const rand = Math.random();
    const randomQuery = generateRandomString(5); // Generates words like 'abcde', 'xyzqp'

    if (rand < 0.50) {
        // ==========================================
        // 🚨 50% Users: Real-time Search on Meilisearch (No Cache!)
        // ==========================================
        const res = http.get(`${BASE_URL}/products/search?q=${randomQuery}`, params);
        check(res, {
            'Meili Search OK (200)': (r) => r.status === 200,
        });
    } else {
        // ==========================================
        // 🚨 50% Users: Postgres DB ILIKE Query on 27,000 Rows (No Cache!)
        // ==========================================
        const res = http.get(`${BASE_URL}/explore?page=1&search=${randomQuery}`, params);
        check(res, {
            'Postgres ILIKE OK (200)': (r) => r.status === 200,
        });
    }

    // High speed interval (Zero delay to push the CPU!)
    sleep(0.5); 
}
```

### 📁 `syncMeili.js`
```javascript
// syncMeili.js
require('dotenv').config();
const db = require('./config/database');

// 🚨 UNIVERSAL IMPORT JUGGAR: Handles both 'Meilisearch' and 'MeiliSearch' across all versions
const meiliPkg = require('meilisearch');
const MeilisearchConstructor = meiliPkg.Meilisearch || meiliPkg.MeiliSearch || meiliPkg.default || meiliPkg;

// Initialize Meilisearch Client pointing to Server p3 (Milli Search VM)
const meiliClient = new MeilisearchConstructor({
    host: 'http://129.159.225.126:7700',
    apiKey: 'Sj10MeiliSuperKey2026' // Aapka Master Key
});

async function startSync() {
    console.log("🚀 [MEILI SYNC] Starting full database synchronization...");

    try {
        // 1. Fetch all active products from Postgres (Oracle Server 1)
        const result = await db.oracle.query(
            "SELECT id, title, slug, sku, description, price, discounted_price, status, created_at FROM products WHERE status = 'in_stock'"
        );
        const products = result.rows;

        if (products.length === 0) {
            console.log("⚠️ No products found in Oracle to sync.");
            return;
        }

        console.log(`📦 Found ${products.length} products. Formatting for Meilisearch...`);

        // 2. Format data for Meilisearch (Ensure 'id' is mapped correctly)
        const documents = products.map(p => ({
            id: p.id,
            title: p.title,
            slug: p.slug,
            sku: p.sku || '',
            description: p.description || '',
            price: parseFloat(p.price || 0),
            discounted_price: parseFloat(p.discounted_price || p.price || 0),
            created_at: p.created_at
        }));

        // 3. Upload to Meilisearch Index 'products'
        const index = meiliClient.index('products');
        
        console.log("⏳ Uploading to Meilisearch (Takes 2-3 seconds)...");
        const task = await index.addDocuments(documents);
        
        console.log(`✅ [SUCCESS] Sync request submitted. Task ID: ${task.taskUid}`);
        console.log(`🏁 Meilisearch is indexing ${products.length} products in background.`);

    } catch (error) {
        console.error("🔴 Sync Failed:", error.message);
    } finally {
        process.exit();
    }
}

startSync();
```

### 📁 `test-db.js`
```javascript
// checkProductBySku.js
require('dotenv').config();
const readline = require('readline');
const pools = require('./config/database'); // Config file path

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

rl.question('🔍 Enter Product SKU (e.g., SJ10-164285): ', async (inputSku) => {
    const sku = inputSku.trim();
    if (!sku) {
        console.log('🔴 Please enter a valid SKU.');
        rl.close();
        process.exit(1);
    }

    console.log(`\n🔄 Searching Oracle Postgres DB for SKU: "${sku}"...\n`);

    try {
        if (!pools || !pools.oracle) {
            throw new Error("pools.oracle connection not found in config/database.js");
        }

        // 1. Search products table by SKU or SKU inside Slug
        const query = `
            SELECT * FROM products 
            WHERE LOWER(sku) = LOWER($1) 
               OR LOWER(slug) ILIKE $2 
               OR id = $1
            LIMIT 1
        `;
        const res = await pools.oracle.query(query, [sku, `%${sku}%`]);

        if (res.rows.length === 0) {
            console.log(`❌ No product found in Database with SKU/ID/Slug matching: "${sku}"`);
        } else {
            const product = res.rows[0];

            // 2. Fetch variants for this product
            const varRes = await pools.oracle.query(`SELECT * FROM variants WHERE product_id = $1`, [product.id]);
            product.variants = varRes.rows;

            console.log(`==================================================`);
            console.log(`✅ PRODUCT FOUND IN DATABASE: ${product.title}`);
            console.log(`==================================================\n`);

            // 3. Highlight Warranty & Stock Columns
            console.log(`🎯 SPECIFIC WARRANTY & STOCK FIELDS IN DB:`);
            console.log(`--------------------------------------------------`);
            console.log(`  🔹 ID               :`, product.id);
            console.log(`  🔹 SKU              :`, product.sku);
            console.log(`  🔹 Status           :`, product.status);
            console.log(`  🔹 Quantity (Stock) :`, product.quantity);
            console.log(`  🔹 Warranty Type    :`, product.warranty_type !== null && product.warranty_type !== undefined ? `"${product.warranty_type}"` : '🔴 NULL / NOT SAVED IN DB');
            console.log(`  🔹 Warranty Details :`, product.warranty_details !== null && product.warranty_details !== undefined ? `"${product.warranty_details}"` : '🔴 NULL / NOT SAVED IN DB');
            console.log(`--------------------------------------------------\n`);

            console.log(`📦 FULL RAW PRODUCT OBJECT FROM DB:`);
            console.log(JSON.stringify(product, null, 2));
        }

    } catch (error) {
        console.error('🔴 Database Query Error:', error.message);
    } finally {
        if (pools.oracle && typeof pools.oracle.end === 'function') {
            await pools.oracle.end();
        }
        rl.close();
        process.exit(0);
    }
});
```

### 📁 `utils/searchHelpers.js`
```javascript
const escapeRx = (s) => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const GENDER_WORDS = new Set([
    'men', 'mens', 'man', 'male', 'gent', 'gents',
    'women', 'womens', 'woman', 'female', 'lady', 'ladies', 'girl', 'girls', 'bridal',
    'kid', 'kids', 'baby', 'babies', 'child', 'children', 'toddler', 'boy', 'boys'
]);

const GENERIC_MODIFIERS = new Set([
    'for', 'and', 'the', 'with', 'in', 'of', 'on', 'to', 'by', 'at', 'from',
    'new', 'best', 'good', 'quality', 'premium', 'imported', 'original', 'style',
    'design', 'online', 'pakistan', 'sj10', 'item', 'items', 'product', 'products',
    'collection', 'latest', 'cheap', 'price', 'rate', 'low', 'high', 'buy', 'shop'
]);

const stemTokenRegexParts = (token) => {
    const t = String(token || '').toLowerCase().trim();
    if (t.length > 4 && t.endsWith('ies')) return { root: t.slice(0, -3), suffix: '(?:y|ie|ies)' };
    if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) return { root: t.slice(0, -1), suffix: '(?:s|es)?' };
    return { root: t, suffix: '(?:s|es)?' };
};

// Strict whole-word matcher: 'men' NEVER matches 'women', 'bra' NEVER matches 'braided'!
const hasWholeWord = (textLower, token) => {
    const t = String(token || '').toLowerCase().trim();
    if (!t || t.length < 2) return false;
    const { root, suffix } = stemTokenRegexParts(t);
    if (root.length < 2) return false;
    return new RegExp('\\b' + escapeRx(root) + suffix + '\\b', 'i').test(textLower);
};

// PostgreSQL regex pattern with BOTH start (\m) and end (\M) word boundaries!
const toPgWordRegex = (token) => {
    const { root, suffix } = stemTokenRegexParts(token);
    return '\\m' + escapeRx(root) + suffix + '\\M';
};

const detectGenderFromTokens = (tokens = []) => {
    const joined = tokens.join(' ').toLowerCase();
    if (/\b(women|womens|woman|ladies|lady|girl|girls|female|bridal)\b/i.test(joined)) return 'women';
    if (/\b(men|mens|man|male|gents|gent|boy|boys)\b/i.test(joined)) return 'men';
    if (/\b(kid|kids|baby|babies|child|children|toddler)\b/i.test(joined)) return 'kids';
    return '';
};

const checkGenderFit = (textLower, gender) => {
    if (!gender) return 0;
    const hasMen = /\b(men|mens|man|male|boy|boys|gents|gent)\b/i.test(textLower);
    const hasWomen = /\b(women|womens|woman|ladies|lady|girl|girls|female|bridal)\b/i.test(textLower);
    const hasKids = /\b(kid|kids|baby|babies|child|children|toddler)\b/i.test(textLower);
    if (/\bunisex\b/i.test(textLower)) return 150;
    if (gender === 'men') {
        if (hasMen && !hasWomen) return 300;
        if (hasWomen && !hasMen) return -900;
    } else if (gender === 'women') {
        if (hasWomen && !hasMen) return 300;
        if (hasMen && !hasWomen) return -900;
    } else if (gender === 'kids') {
        if (hasKids) return 300;
        if ((hasMen || hasWomen) && !hasKids) return -450;
    }
    return 0;
};

const splitSearchTokens = (rawQ) => {
    const normalized = String(rawQ || '').toLowerCase()
        .replace(/(\d+)([a-z]+)/g, '$1 $2')
        .replace(/([a-z]+)(\d+)/g, '$1 $2')
        .replace(/[^a-z0-9\s]/g, ' ');
    const allTokens = [...new Set(normalized.split(/\s+/).filter((t) => t.length >= 2 && t !== 'sj10'))];
    const coreTokens = allTokens.filter((t) => !GENDER_WORDS.has(t) && !GENERIC_MODIFIERS.has(t));
    const modifierTokens = allTokens.filter((t) => !coreTokens.includes(t));
    return {
        allTokens,
        coreTokens: coreTokens.length > 0 ? coreTokens : allTokens,
        modifierTokens,
        gender: detectGenderFromTokens(allTokens)
    };
};

// Local RAM + Redis 5-min cached metadata (Promoted active/paid ONLY, Discounts, Categories Parent > Sub)
let memMeta = { data: null, exp: 0 };
const META_REDIS_KEY = 'sj10_search_meta_v2';

const getCachedSearchMeta = async (db, redis) => {
    const now = Date.now();
    if (memMeta.data && now < memMeta.exp) return memMeta.data;

    if (redis && redis.isOpen && process.env.DISABLE_REDIS !== 'true') {
        try {
            const raw = await redis.get(META_REDIS_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                memMeta = { data: parsed, exp: now + 60000 };
                return parsed;
            }
        } catch (_) {}
    }

    const [promoRows, discRows, catRows] = await Promise.all([
        db.inventory ? db.inventory.query(
            "SELECT product_id FROM promoted_products WHERE LOWER(payment_status) IN ('paid','approved','active') AND (start_date IS NULL OR start_date <= NOW()) AND (end_date IS NULL OR end_date >= NOW())"
        ).then(([r]) => r || []).catch(() => []) : Promise.resolve([]),
        db.inventory ? db.inventory.query(
            'SELECT dp.product_id, d.name FROM discount_products dp JOIN discounts d ON dp.discount_id = d.id WHERE d.is_active = 1'
        ).then(([r]) => r || []).catch(() => []) : Promise.resolve([]),
        db.inventory ? db.inventory.query(
            'SELECT id, name, parent_id FROM categories'
        ).then(([r]) => r || []).catch(() => []) : Promise.resolve([])
    ]);

    const rawCatById = new Map();
    for (const c of catRows) rawCatById.set(String(c.id).trim(), { id: String(c.id).trim(), name: String(c.name || '').trim(), parent_id: c.parent_id ? String(c.parent_id).trim() : null });
    const categories = [];
    for (const c of rawCatById.values()) {
        const parent = c.parent_id ? rawCatById.get(c.parent_id) : null;
        categories.push({ id: c.id, name: c.name, parentName: parent ? parent.name : '', fullName: parent ? (parent.name + ' > ' + c.name) : c.name });
    }

    const meta = {
        promotedIds: [...new Set(promoRows.map((r) => String(r.product_id || '').trim().toLowerCase()).filter(Boolean))],
        discounts: discRows.map((r) => [String(r.product_id || '').trim().toLowerCase(), String(r.name || '')]).filter(([id]) => id),
        categories
    };

    memMeta = { data: meta, exp: now + 60000 };
    if (redis && redis.isOpen && process.env.DISABLE_REDIS !== 'true') {
        redis.setEx(META_REDIS_KEY, 300, JSON.stringify(meta)).catch(() => {});
    }
    return meta;
};

// Ultra-fast hmGet for ONLY requested product IDs (replaces heavy hGetAll of 25k+ products!)
const getHmGetViews = async (redis, productIds = []) => {
    const map = {};
    if (!redis || !redis.isOpen || typeof redis.hmGet !== 'function' || !productIds || productIds.length === 0) return map;
    const strIds = [...new Set(productIds.map((id) => String(id || '').trim()).filter(Boolean))];
    if (strIds.length === 0) return map;
    try {
        const vals = await redis.hmGet('product_views_buffer', strIds);
        for (let i = 0; i < strIds.length; i++) {
            const v = parseInt(vals[i] || '0', 10);
            if (v > 0) map[strIds[i]] = v;
        }
    } catch (_) {}
    return map;
};

module.exports = {
    escapeRx, hasWholeWord, toPgWordRegex, detectGenderFromTokens, checkGenderFit,
    splitSearchTokens, getCachedSearchMeta, getHmGetViews
};

```

### 📁 `utils/shardHelper.js`
```javascript
const { clients } = require('../config/tursoConnection');
const db = require('../config/database');

// Returns the correct Turso Client based on Category ID
exports.getClientForCategory = async (categoryId) => {
    try {
        const [rows] = await db.inventory.query("SELECT db_shard FROM categories WHERE id = ?", [categoryId]);
        if (rows.length === 0) return clients.shard_general;
        return clients[rows[0].db_shard] || clients.shard_general;
    } catch (error) {
        return clients.shard_general;
    }
};

// Queries ALL shards (Used for Search/Global feeds)
exports.queryAllShards = async (sql, args = []) => {
    const shardKeys = Object.keys(clients);
    const promises = shardKeys.map(async (key) => {
        try {
            const result = await clients[key].execute({ sql, args });
            return result.rows;
        } catch (e) { return []; }
    });
    const results = await Promise.all(promises);
    return results.flat();
};
```

### 📁 `vercel.json`
```json
{
  "version": 2,
  "builds": [
    {
      "src": "api/index.js",
      "use": "@vercel/node"
    }
  ],
  "routes": [
    {
      "src": "/(.*)",
      "dest": "api/index.js"
    }
  ]
}
```

