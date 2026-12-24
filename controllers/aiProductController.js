const db = require('../config/database');
const redis = require('../config/redis');
const meiliPkg = require('meilisearch');
const MeiliSearch = meiliPkg.Meilisearch || meiliPkg.MeiliSearch || meiliPkg.default || meiliPkg;

const meiliClient = new MeiliSearch({
    host: process.env.MEILI_HOST || 'http://129.159.225.126:7700',
    apiKey: process.env.MEILI_API_KEY || 'Sj10MeiliSuperKey2026'
});

const BASE_SITE = 'https://www.sj10.pk';

exports.aiSearchProducts = async (req, res) => {
    try {
        const { query = '', minPrice = 0, maxPrice = 0, sort = 'viral', limit = 7 } = req.body || {};
        const rawQ = String(query || '').trim();
        const maxItems = Math.min(7, Math.max(1, parseInt(limit, 10) || 7));
        const minP = Math.max(0, parseFloat(minPrice) || 0);
        const maxP = Math.max(0, parseFloat(maxPrice) || 0);

        if (!rawQ) {
            return res.status(200).json({ success: true, totalFound: 0, products: [], searchUrl: BASE_SITE + '/explore' });
        }

        const cacheKey = 'ai_prod_v1_' + rawQ.toLowerCase().replace(/[^a-z0-9]+/g, '_') + '_' + minP + '_' + maxP + '_' + sort + '_' + maxItems;
        if (redis && typeof redis.get === 'function') {
            try {
                const cached = await redis.get(cacheKey);
                if (cached) return res.status(200).json(JSON.parse(cached));
            } catch (_) {}
        }

        let candidateIds = [];
        const promotedSet = new Set();

        const pPromoted = db.inventory
            ? db.inventory.query("SELECT product_id FROM promoted_products WHERE payment_status IN ('paid','approved','active','verification_pending')")
                .then(([rows]) => (rows || []).forEach(r => promotedSet.add(String(r.product_id || '').trim().toLowerCase())))
                .catch(() => {})
            : Promise.resolve();

        const strippedTrendQ = rawQ.toLowerCase().replace(/\b(trending|viral|popular|best|selling|bestselling|top|rated|ranking|rank|hot|famous|products?|items?|things?|cheez|cheezein|sj10|par|mein|dikhao)\b/g, ' ').replace(/\s+/g, ' ').trim();
        const isTrendingMode = strippedTrendQ.length < 2 && /\b(trending|viral|popular|best|selling|bestselling|top|rank|hot|famous)\b/i.test(rawQ);
        const pSearch = (async () => {
            if (isTrendingMode && db.oracle) {
                // REAL GLOBAL TRENDING: Promoted + Most Reviewed + Highest Views (NOT literal title word 'trending'!)
                const [revTop, viewTop, promoTop] = await Promise.all([
                    db.reviews ? db.reviews.query("SELECT product_id FROM product_ratings ORDER BY review_count DESC LIMIT 60").then(([r]) => (r || []).map(x => String(x.product_id || '').trim().toLowerCase())).catch(() => []) : Promise.resolve([]),
                    db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' ORDER BY views DESC LIMIT 80").then(r => (r.rows || []).map(x => String(x.id).trim().toLowerCase())).catch(() => []),
                    db.inventory ? db.inventory.query("SELECT product_id FROM promoted_products WHERE payment_status IN ('paid','approved','active','verification_pending') LIMIT 60").then(([r]) => (r || []).map(x => String(x.product_id || '').trim().toLowerCase())).catch(() => []) : Promise.resolve([])
                ]);
                candidateIds = [...new Set([...promoTop, ...revTop, ...viewTop])].filter(Boolean).slice(0, 150);
                return;
            }
            try {
                const resMeili = await meiliClient.index('products').search(rawQ, { limit: 150, attributesToRetrieve: ['id'] });
                candidateIds = (resMeili.hits || []).map(h => String(h.id).trim().toLowerCase());
            } catch (_) {}
            if (candidateIds.length === 0 && db.oracle) {
                const tokens = rawQ.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(t => t.length >= 2);
                if (tokens.length > 0) {
                    const conds = tokens.map((_, i) => '(LOWER(title) ILIKE $' + (i + 1) + ' OR LOWER(sku) ILIKE $' + (i + 1) + ')').join(' OR ');
                    const params = tokens.map(t => '%' + t + '%');
                    const pgRes = await db.oracle.query("SELECT id FROM products WHERE status = 'in_stock' AND (" + conds + ") LIMIT 120", params).catch(() => ({ rows: [] }));
                    candidateIds = (pgRes.rows || []).map(r => String(r.id).trim().toLowerCase());
                }
            }
        })();

        await Promise.all([pPromoted, pSearch]);

        const uniqueIds = [...new Set(candidateIds)].slice(0, 150);
        if (uniqueIds.length === 0) {
            return res.status(200).json({ success: true, totalFound: 0, products: [], searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ) });
        }

        const placeholders = uniqueIds.map((_, i) => '$' + (i + 1)).join(',');
        const pRes = await db.oracle.query(
            "SELECT id, title, slug, sku, price, discounted_price, quantity, status, views, supplier_id, warranty_type, warranty_details, brand FROM products WHERE id IN (" + placeholders + ") AND status = 'in_stock'",
            uniqueIds
        );
        let rows = pRes.rows || [];

        if (minP > 0 || maxP > 0) {
            rows = rows.filter(p => {
                const sp = parseFloat(p.discounted_price || p.price || 0);
                if (minP > 0 && sp < minP) return false;
                if (maxP > 0 && sp > maxP) return false;
                return true;
            });
        }

        if (rows.length === 0) {
            return res.status(200).json({ success: true, totalFound: 0, products: [], searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ) });
        }

        const pIdsNorm = rows.map(r => String(r.id).trim().toLowerCase());
        const supIds = [...new Set(rows.map(r => String(r.supplier_id || '').trim()).filter(Boolean))];
        const reviewMap = new Map();
        const favMap = new Map();
        const supMap = new Map();

        await Promise.all([
            db.reviews ? db.reviews.query('SELECT LOWER(TRIM(product_id)) AS pid, avg_rating, review_count FROM product_ratings WHERE LOWER(TRIM(product_id)) IN (?)', [pIdsNorm])
                .then(([r]) => (r || []).forEach(x => reviewMap.set(String(x.pid), x))).catch(() => {}) : Promise.resolve(),
            (db.db_social || db.social) ? (db.db_social || db.social).query('SELECT LOWER(TRIM(product_id)) AS pid, COUNT(*) AS c FROM product_favorites WHERE LOWER(TRIM(product_id)) IN (?) GROUP BY product_id', [pIdsNorm])
                .then(([f]) => (f || []).forEach(x => favMap.set(String(x.pid), parseInt(x.c || 0, 10)))).catch(() => {}) : Promise.resolve(),
            (db.suppliers && supIds.length > 0) ? db.suppliers.query('SELECT id, brand_name, verified_status, city FROM suppliers WHERE id IN (?)', [supIds])
                .then(([s]) => (s || []).forEach(x => supMap.set(String(x.id).trim(), x))).catch(() => {}) : Promise.resolve()
        ]);

        const qTokens = rawQ.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(t => t.length >= 2);
        const enriched = rows.map(p => {
            const pid = String(p.id).trim().toLowerCase();
            const rev = reviewMap.get(pid) || { avg_rating: 0, review_count: 0 };
            const sup = supMap.get(String(p.supplier_id || '').trim()) || null;
            const orig = Math.round(parseFloat(p.price || 0));
            const sale = Math.round(parseFloat(p.discounted_price || p.price || 0));
            const discPct = orig > sale && orig > 0 ? Math.round(((orig - sale) / orig) * 100) : 0;
            const titleLower = String(p.title || '').toLowerCase();
            let matchHits = 0;
            for (const tk of qTokens) if (titleLower.includes(tk)) matchHits++;
            const fullMatch = isTrendingMode || qTokens.length <= 1 || matchHits >= qTokens.length;
            const slugPart = String(p.slug || '').trim();
            const skuPart = String(p.sku || '').trim();
            const exactPath = (skuPart && !slugPart.endsWith(skuPart)) ? (slugPart + '-' + skuPart) : slugPart;

            return {
                id: p.id,
                title: p.title,
                sku: skuPart || 'N/A',
                price: sale,
                originalPrice: orig,
                discountPct: discPct,
                stock: parseInt(p.quantity || 0, 10),
                reviewsCount: parseInt(rev.review_count || 0, 10),
                avgRating: parseFloat(rev.avg_rating || 0),
                favorites: favMap.get(pid) || 0,
                views: parseInt(p.views || 0, 10),
                isPromoted: promotedSet.has(pid),
                isVerifiedSeller: Boolean(sup && String(sup.verified_status).toLowerCase() === 'verified'),
                sellerName: (sup && sup.brand_name) || p.brand || 'SJ10 Store',
                sellerCity: (sup && sup.city) || '',
                warranty: p.warranty_details || p.warranty_type || 'Standard',
                url: BASE_SITE + '/products/' + exactPath,
                _fullMatch: fullMatch,
                _matchHits: matchHits
            };
        });

        enriched.sort((a, b) => {
            if (sort === 'price_low') return a.price - b.price;
            if (sort === 'price_high') return b.price - a.price;
            if (b._fullMatch !== a._fullMatch) return (b._fullMatch ? 1 : 0) - (a._fullMatch ? 1 : 0);
            if (b._matchHits !== a._matchHits) return b._matchHits - a._matchHits;
            if (b.isPromoted !== a.isPromoted) return (b.isPromoted ? 1 : 0) - (a.isPromoted ? 1 : 0);
            if (b.reviewsCount !== a.reviewsCount) return b.reviewsCount - a.reviewsCount;
            if (b.discountPct !== a.discountPct) return b.discountPct - a.discountPct;
            if (b.favorites !== a.favorites) return b.favorites - a.favorites;
            return b.views - a.views;
        });

        const payload = {
            success: true,
            totalFound: enriched.length,
            searchUrl: BASE_SITE + '/search?q=' + encodeURIComponent(rawQ),
            products: (() => {
                const seenTitlesMap = new Set();
                const out = [];
                for (const item of enriched) {
                    const key = String(item.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 45) + '_' + item.price;
                    if (seenTitlesMap.has(key)) continue;
                    seenTitlesMap.add(key);
                    const { _fullMatch, _matchHits, ...clean } = item;
                    out.push(clean);
                    if (out.length >= maxItems) break;
                }
                return out;
            })()
        };

        if (redis && typeof redis.setEx === 'function') {
            redis.setEx(cacheKey, 600, JSON.stringify(payload)).catch(() => {});
        }
        return res.status(200).json(payload);
    } catch (err) {
        console.error('AI Search Products Error:', err.message);
        return res.status(500).json({ success: false, totalFound: 0, products: [] });
    }
};
