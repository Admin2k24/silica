// Relatorios operacionais (resultados diarios, promotores). Qualquer operador.

const express = require('express');
const { requireAuth } = require('../auth/middleware');
const operations = require('../domain/operations');

const router = express.Router();
router.use(requireAuth);

function wrap(fn) {
    return async (req, res) => {
        try {
            const data = await fn(req);
            if (data && data.error) return res.status(502).json({ status: 0, msg: data.error });
            res.json({ status: 1, data: data });
        } catch (e) {
            console.error('[operations_routes]', req.path, e && e.message);
            res.status(500).json({ status: 0, msg: 'Erro a obter o relatorio.' });
        }
    };
}

router.get('/results', wrap((req) => operations.dailyResults(req.query)));
router.get('/promoters', wrap((req) => operations.promoters(req.query)));

module.exports = router;
