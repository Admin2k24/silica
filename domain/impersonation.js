// Sessao assistida ("entrar como") -- Fase 2d.
//
// O sexpressserver (sign) cria/termina a usersession assistida; aqui so se
// orquestra + auditoria + montagem do link de aterragem.

const config = require('../config');
const { select } = require('../db/readonly');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

// PASSO 1: pede consentimento (envia codigo para o e-mail do utilizador).
async function request(targetUserId, reason, operator, ip) {
    const uid = String(targetUserId || '').trim();
    if (!/^\d+$/.test(uid)) return { ok: false, msg: 'Utilizador invalido.' };
    reason = String(reason || '').trim();
    if (!reason) return { ok: false, msg: 'Indique o motivo da sessao assistida.' };

    const opName = operator.userfullname || operator.email || ('#' + operator.userid);
    const r = await sexpressAdmin.callAction('sign', 'adminRequestImpersonation',
        { targetUserId: uid, reason: reason, operatorName: opName },
        { userid: operator.userid, role: operator.role });

    if (!r || Number(r.status) !== 1 || !r.requestId) {
        return { ok: false, msg: (r && r.msg) || 'Nao foi possivel pedir o consentimento.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: 'impersonation.request', target: uid,
        after: { requestId: r.requestId, reason: reason }, ip: ip
    });

    return { ok: true, requestId: r.requestId, emailMask: r.emailMask, emailSent: r.emailSent, expiresInMin: r.expiresInMin || 15 };
}

// PASSO 2: confirma com o codigo -> abre a sessao assistida.
async function confirm(requestId, code, operator, ip) {
    if (!requestId) return { ok: false, msg: 'Pedido invalido.' };

    const r = await sexpressAdmin.callAction('sign', 'adminConfirmImpersonation',
        { requestId: requestId, code: code },
        { userid: operator.userid, role: operator.role });

    if (!r || Number(r.status) !== 1 || !r.redeemtoken) {
        return { ok: false, msg: (r && r.msg) || 'Nao foi possivel abrir a sessao assistida.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: 'impersonation.start', target: String(r.targetUserId || ''),
        after: { sessionid: r.sessionid, consent: 'confirmado' }, ip: ip
    });

    return {
        ok: true,
        url: config.clientAppBaseUrl + '/app/impersonate.html?t=' + encodeURIComponent(r.redeemtoken),
        expiresInMin: r.expiresInMin || 30
    };
}

async function end(targetUserId, operator, ip) {
    const uid = String(targetUserId || '').trim();
    if (!/^\d+$/.test(uid)) return { ok: false, msg: 'Utilizador invalido.' };

    const r = await sexpressAdmin.callAction('sign', 'adminEndImpersonation',
        { targetUserId: uid },
        { userid: operator.userid, role: operator.role });

    if (!r || Number(r.status) !== 1) {
        return { ok: false, msg: (r && r.msg) || 'Nao foi possivel terminar a sessao assistida.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: 'impersonation.end', target: uid,
        after: { ended: r.ended }, ip: ip
    });
    return { ok: true, ended: r.ended };
}

// Sessoes assistidas activas (para a UI mostrar / permitir terminar).
async function active(targetUserId) {
    const args = [];
    let where = "s.impersonatedby IS NOT NULL AND s.onlinestatus = 1 "
        + "AND s.sessiontime > DATE_SUB(NOW(), INTERVAL 30 MINUTE)";
    if (targetUserId) { where += " AND s.userid = ?"; args.push(String(targetUserId)); }

    const rows = await select(
        "SELECT s.userid, s.sessionid, s.impersonatedby, s.sessiontime, "
        + "u.userfullname AS targetname, o.userfullname AS operatorname "
        + "FROM usersession s "
        + "LEFT JOIN systemuser u ON u.userid = s.userid "
        + "LEFT JOIN systemuser o ON o.userid = s.impersonatedby "
        + "WHERE " + where + " ORDER BY s.sessiontime DESC;",
        args
    );
    return (rows || []).map((r) => ({
        userid: String(r.userid),
        sessionid: r.sessionid,
        operatorUserId: String(r.impersonatedby),
        operatorName: r.operatorname || '',
        targetName: r.targetname || '',
        since: r.sessiontime
    }));
}

module.exports = { request, confirm, end, active };
