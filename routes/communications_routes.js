// Comunicacoes (Fase 4). Leitura: qualquer operador. Envio de aviso: superadmin.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const communications = require('../domain/communications');

const router = express.Router();
router.use(requireAuth);

function operatorOf(req) {
    return { userid: req.sadmin.userid, role: req.sadmin.role };
}

router.get('/activity', async (req, res) => {
    try {
        res.json({ status: 1, data: await communications.activity(req.query) });
    } catch (e) {
        console.error('[communications_routes] activity', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter a actividade de comunicacoes.' });
    }
});

router.get('/optouts', async (req, res) => {
    try {
        res.json({ status: 1, data: await communications.optOuts(req.query) });
    } catch (e) {
        console.error('[communications_routes] optouts', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter os descadastros.' });
    }
});

router.get('/broadcast-history', async (req, res) => {
    try {
        res.json({ status: 1, data: { rows: await communications.broadcastHistory() } });
    } catch (e) {
        console.error('[communications_routes] broadcast-history', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter o historico de avisos.' });
    }
});

router.post('/broadcast', requireRoleIn('superadmin'), async (req, res) => {
    try {
        const r = await communications.broadcast(req.body || {}, operatorOf(req), clientIp(req));
        res.json(r.ok ? { status: 1, code: r.code } : { status: 0, msg: r.msg });
    } catch (e) {
        console.error('[communications_routes] broadcast', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a enviar o aviso.' });
    }
});

module.exports = router;
