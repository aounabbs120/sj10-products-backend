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

        const cacheKey = 'ai_prod_v7_' + [rawQ, coreStr, genderNorm, minP, maxP, sort, maxItems].join('_').toLowerCase().replace(/[^a-z0-9_]+/g, '_');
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
                db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND COALESCE(quantity, 0) > 0 AND COALESCE(is_deleted, 0) = 0 ORDER BY views DESC LIMIT 80").then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => [])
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
                    ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND COALESCE(quantity, 0) > 0 AND COALESCE(is_deleted, 0) = 0 AND category_id = ANY($1::text[]) ORDER BY views DESC LIMIT 80", [catIdsArr]).then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => [])
                    : Promise.resolve([]),
                // FIXED: Both \m AND \M word boundaries so 'bra' NEVER matches 'braided'!
                (db.oracle && coreTokens.length > 0)
                    ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND COALESCE(quantity, 0) > 0 AND COALESCE(is_deleted, 0) = 0 AND (" + coreTokens.map((_, i) => 'title ~* $' + (i + 1)).join(' OR ') + ') LIMIT 80', coreTokens.map((t) => toPgWordRegex(t))).then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => [])
                    : Promise.resolve([])
            ]);
            candidateIds = [...new Set([...cCore, ...pgCore, ...mCore])];

            if (candidateIds.length < 5 && (altList.length > 0 || altCatIds.size > 0)) {
                const altCatArr = Array.from(altCatIds);
                const [mAlt, cAlt] = await Promise.all([
                    altList.length > 0 ? meiliClient.index('products').search(altList.slice(0, 3).join(' '), { limit: 80, attributesToRetrieve: ['id'] }).then((r) => (r.hits || []).map((h) => String(h.id).trim())).catch(() => []) : Promise.resolve([]),
                    (altCatArr.length > 0 && db.oracle) ? db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND COALESCE(quantity, 0) > 0 AND COALESCE(is_deleted, 0) = 0 AND category_id = ANY($1::text[]) ORDER BY views DESC LIMIT 60", [altCatArr]).then((r) => (r.rows || []).map((x) => String(x.id).trim())).catch(() => []) : Promise.resolve([])
                ]);
                candidateIds = [...new Set([...candidateIds, ...cAlt, ...mAlt])];
            }
        }

        const uniqueIds = [...new Set(candidateIds)].slice(0, 160);
        if (uniqueIds.length === 0) return res.status(200).json({ success: true, totalFound: 0, isRelatedFallback: false, products: [], searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ) });

        const placeholders = uniqueIds.map((_, i) => '$' + (i + 1)).join(',');
        const pRes = await db.oracle.query(
            "SELECT id, title, slug, sku, price, discounted_price, quantity, status, views, supplier_id, category_id, warranty_type, warranty_details, package_information, description, colors, sizes, brand FROM products WHERE id IN (" + placeholders + ") AND status = 'in_stock' AND COALESCE(quantity, 0) > 0 AND COALESCE(is_deleted, 0) = 0",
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

        // Drop any item that has variant rows where none are in stock
        if (out.length > 0 && db.oracle) {
            try {
                const chkIds = out.map((x) => x.id);
                const cp = chkIds.map((_, i) => ' searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(coreStr || rawQ), products: out };
        if (redis && typeof redis.setEx === 'function') redis.setEx(cacheKey, 600, JSON.stringify(payload)).catch(() => {});
        return res.status(200).json(payload);
    } catch (err) {
        console.error('AI Search Products Error:', err.message);
        return res.status(500).json({ success: false, totalFound: 0, products: [], backendError: true });
    }
};
 + (i + 1)).join(',');
                const vr = await db.oracle.query('SELECT product_id, MAX(COALESCE(stock, 0)) AS ms FROM variants WHERE product_id IN (' + cp + ') GROUP BY product_id', chkIds);
                const deadSet = new Set((vr.rows || []).filter((r) => parseInt(r.ms || 0, 10) <= 0).map((r) => String(r.product_id)));
                if (deadSet.size > 0) {
                    const filtered = out.filter((x) => !deadSet.has(String(x.id)));
                    out.length = 0;
                    out.push(...filtered);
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
