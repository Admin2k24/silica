// Revisao humana de comprovativos do Silica Omnes. Acesso: financeiro ou superadmin.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const omnesProofs = require('../domain/omnesProofs');

const router = express.Router();
router.use(requireAuth, requireRoleIn('financeiro', 'superadmin'));

function operatorOf(req) {
    return { userid: req.sadmin.userid, role: req.sadmin.role };
}

router.get('/', async (req, res) => {
    try {
        const r = await omnesProofs.list(req.query);
        if (r.error) return res.status(502).json({ status: 0, msg: r.error });
        res.json({ status: 1, data: r });
    } catch (e) {
        console.error('[omnesProofs_routes] list', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter os comprovativos.' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const p = await omnesProofs.get(req.params.id);
        if (p && p.error) return res.status(502).json({ status: 0, msg: p.error });
        res.json({ status: 1, data: p });
    } catch (e) {
        console.error('[omnesProofs_routes] get', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter o comprovativo.' });
    }
});

router.post('/:id/approve', async (req, res) => {
    try {
        const r = await omnesProofs.approve(req.params.id, (req.body && req.body.note), operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[omnesProofs_routes] approve', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a aprovar o comprovativo.' });
    }
});

router.post('/:id/reject', async (req, res) => {
    try {
        const r = await omnesProofs.reject(req.params.id, (req.body && req.body.note), operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[omnesProofs_routes] reject', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a rejeitar o comprovativo.' });
    }
});

module.exports = router;
