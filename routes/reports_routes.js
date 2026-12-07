// Relatorios de negocio -- so leitura. Qualquer operador autenticado.

const express = require('express');
const { requireAuth } = require('../auth/middleware');
const reports = require('../domain/reports');

const router = express.Router();
router.use(requireAuth);

function wrap(fn) {
    return async (req, res) => {
        try {
            res.json({ status: 1, data: await fn(req) });
        } catch (e) {
            console.error('[reports_routes]', req.path, e && e.message);
            res.status(500).json({ status: 0, msg: 'Erro a obter os relatorios.' });
        }
    };
}

router.get('/overview', wrap((req) => reports.overview(req.query)));
router.get('/companies', wrap((req) => reports.companiesBySegment(req.query.segment)));
router.get('/top', wrap((req) => reports.topCompanies(req.query)));

module.exports = router;
