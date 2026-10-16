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