// Validacao de depositos. Acesso: financeiro ou superadmin.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const deposits = require('../domain/deposits');

const router = express.Router();
router.use(requireAuth, requireRoleIn('financeiro', 'superadmin'));

function operatorOf(req) {
    return { userid: req.sadmin.userid, role: req.sadmin.role };
}

router.get('/', async (req, res) => {
    try {
        const r = await deposits.list(req.query);
        if (r.error) return res.status(502).json({ status: 0, msg: r.error });
        res.json({ status: 1, data: r });
    } catch (e) {
        console.error('[deposits_routes] list', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter os depositos.' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const d = await deposits.get(req.params.id);
        if (d && d.error) return res.status(502).json({ status: 0, msg: d.error });
        if (!d) return res.status(404).json({ status: 0, code: 'NOT_FOUND', msg: 'Deposito nao encontrado.' });
        res.json({ status: 1, data: d });
    } catch (e) {
        console.error('[deposits_routes] get', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter o deposito.' });
    }
});

router.get('/:id/comprovativo', async (req, res) => {
    try {
        const c = await deposits.comprovativo(req.params.id);
        if (!c) return res.status(404).json({ status: 0, msg: 'Sem comprovativo.' });
        res.setHeader('Content-Type', c.contentType);
        res.setHeader('Content-Disposition', 'inline; filename="' + c.filename + '"');
        res.sendFile(c.fullPath);
    } catch (e) {
        console.error('[deposits_routes] comprovativo', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter o comprovativo.' });
    }
});

router.post('/:id/approve', async (req, res) => {
    try {
        const r = await deposits.approve(req.params.id, req.body || {}, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[deposits_routes] approve', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a aprovar o deposito.' });
    }
});

router.post('/:id/reject', async (req, res) => {
    try {
        const r = await deposits.reject(req.params.id, (req.body && req.body.reason), operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[deposits_routes] reject', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a rejeitar o deposito.' });
    }
});

module.exports = router;
