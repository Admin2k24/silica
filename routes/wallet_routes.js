// Carteira de um utilizador -- leitura para todas as roles; o estorno de
// comissao (escrita, dinheiro) fica so para financeiro/superadmin.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const wallet = require('../domain/wallet');

const router = express.Router();
router.use(requireAuth);

function operatorOf(req) {
    return { userid: req.sadmin.userid, role: req.sadmin.role };
}

function section(fn) {
    return async (req, res) => {
        try {
            const uid = req.params.userid;
            if (!/^\d+$/.test(String(uid))) {
                return res.status(400).json({ status: 0, msg: 'ID de utilizador inválido.' });
            }
            const r = await fn(uid, req.query);
            if (r && r.error) return res.status(502).json({ status: 0, msg: r.error });
            res.json({ status: 1, data: r });
        } catch (e) {
            console.error('[wallet_routes]', req.path, e && e.message);
            res.status(500).json({ status: 0, msg: 'Erro a obter a carteira.' });
        }
    };
}

router.get('/:userid/overview', section((uid) => wallet.overview(uid)));
router.get('/:userid/movements', section((uid, q) => wallet.movements(uid, q)));
router.get('/:userid/payments', section((uid, q) => wallet.payments(uid, q)));
router.get('/:userid/deposits', section((uid, q) => wallet.deposits(uid, q)));

router.post('/:userid/payments/reverse', requireRoleIn('financeiro', 'superadmin'), async (req, res) => {
    try {
        const uid = req.params.userid;
        if (!/^\d+$/.test(String(uid))) {
            return res.status(400).json({ status: 0, msg: 'ID de utilizador inválido.' });
        }
        const body = req.body || {};
        const r = await wallet.reverseCommission(uid, body.transitionnumber, body.reason, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1 } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[wallet_routes] reverse', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a estornar a comissão.' });
    }
});

module.exports = router;
