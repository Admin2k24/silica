// Suspender / reactivar contas (Fase 2c).
//
// A escrita passa pela accao adminSetAccountStatus do modulo sign, via
// /admin/v1 (que injecta o api_key). O historico fica no adminauditlog.

const { selectOne, select } = require('../db/readonly');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

async function status(userid) {
    const uid = String(userid);
    const user = await selectOne(
        'SELECT userid, userfullname, email, phone, accountstatus, statusdate FROM systemuser WHERE userid = ? LIMIT 1;',
        [uid]
    );
    if (!user) return null;

    const companies = await selectOne('SELECT COUNT(*) AS n FROM company WHERE userid = ?;', [uid]);
    const history = await select(
        "SELECT operatoruserid, operatorrole, action, payloadafter, entrydate "
        + "FROM adminauditlog WHERE target = ? AND action LIKE 'account.%' ORDER BY id DESC LIMIT 10;",
        [uid]
    );

    return {
        userid: uid,
        userfullname: user.userfullname || '',
        email: user.email || '',
        accountstatus: Number(user.accountstatus),
        suspended: Number(user.accountstatus) !== 1,
        statusdate: user.statusdate || null,
        companyCount: Number(companies && companies.n) || 0,
        history: history || []
    };
}

async function setStatus(userid, accountstatus, action, afterExtra, operator, ip) {
    const uid = String(userid || '').trim();
    if (!/^\d+$/.test(uid)) return { ok: false, msg: 'Utilizador invalido.' };

    const before = await selectOne('SELECT accountstatus FROM systemuser WHERE userid = ? LIMIT 1;', [uid]);
    if (!before) return { ok: false, msg: 'Conta nao encontrada.' };

    const r = await sexpressAdmin.callAction('sign', 'adminSetAccountStatus',
        { userid: uid, accountstatus: accountstatus },
        { userid: operator.userid, role: operator.role });

    if (!r || Number(r.status) !== 1) {
        return { ok: false, msg: (r && r.msg) || 'O servidor recusou a operacao.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: action, target: uid,
        before: { accountstatus: Number(before.accountstatus) },
        after: Object.assign({ accountstatus: accountstatus }, afterExtra || {}),
        ip: ip
    });

    return { ok: true };
}

function suspend(userid, reason, operator, ip) {
    reason = String(reason || '').trim();
    if (!reason) return Promise.resolve({ ok: false, msg: 'Indique o motivo da suspensao.' });
    return setStatus(userid, 0, 'account.suspend', { reason: reason }, operator, ip);
}

function reactivate(userid, operator, ip) {
    return setStatus(userid, 1, 'account.reactivate', null, operator, ip);
}

module.exports = { status, suspend, reactivate };
