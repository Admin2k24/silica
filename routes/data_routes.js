// Rotas de leitura (Fase 1). Todas atras de requireAuth. Zero escrita.

const express = require('express');
const { requireAuth } = require('../auth/middleware');

const dashboard = require('../domain/dashboard');
const companies = require('../domain/companies');
const users = require('../domain/users');
const account360 = require('../domain/account360');
const audit = require('../domain/audit');

const router = express.Router();
router.use(requireAuth);

function wrap(fn) {
    return async (req, res) => {
        try {
            const data = await fn(req);
            if (data === null) return res.status(404).json({ status: 0, code: 'NOT_FOUND', msg: 'Nao encontrado.' });
            res.json({ status: 1, data });
        } catch (e) {
            console.error('[data_routes]', req.path, e && e.message);
            res.status(500).json({ status: 0, code: 'QUERY_ERROR', msg: 'Erro a obter os dados.' });
        }
    };
}

router.get('/dashboard', wrap(() => dashboard.getOverview()));

router.get('/companies', wrap((req) => companies.list(req.query)));
router.get('/companies/:id', wrap((req) => companies.get(req.params.id)));

router.get('/users', wrap((req) => users.list(req.query)));
router.get('/users/:id', wrap((req) => users.get(req.params.id)));

router.get('/account360/:companyid', wrap((req) => account360.get(req.params.companyid)));

router.get('/audit', wrap((req) => audit.list(req.query)));
router.get('/audit-actions', wrap(() => audit.actions()));

module.exports = router;
