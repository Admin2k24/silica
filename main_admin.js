// sadminserver -- backend + frontend do Portal de Administracao Silica Express.
//
// Um so processo Node (porta 25360) serve TUDO: a SPA estatica (a pasta admin/)
// e a API em /admin/api. Sem Apache, sem reverse-proxy, sem CORS -- a SPA e a
// API estao na mesma origem.

const express = require('express');
const path = require('path');

const config = require('./config');
const authRoutes = require('./routes/auth_routes');
const healthRoutes = require('./routes/health_routes');
const dataRoutes = require('./routes/data_routes');
const rolesRoutes = require('./routes/roles_routes');
const maintenanceRoutes = require('./routes/maintenance_routes');
const depositsRoutes = require('./routes/deposits_routes');
const vouchersRoutes = require('./routes/vouchers_routes');
const documentsRoutes = require('./routes/documents_routes');
const walletRoutes = require('./routes/wallet_routes');
const omnesProofsRoutes = require('./routes/omnesProofs_routes');
const accountsRoutes = require('./routes/accounts_routes');
const impersonationRoutes = require('./routes/impersonation_routes');
const reportsRoutes = require('./routes/reports_routes');
const financeRoutes = require('./routes/finance_routes');
const operationsRoutes = require('./routes/operations_routes');
const communicationsRoutes = require('./routes/communications_routes');
const adsRoutes = require('./routes/ads_routes');

// A SPA vive um nivel acima (admin/), a par desta pasta (admin/sadminserver/).
const SPA_DIR = path.join(__dirname, '..');

const app = express();

app.disable('x-powered-by');

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

// Cabecalhos de seguranca minimos.
app.use((req, res, next) => {
    // O comprovativo do deposito (PDF/imagem) e mostrado num <iframe> pela
    // propria SPA, na mesma origem. 'DENY' bloquearia isso e o browser mostra
    // "recusou estabelecer ligacao" -> nessa rota (e so nessa) usa-se SAMEORIGIN.
    const framableComprovativo = /^\/admin\/api\/deposits\/[^/]+\/comprovativo\/?$/.test(req.path);
    res.setHeader('X-Frame-Options', framableComprovativo ? 'SAMEORIGIN' : 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    if (req.path.startsWith('/admin/api')) res.setHeader('Cache-Control', 'no-store');
    next();
});

// Log simples de pedidos (sem corpo).
app.use((req, res, next) => {
    const t = Date.now();
    res.on('finish', () => {
        console.log('[' + new Date().toISOString() + '] ' + req.method + ' ' + req.originalUrl
            + ' -> ' + res.statusCode + ' (' + (Date.now() - t) + 'ms)');
    });
    next();
});

// Nada da pasta do backend (sadminserver/) nem dotfiles e servido como estatico.
app.use((req, res, next) => {
    if (/^\/sadminserver(\/|$)/i.test(req.path) || /\/\.[^/]/.test(req.path)) {
        return res.status(404).json({ status: 0, code: 'NOT_FOUND', msg: 'Rota inexistente.' });
    }
    next();
});

// --- API ---
app.use('/admin/api', healthRoutes);
app.use('/admin/api/auth', authRoutes);
app.use('/admin/api/roles', rolesRoutes);
app.use('/admin/api/maintenance', maintenanceRoutes);
app.use('/admin/api/deposits', depositsRoutes);
app.use('/admin/api/vouchers', vouchersRoutes);
app.use('/admin/api/documents', documentsRoutes);
app.use('/admin/api/wallet', walletRoutes);
app.use('/admin/api/omnes', omnesProofsRoutes);
app.use('/admin/api/accounts', accountsRoutes);
app.use('/admin/api/impersonation', impersonationRoutes);
app.use('/admin/api/reports', reportsRoutes);
app.use('/admin/api/finance', financeRoutes);
app.use('/admin/api/operations', operationsRoutes);
app.use('/admin/api/communications', communicationsRoutes);
app.use('/admin/api/ads', adsRoutes);
app.use('/admin/api', dataRoutes);
app.use('/admin/api', (req, res) => {
    res.status(404).json({ status: 0, code: 'NOT_FOUND', msg: 'Rota inexistente.' });
});

// --- SPA estatica ---
app.use(express.static(SPA_DIR, { index: 'index.html', dotfiles: 'deny', extensions: ['html'] }));

// Fallback da SPA: qualquer GET que nao seja ficheiro devolve o index.
app.get('*', (req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(SPA_DIR, 'index.html'));
});

app.use((req, res) => {
    res.status(404).json({ status: 0, code: 'NOT_FOUND', msg: 'Rota inexistente.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
    console.error('[erro]', err && err.stack || err);
    if (!res.headersSent) {
        res.status(500).json({ status: 0, code: 'SERVER_ERROR', msg: 'Erro interno.' });
    }
});

app.listen(config.port, config.bindHost, () => {
    console.log('sadminserver a ouvir em http://' + config.bindHost + ':' + config.port + '  (env=' + (config.isProd ? 'prod' : 'dev') + ')');
    console.log('  SPA         : ' + SPA_DIR);
    console.log('  central     : ' + config.centralLoginUrl);
    console.log('  rotas/admin : ' + config.sexpressAdminUrl);
});
