// Segundo factor por e-mail: codigo de 6 digitos, guardado com hash na tabela
// adminauthcode (um por operador). O e-mail e enviado pelo sexpressserver
// (que tem o gateway) via /admin/v1/sendmail.
//
// Datas: toda a expiracao e feita com o relogio do MySQL (NOW() / DATE_ADD /
// expiresat > NOW()), nunca comparada em JS -- evita a armadilha do fuso
// horario entre Node e MySQL.

const crypto = require('crypto');
const config = require('../config');
const { query } = require('../db/pool');
const sexpressAdmin = require('../sexpress_admin_client');

const CODE_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;

function generateCode() {
    let n;
    do {
        n = crypto.randomBytes(4).readUInt32BE(0);
    } while (n >= 4294000000);
    return String(n % 1000000).padStart(6, '0');
}

function hashCode(code) {
    return crypto.createHash('sha256').update(String(code)).digest('hex');
}

// go*********za@gmail.com  -- 2 primeiros e 2 ultimos do nome local.
function maskEmail(email) {
    const s = String(email || '').trim();
    const at = s.lastIndexOf('@');
    if (at < 1) return '';
    const local = s.slice(0, at);
    const domain = s.slice(at);
    let visible;
    if (local.length <= 2) visible = local[0] + '*';
    else if (local.length <= 4) visible = local.slice(0, 1) + '***' + local.slice(-1);
    else visible = local.slice(0, 2) + '*'.repeat(Math.max(3, local.length - 4)) + local.slice(-2);
    return visible + domain;
}

function buildMail(code) {
    return {
        subject: 'Codigo de acesso ao Portal de Administracao',
        html: ''
            + '<p>Use este codigo para entrar no Portal de Administracao Silica Express:</p>'
            + '<p style="font-size:26px;font-weight:700;letter-spacing:.2em;margin:16px 0;">' + code + '</p>'
            + '<p>O codigo e valido durante ' + CODE_TTL_MIN + ' minutos. Se nao pediu este acesso, '
            + 'ignore este e-mail e avise o administrador do sistema.</p>'
    };
}

// Gera + guarda + dispara o e-mail (sem bloquear). Devolve { ok, emailMask }.
async function issue(userid, email, operator) {
    const code = generateCode();

    await query(
        'INSERT INTO adminauthcode (userid, codehash, email, attempts, expiresat) '
        + 'VALUES (?, ?, ?, 0, DATE_ADD(NOW(), INTERVAL ? MINUTE)) '
        + 'ON DUPLICATE KEY UPDATE codehash = VALUES(codehash), email = VALUES(email), '
        + 'attempts = 0, expiresat = VALUES(expiresat), entrydate = NOW();',
        [userid, hashCode(code), email, CODE_TTL_MIN]
    );

    if (!config.isProd) {
        console.log('[authcode][dev] userid=' + userid + ' email=' + email + ' codigo=' + code);
    }

    const mail = buildMail(code);
    // Fire-and-forget: o gateway pode demorar ~10s; o codigo ja esta guardado e
    // ha botao "Reenviar". Falhas ficam no log.
    Promise.resolve()
        .then(() => sexpressAdmin.sendMail(email, mail.subject, mail.html, operator))
        .then((r) => {
            if (!r || Number(r.status) !== 1) {
                console.error('[authcode] envio de e-mail rejeitado para ' + email + ': ' + JSON.stringify(r));
            }
        })
        .catch((e) => console.error('[authcode] envio de e-mail falhou para ' + email + ': ' + (e && e.message)));

    return { ok: true, emailMask: maskEmail(email) };
}

// Verifica. Devolve { ok } | { ok:false, code, msg, remaining }.
async function verify(userid, submitted) {
    const clean = String(submitted || '').replace(/\D/g, '');
    if (clean.length !== 6) {
        return { ok: false, code: 'BAD_FORMAT', msg: 'Introduza os 6 digitos do codigo.' };
    }

    const rows = await query(
        'SELECT id, codehash, attempts, (expiresat > NOW()) AS valid FROM adminauthcode WHERE userid = ? LIMIT 1;',
        [userid]
    );
    const row = rows && rows[0];
    if (!row) {
        return { ok: false, code: 'NO_CODE', msg: 'Nao ha nenhum codigo pendente. Peca um novo.' };
    }
    if (String(row.valid) !== '1') {
        await query('DELETE FROM adminauthcode WHERE id = ?;', [row.id]);
        return { ok: false, code: 'EXPIRED', msg: 'O codigo expirou. Peca um novo.' };
    }
    if (Number(row.attempts) >= MAX_ATTEMPTS) {
        await query('DELETE FROM adminauthcode WHERE id = ?;', [row.id]);
        return { ok: false, code: 'LOCKED', msg: 'Demasiadas tentativas. Peca um novo codigo.' };
    }

    const match = crypto.timingSafeEqual(
        Buffer.from(String(row.codehash), 'hex'),
        Buffer.from(hashCode(clean), 'hex')
    );
    if (!match) {
        await query('UPDATE adminauthcode SET attempts = attempts + 1 WHERE id = ?;', [row.id]);
        const remaining = Math.max(0, MAX_ATTEMPTS - Number(row.attempts) - 1);
        return { ok: false, code: 'MISMATCH', msg: 'Codigo incorrecto.', remaining: remaining };
    }

    await query('DELETE FROM adminauthcode WHERE id = ?;', [row.id]);
    return { ok: true };
}

async function clearFor(userid) {
    try { await query('DELETE FROM adminauthcode WHERE userid = ?;', [userid]); } catch (e) { /* noop */ }
}

module.exports = { issue, verify, clearFor, maskEmail, CODE_TTL_MIN, MAX_ATTEMPTS };
