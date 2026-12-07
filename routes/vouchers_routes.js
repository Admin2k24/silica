// Gestao de vouchers da carteira. Acesso: financeiro ou superadmin.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const vouchers = require('../domain/vouchers');

const router = express.Router();
router.use(requireAuth, requireRoleIn('financeiro', 'superadmin'));

function operatorOf(req) {
    return { userid: req.sadmin.userid, role: req.sadmin.role };
}

router.get('/', async (req, res) => {
    try {
        const r = await vouchers.list(req.query);
        res.json({ status: 1, data: r });
    } catch (e) {
        console.error('[vouchers_routes] list', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter os vouchers.' });
    }
});

router.post('/', async (req, res) => {
    try {
        const r = await vouchers.create(req.body || {}, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1, token: r.token, amount: r.amount } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[vouchers_routes] create', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a criar o voucher.' });
    }
});

router.post('/apply', async (req, res) => {
    try {
        const r = await vouchers.apply(req.body || {}, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[vouchers_routes] apply', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a aplicar o voucher.' });
    }
});

module.exports = router;
