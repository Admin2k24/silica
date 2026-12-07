// Cliente das rotas /admin/v1 do sexpressserver (irmao do internal_router).
// Servidor-a-servidor, na mesma maquina. Envia sempre o segredo partilhado e
// a identidade do operador ja resolvida.

const config = require('./config');

const TIMEOUT_MS = 20000;

function headers(operator) {
    const h = { 'x-admin-secret': config.adminSharedSecret };
    if (operator) {
        h['x-admin-operator'] = String(operator.userid || '');
        h['x-admin-role'] = String(operator.role || '');
    }
    return h;
}

async function health() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(config.sexpressAdminUrl + '/health', {
            method: 'GET',
            headers: headers(),
            signal: ctrl.signal
        });
        const text = await res.text();
        let json;
        try { json = JSON.parse(text); } catch (e) { json = { status: 0, raw: text.slice(0, 200) }; }
        return { httpStatus: res.status, body: json };
    } finally {
        clearTimeout(timer);
    }
}

// Envia um e-mail pelo gateway do sexpressserver (segundo factor).
async function sendMail(to, subject, html, operator) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(config.sexpressAdminUrl + '/sendmail', {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/json' }, headers(operator)),
            body: JSON.stringify({ to: to, subject: subject, html: html }),
            signal: ctrl.signal
        });
        const text = await res.text();
        try { return JSON.parse(text); } catch (e) { return { status: 0, msg: text.slice(0, 200) }; }
    } finally {
        clearTimeout(timer);
    }
}

// Sinaliza o sexpressserver para recarregar os interruptores de manutencao.
async function reloadMaintenance() {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(config.sexpressAdminUrl + '/maintenance/reload', {
            method: 'POST',
            headers: headers(),
            signal: ctrl.signal
        });
        const text = await res.text();
        try { return JSON.parse(text); } catch (e) { return { status: 0 }; }
    } finally {
        clearTimeout(timer);
    }
}

// callAction: POST /admin/v1/<module> com { action, filterInfo }.
// Reservado para as fases seguintes -- na Fase 0 nada chama isto.
async function callAction(modulePath, action, filterInfo, operator) {
    const body = new URLSearchParams();
    body.set('action', action);
    body.set('filterInfo', JSON.stringify(filterInfo || {}));

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
        const res = await fetch(config.sexpressAdminUrl + '/' + modulePath, {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, headers(operator)),
            body: body.toString(),
            signal: ctrl.signal
        });
        const text = await res.text();
        try { return JSON.parse(text); } catch (e) { return { status: 0, msg: 'Resposta nao-JSON de /admin/v1.', raw: text.slice(0, 300) }; }
    } finally {
        clearTimeout(timer);
    }
}

// Envia o ficheiro de imagem de um anuncio (corpo em bruto, nao JSON) para
// POST /admin/v1/ads/media. O sexpressserver descodifica, redimensiona e
// grava em repository/ads/; devolve { status, mediafile, width, height, bytes }.
async function uploadAdMedia(buffer, contentType, operator) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 60000);
    try {
        const res = await fetch(config.sexpressAdminUrl + '/ads/media', {
            method: 'POST',
            headers: Object.assign({ 'Content-Type': contentType }, headers(operator)),
            body: buffer,
            signal: ctrl.signal
        });
        const text = await res.text();
        try { return JSON.parse(text); } catch (e) { return { status: 0, msg: 'Resposta nao-JSON de /admin/v1/ads/media.', raw: text.slice(0, 300) }; }
    } finally {
        clearTimeout(timer);
    }
}

// Reencaminha, EM STREAMING, o corpo de um pedido de upload de video (ate 150 MB)
// para POST /admin/v1/ads/video -- nunca fica inteiro em memoria aqui. `req` e o
// pedido Express do portal; devolve a resposta JSON do sexpressserver. O
// sexpressserver valida, regista e responde logo; a optimizacao corre la, em
// segundo plano.
function uploadAdVideo(req, operator) {
    const http = require('http');
    const target = new URL(config.sexpressAdminUrl + '/ads/video');

    return new Promise((resolve, reject) => {
        const out = http.request({
            hostname: target.hostname,
            port: target.port,
            path: target.pathname,
            method: 'POST',
            headers: Object.assign({
                'Content-Type': req.headers['content-type'],
                'Content-Length': req.headers['content-length']
            }, headers(operator)),
            timeout: 10 * 60 * 1000
        }, (res) => {
            let text = '';
            res.setEncoding('utf8');
            res.on('data', (d) => { if (text.length < 100000) text += d; });
            res.on('end', () => {
                try { resolve(JSON.parse(text)); } catch (e) {
                    resolve({ status: 0, msg: 'Resposta nao-JSON de /admin/v1/ads/video.', raw: text.slice(0, 300) });
                }
            });
        });
        out.on('timeout', () => out.destroy(new Error('timeout')));
        out.on('error', reject);
        req.on('aborted', () => out.destroy(new Error('cliente abortou o envio')));
        req.pipe(out);
    });
}

module.exports = { health, sendMail, reloadMaintenance, callAction, uploadAdMedia, uploadAdVideo };
