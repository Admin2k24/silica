// Sessao assistida ("entrar como"). Acesso: operacoes ou superadmin.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const impersonation = require('../domain/impersonation');

const router = express.Router();
router.use(requireAuth, requireRoleIn('operacoes', 'superadmin'));

function operatorOf(req) {
    return {
        userid: req.sadmin.userid, role: req.sadmin.role,
        userfullname: req.sadmin.userfullname, email: req.sadmin.email
    };
}

router.get('/active', async (req, res) => {
    try {
        res.json({ status: 1, data: await impersonation.active(req.query.userid) });
    } catch (e) {
        console.error('[impersonation_routes] active', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter as sessoes assistidas.' });
    }
});

router.post('/request', async (req, res) => {
    try {
        const r = await impersonation.request(req.body && req.body.userid, req.body && req.body.reason, operatorOf(req), clientIp(req));
        res.json(r.ok
            ? { status: 1, requestId: r.requestId, emailMask: r.emailMask, emailSent: r.emailSent, expiresInMin: r.expiresInMin }
            : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[impersonation_routes] request', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a pedir o consentimento.' });
    }
});

router.post('/confirm', async (req, res) => {
    try {
        const r = await impersonation.confirm(req.body && req.body.requestId, req.body && req.body.code, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1, url: r.url, expiresInMin: r.expiresInMin } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[impersonation_routes] confirm', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a confirmar a sessao assistida.' });
    }
});

router.post('/end', async (req, res) => {
    try {
        const r = await impersonation.end(req.body && req.body.userid, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1, ended: r.ended } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[impersonation_routes] end', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a terminar a sessao assistida.' });
    }
});

module.exports = router;
