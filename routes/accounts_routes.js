// Suspender / reactivar contas. Acesso: operacoes ou superadmin.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const accounts = require('../domain/accounts');

const router = express.Router();
router.use(requireAuth, requireRoleIn('operacoes', 'superadmin'));

function operatorOf(req) {
    return { userid: req.sadmin.userid, role: req.sadmin.role };
}

router.get('/:userid/status', async (req, res) => {
    try {
        const s = await accounts.status(req.params.userid);
        if (!s) return res.status(404).json({ status: 0, code: 'NOT_FOUND', msg: 'Conta nao encontrada.' });
        res.json({ status: 1, data: s });
    } catch (e) {
        console.error('[accounts_routes] status', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter o estado da conta.' });
    }
});

router.post('/:userid/suspend', async (req, res) => {
    try {
        const r = await accounts.suspend(req.params.userid, req.body && req.body.reason, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[accounts_routes] suspend', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a suspender a conta.' });
    }
});

router.post('/:userid/reactivate', async (req, res) => {
    try {
        const r = await accounts.reactivate(req.params.userid, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[accounts_routes] reactivate', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a reactivar a conta.' });
    }
});

module.exports = router;
