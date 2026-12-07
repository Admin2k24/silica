// Relatorios financeiros (tesouraria). Acesso: financeiro ou superadmin.

const express = require('express');
const { requireAuth, requireRoleIn } = require('../auth/middleware');
const finance = require('../domain/finance');

const router = express.Router();
router.use(requireAuth, requireRoleIn('financeiro', 'superadmin'));

function wrap(fn) {
    return async (req, res) => {
        try {
            res.json({ status: 1, data: await fn(req) });
        } catch (e) {
            console.error('[finance_routes]', req.path, e && e.message);
            res.status(500).json({ status: 0, msg: 'Erro a obter o relatorio financeiro.' });
        }
    };
}

router.get('/inflows', wrap((req) => finance.inflows(req.query)));
router.get('/commissions', wrap((req) => finance.commissions(req.query)));
router.get('/exemptions', wrap(() => finance.exemptions()));

module.exports = router;
