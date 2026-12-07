const express = require('express');
const { query } = require('../db/pool');
const sexpressAdmin = require('../sexpress_admin_client');

const router = express.Router();

// GET /admin/api/health -- verifica processo, BD e ligacao as rotas /admin/v1.
router.get('/health', async (req, res) => {
    const out = { status: 1, service: 'sadminserver', ts: new Date().toISOString(), checks: {} };

    try {
        await query('SELECT 1 AS ok;');
        out.checks.db = 'ok';
    } catch (e) {
        out.status = 0;
        out.checks.db = 'erro: ' + (e && e.code || e && e.message || 'desconhecido');
    }

    try {
        const r = await sexpressAdmin.health();
        out.checks.sexpressAdminRoutes = (r.httpStatus === 200 && r.body && r.body.status === 1)
            ? 'ok'
            : ('resposta inesperada (' + r.httpStatus + ')');
        if (out.checks.sexpressAdminRoutes !== 'ok') out.status = 0;
    } catch (e) {
        out.status = 0;
        out.checks.sexpressAdminRoutes = 'erro: ' + (e && e.message || 'sem ligacao');
    }

    res.status(out.status === 1 ? 200 : 503).json(out);
});

module.exports = router;
