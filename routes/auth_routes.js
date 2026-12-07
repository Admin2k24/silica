const express = require('express');

const config = require('../config');
const central = require('../auth/central');
const session = require('../auth/session');
const authcode = require('../auth/authcode');
const mfapolicy = require('../auth/mfapolicy');
const { writeAudit } = require('../audit/audit');
const { requireSession, clientIp, COOKIE_NAME } = require('../auth/middleware');
const { rateLimit } = require('../util/ratelimit');

const router = express.Router();

const COOKIE_OPTS = {
    httpOnly: true,
    sameSite: 'strict',
    secure: config.isProd,
    path: '/'
};

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10 });
const verifyLimiter = rateLimit({ windowMs: 5 * 60 * 1000, max: 15 });
const resendLimiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 5 });

function sidFromReq(req) {
    const c = (req.headers.cookie || '').split(';').map((s) => s.trim())
        .find((s) => s.startsWith(COOKIE_NAME + '='));
    return c ? decodeURIComponent(c.slice(COOKIE_NAME.length + 1)) : '';
}

// POST /admin/api/auth/login  { username, password }
router.post('/login', loginLimiter, async (req, res) => {
    const username = (req.body && req.body.username) || '';
    const password = (req.body && req.body.password) || '';
    const ip = clientIp(req);
    const browser = req.headers['user-agent'] || 'sadminserver';

    if (!username || !password) {
        return res.json({ status: 0, msg: 'Indique o utilizador e a palavra-passe.' });
    }

    let auth;
    try {
        auth = await central.login(username, password, browser, ip);
    } catch (e) {
        console.error('[auth] central.login', e && e.message);
        return res.status(502).json({ status: 0, msg: 'Nao foi possivel contactar o servidor central.' });
    }

    if (!auth.ok) {
        await writeAudit({ operatoruserid: -1, action: 'auth.login.fail', target: String(username).slice(0, 120), ip });
        return res.json({ status: 0, msg: 'Utilizador ou palavra-passe errada.' });
    }

    let statusObj;
    try {
        const r = await central.getLoginStatus(auth.sessionId, auth.cookieJar, browser, ip);
        statusObj = r.status;
        auth.cookieJar = r.cookieJar;
    } catch (e) {
        console.error('[auth] central.getLoginStatus', e && e.message);
        return res.status(502).json({ status: 0, msg: 'Nao foi possivel validar a sessao no servidor central.' });
    }

    const rec = await session.createSession({
        centralSessionId: auth.sessionId,
        cookieJar: auth.cookieJar,
        statusObj: statusObj
    });

    if (!rec) {
        await writeAudit({ operatoruserid: auth.userid || -1, action: 'auth.login.denied', target: 'nao-equipa-silica', ip });
        return res.status(403).json({
            status: 0,
            code: 'NOT_SILICA',
            msg: 'Esta conta nao tem acesso ao portal de administracao.'
        });
    }

    // 2.o factor: desactivado ate config.mfa.enforceFrom; a partir dai, com
    // periodo de graca de config.mfa.graceHours (ver auth/mfapolicy.js).
    const mfa = await mfapolicy.evaluate(rec.userid);
    if (!mfa.required) {
        session.markTotpOk(rec.sid);
        res.cookie(COOKIE_NAME, rec.sid, COOKIE_OPTS);
        await writeAudit({
            operatoruserid: rec.userid, operatorrole: rec.role,
            action: 'auth.login', target: (rec.email || String(rec.userid)) + ' [2fa:' + mfa.reason + ']', ip
        });
        return res.json({
            status: 1,
            step: 'done',
            mfaSkipped: mfa.reason,
            user: session.publicView(Object.assign({}, rec, { totpOk: true }))
        });
    }

    if (!rec.email) {
        session.destroy(rec.sid);
        await writeAudit({ operatoruserid: rec.userid, action: 'auth.login.noemail', target: rec.userid, ip });
        return res.status(409).json({
            status: 0,
            code: 'NO_EMAIL',
            msg: 'A sua conta nao tem e-mail associado, por isso nao e possivel enviar o codigo de acesso. Contacte o administrador do sistema.'
        });
    }

    let issued;
    try {
        issued = await authcode.issue(rec.userid, rec.email, { userid: rec.userid, role: rec.role });
    } catch (e) {
        console.error('[auth] authcode.issue', e && e.message);
        session.destroy(rec.sid);
        return res.status(500).json({ status: 0, msg: 'Erro a gerar o codigo de acesso.' });
    }

    if (!issued.ok) {
        session.destroy(rec.sid);
        await writeAudit({ operatoruserid: rec.userid, operatorrole: rec.role, action: 'auth.code.send.fail', target: rec.email, ip });
        return res.status(502).json({ status: 0, msg: 'Nao foi possivel enviar o codigo de acesso por e-mail. Tente novamente daqui a pouco.' });
    }

    res.cookie(COOKIE_NAME, rec.sid, COOKIE_OPTS);
    await writeAudit({ operatoruserid: rec.userid, operatorrole: rec.role, action: 'auth.login.step1', target: rec.email, ip });

    res.json({
        status: 1,
        step: 'code',
        emailMask: issued.emailMask,
        ttlMinutes: authcode.CODE_TTL_MIN
    });
});

// POST /admin/api/auth/code/verify  { code }
router.post('/code/verify', verifyLimiter, requireSession, async (req, res) => {
    const rec = req.sadmin;
    const code = (req.body && req.body.code) || '';

    let r;
    try {
        r = await authcode.verify(rec.userid, code);
    } catch (e) {
        console.error('[auth] authcode.verify', e && e.message);
        return res.status(500).json({ status: 0, msg: 'Erro a verificar o codigo.' });
    }

    if (!r.ok) {
        await writeAudit({ operatoruserid: rec.userid, operatorrole: rec.role, action: 'auth.code.verify.fail', target: r.code || '', ip: clientIp(req) });
        return res.json({ status: 0, msg: r.msg, code: r.code, remaining: r.remaining });
    }

    session.markTotpOk(rec.sid);
    await mfapolicy.recordPass(rec.userid, clientIp(req)); // arranca o periodo de graca
    await writeAudit({ operatoruserid: rec.userid, operatorrole: rec.role, action: 'auth.login', target: rec.email, ip: clientIp(req) });
    res.json({ status: 1, user: session.publicView(Object.assign({}, rec, { totpOk: true })) });
});

// POST /admin/api/auth/code/resend
router.post('/code/resend', resendLimiter, requireSession, async (req, res) => {
    const rec = req.sadmin;
    if (rec.totpOk) return res.json({ status: 1, alreadyIn: true });
    if (!rec.email) {
        return res.status(409).json({ status: 0, code: 'NO_EMAIL', msg: 'A conta nao tem e-mail. Contacte o administrador.' });
    }
    let issued;
    try {
        issued = await authcode.issue(rec.userid, rec.email, { userid: rec.userid, role: rec.role });
    } catch (e) {
        return res.status(500).json({ status: 0, msg: 'Erro a gerar o codigo.' });
    }
    if (!issued.ok) {
        return res.status(502).json({ status: 0, msg: 'Nao foi possivel reenviar o codigo.' });
    }
    await writeAudit({ operatoruserid: rec.userid, operatorrole: rec.role, action: 'auth.code.resend', target: rec.email, ip: clientIp(req) });
    res.json({ status: 1, emailMask: issued.emailMask, ttlMinutes: authcode.CODE_TTL_MIN });
});

// GET /admin/api/auth/me
router.get('/me', requireSession, (req, res) => {
    const rec = req.sadmin;
    res.json({
        status: 1,
        user: session.publicView(rec),
        needs: rec.totpOk ? null : 'code',
        emailMask: rec.totpOk ? null : authcode.maskEmail(rec.email)
    });
});

// POST /admin/api/auth/logout  (tambem serve o botao "Voltar" do passo do codigo)
router.post('/logout', async (req, res) => {
    const sid = sidFromReq(req);
    const rec = session.get(sid);
    if (rec) {
        await authcode.clearFor(rec.userid);
        await central.logout(rec.centralSessionId, rec.userid, rec.cookieJar);
        await writeAudit({ operatoruserid: rec.userid, operatorrole: rec.role, action: 'auth.logout', target: rec.email, ip: clientIp(req) });
        session.destroy(sid);
    }
    res.clearCookie(COOKIE_NAME, { path: '/' });
    res.json({ status: 1 });
});

module.exports = router;
