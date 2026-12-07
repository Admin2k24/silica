// Rate-limit minimo em memoria (Fase 0, um so processo).
// Uso: app.post('/x', rateLimit({ windowMs, max, key }), handler)

function rateLimit({ windowMs = 15 * 60 * 1000, max = 10, key } = {}) {
    const hits = new Map(); // key -> [timestamps]
    const keyFn = key || ((req) => (req.socket && req.socket.remoteAddress) || 'unknown');

    return function (req, res, next) {
        const k = keyFn(req);
        const now = Date.now();
        const arr = (hits.get(k) || []).filter((t) => now - t < windowMs);
        arr.push(now);
        hits.set(k, arr);
        if (arr.length > max) {
            return res.status(429).json({ status: 0, code: 'RATE_LIMITED', msg: 'Demasiados pedidos. Tente novamente mais tarde.' });
        }
        next();
    };
}

module.exports = { rateLimit };
