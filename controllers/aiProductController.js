const db = require('../config/database');
const redis = require('../config/redis');
const meiliPkg = require('meilisearch');
const MeiliSearch = meiliPkg.Meilisearch || meiliPkg.MeiliSearch || meiliPkg.default || meiliPkg;

const meiliClient = new MeiliSearch({
    host: process.env.MEILI_HOST || 'http://129.159.225.126:7700',
    apiKey: process.env.MEILI_API_KEY || 'Sj10MeiliSuperKey2026'
});

const BASE_SITE = 'https://www.sj10.pk';
const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Exact same delivery calculation as Order Backend (utils/deliveryCalculator.js)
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
    if (cw <= 0.5) return 200;
    if (cw <= 1.0) return 250;
    if (cw <= 2.0) return 300;
    if (cw <= 3.0) return 350;
    if (cw <= 4.0) return 400;
    if (cw <= 5.0) return 450;
    if (cw > 20) return 1500;
    return 450 + (Math.ceil(cw - 5) * 100);
};

const hasWholeWord = (textLower, token) => {
    const t = String(token || '').toLowerCase().trim();
    if (!t || t.length < 2) return false;
    const root = (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) ? t.slice(0, -1) : t;
    return new RegExp('\\b' + escapeRx(root) + '(?:s|es)?\\b', 'i').test(textLower);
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
        const { query = '', minPrice = 0, maxPrice = 0, sort = 'viral', limit = 7 } = req.body || {};
        const rawQ = String(query || '').trim();
        const maxItems = Math.min(7, Math.max(1, parseInt(limit, 10) || 7));
        const minP = Math.max(0, parseFloat(minPrice) || 0);
        const maxP = Math.max(0, parseFloat(maxPrice) || 0);

        if (!rawQ) return res.status(200).json({ success: true, totalFound: 0, products: [], searchUrl: BASE_SITE + '/explore' });

        const cacheKey = 'ai_prod_v4_' + rawQ.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + minP + '_' + maxP + '_' + sort + '_' + maxItems;
        if (redis && typeof redis.get === 'function') {
            try { const c = await redis.get(cacheKey); if (c) return res.status(200).json(JSON.parse(c)); } catch (_) {}
        }

        const tokens = rawQ.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((t) => t.length >= 2);
        const strippedTrendQ = rawQ.toLowerCase().replace(/\b(trending|viral|popular|best|selling|bestselling|top|rated|ranking|rank|hot|famous|products?|items?|sj10)\b/g, ' ').replace(/\s+/g, ' ').trim();
        const isTrendingMode = strippedTrendQ.length < 2 && /\b(trending|viral|popular|best|selling|bestselling|top|rank|hot|famous)\b/i.test(rawQ);

        let candidateIds = [];
        const promotedSet = new Set();
        const catNameById = new Map();
        const matchingCatIds = new Set();

        const pPromoted = db.inventory
            ? db.inventory.query("SELECT product_id FROM promoted_products WHERE payment_status IN ('paid','approved','active','verification_pending')")
                .then(([rows]) => (rows || []).forEach((r) => promotedSet.add(String(r.product_id || '').trim().toLowerCase())))
                .catch(() => {})
            : Promise.resolve();

        const pCats = db.inventory
            ? db.inventory.query('SELECT id, name FROM categories')
                .then(([rows]) => {
                    for (const c of (rows || [])) {
                        const cid = String(c.id).trim();
                        const cname = String(c.name || '').trim();
                        catNameById.set(cid, cname);
                        if (!isTrendingMode && tokens.some((tk) => hasWholeWord(cname.toLowerCase(), tk))) matchingCatIds.add(cid);
                    }
                }).catch(() => {})
            : Promise.resolve();

        await Promise.all([pPromoted, pCats]);

        if (isTrendingMode && db.oracle) {
            const [revTop, favTop, viewTop] = await Promise.all([
                db.reviews ? db.reviews.query('SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 60').then(([r]) => (r || []).map((x) => String(x.product_id || '').trim().toLowerCase())).catch(() => []) : Promise.resolve([]),
                (db.db_social || db.social) ? (db.db_social || db.social).query('SELECT product_id, COUNT(*) AS fc FROM product_favorites GROUP BY product_id ORDER BY fc DESC LIMIT 60').then(([r]) => (r || []).map((x) => String(x.product_id || '').trim().toLowerCase())).catch(() => []) : Promise.resolve([]),
                db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' ORDER BY views DESC LIMIT 80").then((r) => (r.rows || []).map((x) => String(x.id).trim().toLowerCase())).catch(() => [])
            ]);
            candidateIds = [...new Set([...Array.from(promotedSet).slice(0, 60), ...revTop, ...favTop, ...viewTop])].filter(Boolean).slice(0, 160);
        } else {
            const catIdsArr = Array.from(matchingCatIds);
            const pMeili = (async () => {
                try {
                    const resMeili = await meiliClient.index('products').search(rawQ, { limit: 150, attributesToRetrieve: ['id'] });
                    return (resMeili.hits || []).map((h) => String(h.id).trim().toLowerCase());
                } catch (_) { return []; }
            })();
            const pCatProds = (catIdsArr.length > 0 && db.oracle)
                ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND category_id = ANY($1::text[]) ORDER BY views DESC LIMIT 80", [catIdsArr])
                    .then((r) => (r.rows || []).map((x) => String(x.id).trim().toLowerCase())).catch(() => [])
                : Promise.resolve([]);

            const [mIds, cIds] = await Promise.all([pMeili, pCatProds]);
            candidateIds = [...new Set([...cIds, ...mIds])];

            if (candidateIds.length === 0 && db.oracle && tokens.length > 0) {
                const conds = tokens.map((_, i) => '(LOWER(title) ILIKE $' + (i + 1) + ' OR LOWER(sku) ILIKE $' + (i + 1) + ')').join(' OR ');
                const pgRes = await db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND (" + conds + ') LIMIT 100', tokens.map((t) => '%' + t + '%')).catch(() => ({ rows: [] }));
                candidateIds = (pgRes.rows || []).map((r) => String(r.id).trim().toLowerCase());
            }
        }

        const uniqueIds = [...new Set(candidateIds)].slice(0, 160);
        if (uniqueIds.length === 0) {
            return res.status(200).json({ success: true, totalFound: 0, products: [], searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ) });
        }

        const placeholders = uniqueIds.map((_, i) => '$' + (i + 1)).join(',');
        const pRes = await db.oracle.query(
            "SELECT id, title, slug, sku, price, discounted_price, quantity, status, views, supplier_id, category_id, warranty_type, warranty_details, package_information, description, colors, sizes, brand FROM products WHERE id IN (" + placeholders + ") AND status = 'in_stock'",
            uniqueIds
        );
        let rows = pRes.rows || [];
        if (minP > 0 || maxP > 0) {
            rows = rows.filter((p) => { const sp = parseFloat(p.discounted_price || p.price || 0); return (!minP || sp >= minP) && (!maxP || sp <= maxP); });
        }
        if (rows.length === 0) return res.status(200).json({ success: true, totalFound: 0, products: [], searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ) });

        const pIdsNorm = rows.map((r) => String(r.id).trim().toLowerCase());
        const supIds = [...new Set(rows.map((r) => String(r.supplier_id || '').trim()).filter(Boolean))];
        const reviewMap = new Map(); const favMap = new Map(); const supMap = new Map();

        await Promise.all([
            db.reviews ? db.reviews.query('SELECT LOWER(TRIM(product_id)) AS pid, avg_rating, review_count FROM product_ratings WHERE LOWER(TRIM(product_id)) IN (?)', [pIdsNorm])
                .then(([r]) => (r || []).forEach((x) => reviewMap.set(String(x.pid), x))).catch(() => {}) : Promise.resolve(),
            (db.db_social || db.social) ? (db.db_social || db.social).query('SELECT LOWER(TRIM(product_id)) AS pid, COUNT(*) AS c FROM product_favorites WHERE LOWER(TRIM(product_id)) IN (?) GROUP BY product_id', [pIdsNorm])
                .then(([f]) => (f || []).forEach((x) => favMap.set(String(x.pid), parseInt(x.c || 0, 10)))).catch(() => {}) : Promise.resolve(),
            (db.suppliers && supIds.length > 0) ? db.suppliers.query('SELECT id, brand_name, full_name, verified_status, city, average_rating FROM suppliers WHERE id IN (?)', [supIds])
                .then(([s]) => (s || []).forEach((x) => supMap.set(String(x.id).trim(), x))).catch(() => {}) : Promise.resolve()
        ]);

        const enriched = rows.map((p) => {
            const pid = String(p.id).trim().toLowerCase();
            const cid = String(p.category_id || '').trim();
            const catName = catNameById.get(cid) || 'General';
            const rev = reviewMap.get(pid) || { avg_rating: 0, review_count: 0 };
            const sup = supMap.get(String(p.supplier_id || '').trim()) || null;
            const orig = Math.round(parseFloat(p.price || 0));
            const sale = Math.round(parseFloat(p.discounted_price || p.price || 0));
            const discPct = orig > sale && orig > 0 ? Math.round(((orig - sale) / orig) * 100) : 0;

            const titleLow = String(p.title || '').toLowerCase();
            const catLow = catName.toLowerCase();
            let wordHits = 0; let subHits = 0;
            for (const tk of tokens) {
                if (hasWholeWord(titleLow, tk) || hasWholeWord(catLow, tk)) wordHits++;
                else if (titleLow.includes(tk)) subHits++;
            }
            const inMatchedCat = matchingCatIds.has(cid);
            const deliveryFee = calculateProductDeliveryFee(p.package_information);
            const hasWarranty = Boolean((p.warranty_details && String(p.warranty_details).trim() && !/no warranty/i.test(p.warranty_details)) || (p.warranty_type && !/no warranty|none/i.test(p.warranty_type)));
            const warrantyText = p.warranty_details || p.warranty_type || 'No Warranty (7-Day Defective Return Policy applies)';

            const slugPart = String(p.slug || '').trim();
            const skuPart = String(p.sku || '').trim();
            const exactPath = (skuPart && !slugPart.endsWith(skuPart)) ? (slugPart + '-' + skuPart) : slugPart;

            // Pure relevance score (No destructive exclusion — whole-word & category score higher than accidental substring like braided!)
            const relevanceScore = isTrendingMode ? 100 : ((inMatchedCat ? 500 : 0) + (wordHits * 300) + (subHits * 25));

            return {
                id: p.id,
                title: p.title,
                sku: skuPart || 'N/A',
                price: sale,
                originalPrice: orig,
                discountPct: discPct,
                deliveryFee: deliveryFee,
                allowOpenOnCOD: false,
                allowOpenNote: 'Standard COD par Open Parcel allowed nahi (sirf Advance Payment par possible hai)',
                hasWarranty: hasWarranty,
                warranty: warrantyText,
                stock: parseInt(p.quantity || 0, 10),
                categoryName: catName,
                colors: parseListField(p.colors),
                sizes: parseListField(p.sizes),
                description: cleanDesc(p.description),
                reviewsCount: parseInt(rev.review_count || 0, 10),
                avgRating: parseFloat(rev.avg_rating || 0),
                favorites: favMap.get(pid) || 0,
                views: parseInt(p.views || 0, 10),
                isPromoted: promotedSet.has(pid),
                isVerifiedSeller: Boolean(sup && String(sup.verified_status).toLowerCase() === 'verified'),
                sellerName: (sup && (sup.brand_name || sup.full_name)) || p.brand || 'SJ10 Store',
                sellerCity: (sup && sup.city) || '',
                sellerRating: sup ? parseFloat(sup.average_rating || 0) : 0,
                url: BASE_SITE + '/products/' + exactPath,
                _rel: relevanceScore
            };
        });

        // Sort: Relevance (Word/Category Match) -> Promoted -> Most Reviewed -> Viral (Favorites + Views) -> Discount
        enriched.sort((a, b) => {
            if (sort === 'price_low') return (b._rel !== a._rel && (b._rel >= 300 || a._rel >= 300)) ? (b._rel - a._rel) : (a.price - b.price);
            if (sort === 'price_high') return (b._rel !== a._rel && (b._rel >= 300 || a._rel >= 300)) ? (b._rel - a._rel) : (b.price - a.price);
            if (Math.abs(b._rel - a._rel) >= 150) return b._rel - a._rel;
            if (b.isPromoted !== a.isPromoted) return (b.isPromoted ? 1 : 0) - (a.isPromoted ? 1 : 0);
            if (b.reviewsCount !== a.reviewsCount) return b.reviewsCount - a.reviewsCount;
            const bViral = (b.favorites * 5) + b.views;
            const aViral = (a.favorites * 5) + a.views;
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

        const payload = { success: true, totalFound: enriched.length, searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ), products: out };
        if (redis && typeof redis.setEx === 'function') redis.setEx(cacheKey, 600, JSON.stringify(payload)).catch(() => {});
        return res.status(200).json(payload);
    } catch (err) {
        console.error('AI Search Products Error:', err.message);
        return res.status(500).json({ success: false, totalFound: 0, products: [], backendError: true });
    }
};
