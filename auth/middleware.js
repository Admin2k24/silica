// Middlewares de autenticacao/autorizacao do sadminserver.

const session = require('./session');
const roles = require('./roles');

const COOKIE_NAME = 'sadmin_sid';

function parseCookies(req) {
    const out = {};
    const raw = req.headers.cookie;
    if (!raw) return out;
    raw.split(';').forEach((part) => {
        const i = part.indexOf('=');
        if (i === -1) return;
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
    });
    return out;
}

function clientIp(req) {
    return (req.socket && req.socket.remoteAddress) || req.ip || '';
}

// Exige cookie de sessao valido. Nao exige TOTP (usado no passo intermedio).
async function requireSession(req, res, next) {
    const sid = parseCookies(req)[COOKIE_NAME];
    const rec = await session.touchAndRevalidate(sid, clientIp(req));
    if (!rec) {
        res.clearCookie(COOKIE_NAME);
        return res.status(401).json({ status: 0, code: 'NO_SESSION', msg: 'Sessao invalida ou expirada.' });
    }
    req.sadmin = rec;
    next();
}

// Exige sessao + 2.o factor (codigo por e-mail) confirmado nesta sessao.
async function requireAuth(req, res, next) {
    await requireSession(req, res, () => {
        if (!req.sadmin.totpOk) {
            return res.status(401).json({ status: 0, code: 'CODE_REQUIRED', msg: 'Segundo factor em falta.' });
        }
        next();
    });
}

// Exige um papel minimo (alem de requireAuth).
function requireRole(minRole) {
    return function (req, res, next) {
        if (!req.sadmin || !roles.roleAtLeast(req.sadmin.role, minRole)) {
            return res.status(403).json({ status: 0, code: 'FORBIDDEN', msg: 'Sem permissao para esta accao.' });
        }
        next();
    };
}

// Exige que o papel efectivo seja EXACTAMENTE um dos indicados (superadmin
// passa sempre). Usar quando roleAtLeast nao serve -- ex.: 'financeiro' e
// 'operacoes' tem o mesmo rank, mas so 'financeiro' valida depositos.
function requireRoleIn() {
    const allowed = Array.prototype.slice.call(arguments).map(String);
    return function (req, res, next) {
        const role = req.sadmin && req.sadmin.role;
        if (role === 'superadmin' || allowed.indexOf(role) !== -1) return next();
        return res.status(403).json({ status: 0, code: 'FORBIDDEN', msg: 'Sem permissao para esta area.' });
    };
}

// Exige pelo menos uma das permissoes centrais indicadas (ex.: 'p2003', 'p2004').
// Le req.sadmin.permissions, que vem do getLoginStatus ({ pXXXX: "1" }).
function requirePerm() {
    const needed = Array.prototype.slice.call(arguments).map(String);
    return function (req, res, next) {
        const perms = (req.sadmin && req.sadmin.permissions) || {};
        const ok = needed.some((p) => String(perms[p]) === '1');
        if (!ok) {
            return res.status(403).json({ status: 0, code: 'FORBIDDEN', msg: 'Sem permissao para aceder a esta area.' });
        }
        next();
    };
}

module.exports = { requireSession, requireAuth, requireRole, requireRoleIn, requirePerm, parseCookies, clientIp, COOKIE_NAME };
