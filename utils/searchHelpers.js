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
