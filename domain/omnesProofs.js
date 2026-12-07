// Revisao humana (Nivel 3) de comprovativos bancarios do Silica Omnes --
// somnes/docs/api-solicitacao-pagamento.md, seccao 4.5.
//
// Orquestra a accao dedicada do sexpressserver (v2/somnes/somnes_sexpress.js),
// que por sua vez fala com a API externa do Omnes -- este ficheiro nunca toca
// a BD do sexpress nem a do Omnes directamente.
//
// Nota (confirmado pelo dono do produto, 2026-09): ao contrario do que a
// documentacao da API diz, uma rejeicao humana deixa o comprovativo sempre
// REJEITADO -- nao existe o caso "fica pago mas so fica assinalado como
// suspeito". Tratar "rejeitar" na UI como definitivo, sem nuance.

const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

const VALID_STATUS = ['PENDENTE', 'TODOS', 'APROVADO', 'REJEITADO'];
const STATUS_LABEL = { PENDENTE: 'pendente', APROVADO: 'aprovado', REJEITADO: 'rejeitado' };

function num(v) {
    return (v != null && v !== '') ? Number(v) : null;
}

function shape(row) {
    row = row || {};
    const lvl3 = String(row.level3status || '').toUpperCase();
    return {
        id: String(row.id),
        token: row.token || '',
        tokenshort: row.tokenshort || row.token || '',
        amount: Number(row.amount) || 0,
        customername: row.customername || '',
        documentnumber: row.documentnumber || '',
        designation: row.designation || '',
        dependencyid: row.dependencyid != null ? String(row.dependencyid) : '',
        sourceapp: row.sourceapp || '',
        extractedsourcename: row.extractedsourcename || '',
        extractedsourceiban: row.extractedsourceiban || '',
        extractedbankname: row.extractedbankname || '',
        extractedtransactionref: row.extractedtransactionref || '',
        extractedamount: num(row.extractedamount),
        extracteddate: row.extracteddate || null,
        level1status: row.level1status || '',
        level1reason: row.level1reason || '',
        level1checks: row.level1checks || null,
        level3status: lvl3,
        level3statusLabel: STATUS_LABEL[lvl3] || (lvl3 || '—'),
        level3note: row.level3note || '',
        level4status: row.level4status || '',
        fraudverdict: row.fraudverdict || '',
        tokenstatus: row.tokenstatus != null ? Number(row.tokenstatus) : null,
        reviewer: row.reviewer || null,
        entrydate: row.entrydate || null,
        proofurl: row.proofurl || null
    };
}

async function list(input) {
    input = input || {};
    const page = Math.max(1, parseInt(input.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(input.limit, 10) || 25));
    const offset = (page - 1) * limit;
    const status = VALID_STATUS.indexOf(String(input.status || '').toUpperCase()) !== -1
        ? String(input.status).toUpperCase() : 'PENDENTE';

    const r = await sexpressAdmin.callAction('somnes', 'listProofs', {
        status: status, limit: limit, offset: offset,
        dependencyId: input.dependencyId || undefined
    });
    if (!r || Number(r.status) !== 1 || !Array.isArray(r.items)) {
        return { error: (r && r.msg) || 'Resposta inesperada do Sílica Omnes.' };
    }

    const total = Number(r.total) || 0;
    return {
        rows: r.items.map(shape),
        total: total,
        page: page,
        limit: limit,
        pages: Math.max(1, Math.ceil(total / limit))
    };
}

async function get(proofId) {
    const r = await sexpressAdmin.callAction('somnes', 'getProof', { proofId: proofId });
    if (!r || Number(r.status) !== 1) {
        return { error: (r && r.msg) || 'Comprovativo não encontrado.' };
    }
    return shape(r);
}

async function decide(proofId, decision, note, operator, ip) {
    const before = await get(proofId);
    if (before && before.error) return { ok: false, msg: before.error };
    if (before && before.level3status && before.level3status !== 'PENDENTE') {
        return { ok: false, msg: 'Este comprovativo já foi revisto (' + (before.level3statusLabel || before.level3status) + ').' };
    }

    const action = decision === 'approve' ? 'approveProof' : 'rejectProof';
    const r = await sexpressAdmin.callAction('somnes', action, { proofId: proofId, note: note || '' },
        { userid: operator.userid, role: operator.role });

    if (!r || Number(r.status) !== 1) {
        return { ok: false, msg: (r && r.msg) || 'O Sílica Omnes recusou a operação.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: decision === 'approve' ? 'omnesproof.approve' : 'omnesproof.reject',
        target: (before && before.token) || String(proofId),
        before: before && !before.error ? { level3status: before.level3status, tokenstatus: before.tokenstatus, amount: before.amount } : null,
        after: { note: note || '' },
        ip: ip
    });
    return { ok: true };
}

function approve(proofId, note, operator, ip) {
    return decide(proofId, 'approve', note, operator, ip);
}

function reject(proofId, note, operator, ip) {
    note = String(note || '').trim();
    if (!note) return Promise.resolve({ ok: false, msg: 'Indique o motivo da rejeição.' });
    return decide(proofId, 'reject', note, operator, ip);
}

module.exports = { list, get, approve, reject };
