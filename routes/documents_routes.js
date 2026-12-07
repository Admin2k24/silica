// Documentos emitidos por um utilizador / empresa. Leitura, todas as roles.

const express = require('express');
const { requireAuth } = require('../auth/middleware');
const documents = require('../domain/documents');

const router = express.Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
    try {
        const r = await documents.list(req.query);
        if (r && r.error) return res.status(400).json({ status: 0, msg: r.error });
        res.json({ status: 1, data: r });
    } catch (e) {
        console.error('[documents_routes] list', e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a obter os documentos.' });
    }
});

module.exports = router;
