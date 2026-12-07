// Validacao de depositos da carteira (Fase 2b).
//
// A logica vive em sexpressserver/v2/wallet/wallet_sexpress.js:
//   getWalletDepositListAdmin (filtro estado/texto + paginacao + contagem em SQL)
//   approveWalletDeposit (operationtstatus 1=aprovar / 3=anular)
// Aqui so se orquestra via /admin/v1/wallet + auditoria + o comprovativo.

const fs = require('fs');
const path = require('path');
const config = require('../config');
const { selectOne } = require('../db/readonly');
const { resolveRange } = require('../util/dates');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

const STATUS_LABEL = { 0: 'pendente', 1: 'aprovado', 3: 'anulado' };

function shape(row) {
    return {
        walletdepositid: String(row.walletdepositid),
        userid: String(row.userid),
        userfullname: row.userfullname || '',
        amount: Number(row.amount) || 0,
        operationtstatus: Number(row.operationtstatus),
        statusLabel: STATUS_LABEL[Number(row.operationtstatus)] || String(row.operationtstatus),
        operationtype: row.operationtype != null ? Number(row.operationtype) : null,
        ibansource: row.ibansource || '',
        operationnumber: row.operationnumber || '',
        comment: row.comment || '',
        photo: row.photo || '',
        hasComprovativo: !!row.photo,
        approveuserid: row.approveuserid != null ? String(row.approveuserid) : null,
        approvedate: row.approvedate || null,
        entrydate: row.entrydate || null,
        statusdate: row.statusdate || null
    };
}

async function list(input) {
    input = input || {};
    const page = Math.max(1, parseInt(input.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(input.limit, 10) || 20));
    const rng = resolveRange(input);

    const r = await sexpressAdmin.callAction('wallet', 'getWalletDepositListAdmin', {
        startDate: rng.from,
        endDate: rng.to,
        status: (input.status === undefined || input.status === '' || input.status === null) ? '' : input.status,
        q: input.q || '',
        page: page,
        limit: limit
    });
    if (!r || Number(r.status) !== 1 || !Array.isArray(r.rows)) {
        return { error: (r && r.msg) || 'Resposta inesperada da carteira.' };
    }

    const total = Number(r.total) || 0;
    return {
        rows: r.rows.map(shape),
        total: total,
        page: page,
        limit: limit,
        pages: Math.max(1, Math.ceil(total / limit))
    };
}

async function get(walletdepositid) {
    const r = await sexpressAdmin.callAction('wallet', 'getWalletDepositListAdmin', {
        walletdepositid: String(walletdepositid),
        page: 1,
        limit: 1
    });
    if (!r || Number(r.status) !== 1 || !Array.isArray(r.rows)) {
        return { error: (r && r.msg) || 'Resposta inesperada da carteira.' };
    }
    const row = r.rows.map(shape).find((d) => d.walletdepositid === String(walletdepositid));
    return row || null;
}

async function decide(walletdepositid, operationtstatus, edits, operator, ip) {
    const dep = await get(walletdepositid);
    if (!dep) return { ok: false, msg: 'Deposito nao encontrado.' };
    if (dep.error) return { ok: false, msg: dep.error };
    if (dep.operationtstatus === 1) return { ok: false, msg: 'Este deposito ja foi aprovado.' };
    if (dep.operationtstatus === 3) return { ok: false, msg: 'Este deposito ja foi anulado.' };

    edits = edits || {};
    // approveWalletDeposit sobrescreve estes campos com o que receber -> reenviar sempre.
    const payload = {
        walletdepositid: dep.walletdepositid,
        operationtstatus: operationtstatus,
        userid: String(operator.userid || -1), // -> approveuserid
        operationtype: edits.operationtype !== undefined ? edits.operationtype : dep.operationtype,
        ibansource: edits.ibansource !== undefined ? edits.ibansource : dep.ibansource,
        operationnumber: edits.operationnumber !== undefined ? edits.operationnumber : dep.operationnumber,
        amount: edits.amount !== undefined ? edits.amount : dep.amount,
        comment: edits.comment !== undefined ? edits.comment : dep.comment
    };

    const r = await sexpressAdmin.callAction('wallet', 'approveWalletDeposit', payload,
        { userid: operator.userid, role: operator.role });

    if (!r || Number(r.status) !== 1) {
        return { ok: false, msg: (r && r.msg) || 'A carteira recusou a operacao.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: operationtstatus === 1 ? 'deposit.approve' : 'deposit.reject',
        target: dep.walletdepositid,
        before: { operationtstatus: dep.operationtstatus, amount: dep.amount, ibansource: dep.ibansource, operationnumber: dep.operationnumber },
        after: { operationtstatus: operationtstatus, amount: payload.amount, ibansource: payload.ibansource, operationnumber: payload.operationnumber, comment: payload.comment },
        ip: ip
    });
    return { ok: true };
}

function approve(id, edits, operator, ip) {
    return decide(id, 1, edits, operator, ip);
}

function reject(id, reason, operator, ip) {
    reason = String(reason || '').trim();
    if (!reason) return Promise.resolve({ ok: false, msg: 'Indique o motivo da rejeicao.' });
    return decide(id, 3, { comment: reason }, operator, ip);
}

const CONTENT_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif', '.pdf': 'application/pdf', '.webp': 'image/webp' };

async function comprovativo(walletdepositid) {
    const row = await selectOne('SELECT photo FROM walletdeposit WHERE walletdepositid = ? LIMIT 1;', [String(walletdepositid)]);
    if (!row || !row.photo) return null;

    const rel = String(row.photo).replace(/\\/g, '/');
    const full = path.normalize(path.join(config.repositoryImgDir, rel));
    const baseResolved = path.resolve(config.repositoryImgDir);
    if (path.resolve(full).indexOf(baseResolved + path.sep) !== 0) return null; // fora da pasta
    if (!fs.existsSync(full)) return null;

    const ext = path.extname(full).toLowerCase();
    return { fullPath: full, contentType: CONTENT_TYPES[ext] || 'application/octet-stream', filename: path.basename(full) };
}

module.exports = { list, get, approve, reject, comprovativo };
