// Sessoes do sadminserver.
//
// Fase 0: guardadas em memoria (Map). Reiniciar o processo => todos
// re-autenticam. Numa fase posterior isto passa a uma tabela.
//
// Cada sessao guarda o sessionid central + o cookie jar do sgest, para poder
// revalidar periodicamente (a cada config.sessionRevalidateMs) contra o
// servidor de identidade e repor papel/permissoes.

const crypto = require('crypto');
const config = require('../config');
const central = require('./central');
const roles = require('./roles');
const { query } = require('../db/pool');

const sessions = new Map(); // sid -> record

function newSid() {
    return crypto.randomBytes(32).toString('hex');
}

async function loadAdminRoleRow(userid) {
    try {
        const rows = await query('SELECT userid, role FROM adminuserrole WHERE userid = ? LIMIT 1;', [userid]);
        return rows && rows[0] ? rows[0] : null;
    } catch (e) {
        console.error('[session] loadAdminRoleRow', e && e.message);
        return null;
    }
}

// Extrai os campos que interessam do objecto montado do getLoginStatus.
// Devolve null se a porta de entrada falhar (nao e da equipa Silica, ou
// a sessao central deixou de ser valida).
function readStatus(statusObj) {
    if (!statusObj || typeof statusObj !== 'object') return null;
    const su = statusObj.systemUser || {};
    const sess = statusObj.sessionStatus || {};
    const companyid = String(su.companyid || '');

    if (companyid !== config.silicaCompanyId) return null;
    if (String(sess.status) !== '1') return null;

    return {
        userid: String(su.userid || ''),
        email: String(su.email || ''),
        userfullname: String(su.userfullname || ''),
        companyid: companyid,
        billingprofile: String(su.billingprofile || ''),
        permissions: su.userPermissions || {}
    };
}

async function createSession({ centralSessionId, cookieJar, statusObj }) {
    const base = readStatus(statusObj);
    if (!base) return null;

    const roleRow = await loadAdminRoleRow(base.userid);
    const rec = {
        sid: newSid(),
        centralSessionId: centralSessionId,
        cookieJar: cookieJar || '',
        userid: base.userid,
        email: base.email,
        userfullname: base.userfullname,
        companyid: base.companyid,
        billingprofile: base.billingprofile,
        permissions: base.permissions,
        role: roles.resolveEffectiveRole(base.billingprofile, roleRow),
        totpOk: false,
        createdAt: Date.now(),
        revalidatedAt: Date.now()
    };
    sessions.set(rec.sid, rec);
    return rec;
}

function get(sid) {
    return (sid && sessions.get(sid)) || null;
}

function markTotpOk(sid) {
    const rec = sessions.get(sid);
    if (rec) rec.totpOk = true;
}

function destroy(sid) {
    sessions.delete(sid);
}

// Revalida contra o central se a sessao estiver "velha". Devolve o registo
// actualizado, ou null se a sessao deixou de ser valida (nesse caso ja foi
// destruida).
async function touchAndRevalidate(sid, ipaddress) {
    const rec = sessions.get(sid);
    if (!rec) return null;

    if (Date.now() - rec.revalidatedAt < config.sessionRevalidateMs) {
        return rec;
    }

    try {
        const { status, cookieJar } = await central.getLoginStatus(
            rec.centralSessionId, rec.cookieJar, 'sadminserver', ipaddress
        );
        const base = readStatus(status);
        if (!base || base.userid !== rec.userid) {
            sessions.delete(sid);
            return null;
        }
        const roleRow = await loadAdminRoleRow(base.userid);
        rec.cookieJar = cookieJar || rec.cookieJar;
        rec.billingprofile = base.billingprofile;
        rec.permissions = base.permissions;
        rec.role = roles.resolveEffectiveRole(base.billingprofile, roleRow);
        rec.revalidatedAt = Date.now();
        return rec;
    } catch (e) {
        console.error('[session] revalidacao falhou para', rec.userid, e && e.message);
        // Nao destruimos por um erro transitorio de rede -- deixamos a sessao
        // viver ate a proxima tentativa, mas nao adiamos o relogio.
        return rec;
    }
}

function publicView(rec) {
    return {
        userid: rec.userid,
        email: rec.email,
        userfullname: rec.userfullname,
        companyid: rec.companyid,
        billingprofile: rec.billingprofile,
        role: rec.role,
        totpOk: rec.totpOk,
        canManageRoles: roles.canManageRoles(rec.permissions)
    };
}

module.exports = {
    createSession, get, markTotpOk, destroy, touchAndRevalidate, publicView
};
