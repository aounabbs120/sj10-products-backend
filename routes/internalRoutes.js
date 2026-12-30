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

// ✅ ROUTE: Purge SINGLE product cache + homepage/sitemap count + Meilisearch removal when Out of Stock
router.post('/cache/purge-product', async (req, res) => {
    try {
        const redis = require('../config/redis');
        const axios = require('axios');
        const { productId, slug, sku, outOfStock = false } = req.body || {};

        const keysToDel = [
            'homepage_master_cache_v8',
            'homepage_master_cache_v9',
            'sitemap_total_count_v2',
            'sitemap_total_count_v3',
            'google_shopping_xml_master_v2'
        ];
        if (productId) keysToDel.push('product_' + String(productId).trim());
        if (slug) {
            const cleanSlug = String(slug).trim();
            keysToDel.push('product_' + cleanSlug);
            if (sku) {
                const cleanSku = String(sku).trim();
                const fullSlug = cleanSlug.toLowerCase().endsWith('-' + cleanSku.toLowerCase())
                    ? cleanSlug
                    : cleanSlug + '-' + cleanSku;
                keysToDel.push('product_' + fullSlug);
            }
        }

        if (redis && redis.isOpen && typeof redis.del === 'function') {
            await redis.del(keysToDel).catch(() => {});
        }

        // Remove from Meilisearch immediately if product went out of stock
        let meiliRemoved = false;
        if (outOfStock && productId) {
            try {
                const meiliPkg = require('meilisearch');
                const MeiliSearch = meiliPkg.Meilisearch || meiliPkg.MeiliSearch || meiliPkg.default || meiliPkg;
                const meiliClient = new MeiliSearch({
                    host: process.env.MEILI_HOST || 'http://129.159.225.126:7700',
                    apiKey: process.env.MEILI_API_KEY || 'Sj10MeiliSuperKey2026'
                });
                await meiliClient.index('products').deleteDocument(String(productId).trim());
                meiliRemoved = true;
            } catch (_) {}
        }

        // Trigger Next.js single-URL revalidation (NO full-site Cloudflare wipe!)
        let revalidated = false;
        const revSecret = process.env.MY_REVALIDATE_SECRET;
        if (revSecret && slug) {
            const cleanSlug = String(slug).trim();
            const fullSlug = (sku && !cleanSlug.toLowerCase().endsWith('-' + String(sku).trim().toLowerCase()))
                ? cleanSlug + '-' + String(sku).trim()
                : cleanSlug;
            const revUrl = 'https://www.sj10.pk/api/revalidate?path=' + encodeURIComponent('/products/' + fullSlug) + '&secret=' + encodeURIComponent(revSecret);
            await axios.get(revUrl, { timeout: 6000 }).then(() => { revalidated = true; }).catch(() => {});
        }

        return res.status(200).json({
            success: true,
            purgedKeys: keysToDel,
            meiliRemoved,
            revalidated
        });
    } catch (err) {
        return res.status(500).json({ success: false, error: err.message });
    }
});

module.exports = router;