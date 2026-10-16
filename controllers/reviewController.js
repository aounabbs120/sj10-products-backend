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