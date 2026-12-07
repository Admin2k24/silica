// Gestao de papeis locais. Acesso so a quem tem p2003 ou p2004 no central.

const express = require('express');
const { requireAuth, requirePerm, clientIp } = require('../auth/middleware');
const roles = require('../domain/roles');

const router = express.Router();
router.use(requireAuth, requirePerm('p2003', 'p2004'));

router.get('/', async (req, res) => {
    try {
        res.json({ status: 1, data: await roles.listTeam() });
    } catch (e) {
        console.error('[roles_routes] list', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter os papeis.' });
    }
});

router.post('/', async (req, res) => {
    const operator = { userid: req.sadmin.userid, role: req.sadmin.role };
    try {
        const r = await roles.assign(req.body && req.body.userid, req.body && req.body.role, operator, clientIp(req));
        if (!r.ok) return res.json({ status: 0, msg: r.msg });
        res.json({ status: 1, data: r });
    } catch (e) {
        console.error('[roles_routes] assign', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a atribuir o papel.' });
    }
});

router.delete('/:userid', async (req, res) => {
    const operator = { userid: req.sadmin.userid, role: req.sadmin.role };
    try {
        const r = await roles.clear(req.params.userid, operator, clientIp(req));
        if (!r.ok) return res.json({ status: 0, msg: r.msg });
        res.json({ status: 1, data: r });
    } catch (e) {
        console.error('[roles_routes] clear', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a remover o papel.' });
    }
});

module.exports = router;
