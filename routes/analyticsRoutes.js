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
