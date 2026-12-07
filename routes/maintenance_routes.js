// Interruptores de manutencao. So superadmin.

const express = require('express');
const { requireAuth, requireRole, clientIp } = require('../auth/middleware');
const maintenance = require('../domain/maintenance');

const router = express.Router();
router.use(requireAuth, requireRole('superadmin'));

router.get('/', async (req, res) => {
    try {
        res.json({ status: 1, data: await maintenance.list() });
    } catch (e) {
        console.error('[maintenance_routes] list', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter os interruptores.' });
    }
});

router.post('/', async (req, res) => {
    const operator = { userid: req.sadmin.userid, role: req.sadmin.role };
    const b = req.body || {};
    try {
        const r = await maintenance.set(b.scope, b, operator, clientIp(req));
        if (!r.ok) return res.json({ status: 0, msg: r.msg });
        res.json({ status: 1, data: r });
    } catch (e) {
        console.error('[maintenance_routes] set', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a guardar o interruptor.' });
    }
});

module.exports = router;
