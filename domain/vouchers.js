// Gestao de vouchers da carteira (o menu "Sila Express > Lista de Vouchers"
// do sgest antigo).
//
//   listar  -> leitura directa sobre walletvoucher. As colunas amount /
//              tokensatus em claro sao mantidas em sincronia pelas actions do
//              sexpressserver (createWalletVoucher / applyWalletVoucher*), por
//              isso nao e preciso desencriptar heashcrypt aqui.
//   emitir  -> /admin/v1/wallet createWalletVoucher (faz a cifra + a serie).
//   aplicar -> /admin/v1/wallet applyWalletVoucherAPI (transforma o voucher
//              num deposito e credita a carteira do utilizador).
//
// Datas: intervalo em CAST(entrydate AS DATE) BETWEEN ? AND ? (relogio do
// MySQL); nunca comparado em JS.

const { select, selectOne, pageParams } = require('../db/readonly');
const { resolveRange } = require('../util/dates');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

// tokensatus: 0 = emitido (por aplicar); 2 = aplicado (saldo creditado).
// A action trata qualquer valor > 1 como "ja utilizado".
const STATUS_LABEL = { 0: 'por aplicar', 2: 'aplicado' };

function shape(row) {
    const st = Number(row.tokensatus);
    const uid = String(row.userid == null ? '' : row.userid);
    return {
        id: String(row.id),
        token: row.token,
        amount: Number(row.amount) || 0,
        tokensatus: st,
        statusLabel: STATUS_LABEL[st] || ('estado ' + st),
        applied: st > 1,
        officialpartnerid: (row.officialpartnerid != null && String(row.officialpartnerid) !== '-1')
            ? String(row.officialpartnerid) : '',
        partnername: row.partnername || '',
        userid: (uid && uid !== '-1') ? uid : '',
        userfullname: row.userfullname || '',
        entrydate: row.entrydate || null,
        applyeddate: (row.applyeddate && String(row.applyeddate) !== String(row.entrydate)) ? row.applyeddate : null
    };
}

// from/to validos vindos da view, ou os ultimos 7 dias por defeito.
function range(input) {
    return resolveRange(input);
}

async function list(input) {
    input = input || {};
    const { page, limit, offset } = pageParams(input, 100);
    const r = range(input);

    // Sargable: intervalo semi-aberto [from 00:00, to+1d 00:00) -> usa indice em entrydate.
    const where = ['(v.entrydate >= ? AND v.entrydate < ? + INTERVAL 1 DAY)'];
    const args = [r.from, r.to];

    if (input.status === '0' || input.status === 'open') {
        where.push('v.tokensatus = 0');
    } else if (input.status === '2' || input.status === 'applied') {
        where.push('v.tokensatus > 1');
    }
    if (input.q) {
        const like = '%' + String(input.q).replace(/[\\%_]/g, (m) => '\\' + m).trim() + '%';
        where.push('(v.token LIKE ? OR u.userfullname LIKE ? OR CAST(v.userid AS CHAR) = ?)');
        args.push(like, like, String(input.q).trim());
    }

    const whereSql = 'WHERE ' + where.join(' AND ');
    const baseSql = 'FROM walletvoucher v '
        + 'LEFT JOIN systemuser u ON u.userid = v.userid '
        + 'LEFT JOIN company p ON p.companyid = v.officialpartnerid AND v.officialpartnerid > 0 ';

    const rows = await select(
        'SELECT v.id, v.token, v.amount, v.tokensatus, v.officialpartnerid, v.userid, '
        + 'u.userfullname, p.companyname AS partnername, v.entrydate, v.applyeddate '
        + baseSql + whereSql + ' ORDER BY v.id DESC LIMIT ? OFFSET ?;',
        args.concat([limit, offset])
    );
    const c = await selectOne('SELECT COUNT(*) AS total ' + baseSql + whereSql + ';', args);

    // KPIs: todo o intervalo, sem paginacao nem filtro de estado/texto.
    // Vao no mesmo payload -> a view nao faz um 2.o pedido so para isto.
    const k = await selectOne(
        'SELECT COUNT(*) AS n, '
        + 'COALESCE(SUM(amount),0) AS total, '
        + 'COALESCE(SUM(CASE WHEN tokensatus = 0 THEN amount ELSE 0 END),0) AS openamount, '
        + 'SUM(CASE WHEN tokensatus = 0 THEN 1 ELSE 0 END) AS opencount, '
        + 'COALESCE(SUM(CASE WHEN tokensatus > 1 THEN amount ELSE 0 END),0) AS appliedamount, '
        + 'SUM(CASE WHEN tokensatus > 1 THEN 1 ELSE 0 END) AS appliedcount '
        + 'FROM walletvoucher WHERE (entrydate >= ? AND entrydate < ? + INTERVAL 1 DAY);',
        [r.from, r.to]
    );

    const total = c ? Number(c.total) || 0 : 0;
    return {
        rows: rows.map(shape),
        total: total,
        page: page,
        limit: limit,
        pages: Math.max(1, Math.ceil(total / limit)),
        kpis: {
            count: Number(k && k.n) || 0,
            amount: Number(k && k.total) || 0,
            openAmount: Number(k && k.openamount) || 0,
            openCount: Number(k && k.opencount) || 0,
            appliedAmount: Number(k && k.appliedamount) || 0,
            appliedCount: Number(k && k.appliedcount) || 0
        }
    };
}

async function create(input, operator, ip) {
    const amount = Math.round(Number(input && input.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, msg: 'Indique um valor superior a zero.' };
    }
    let partnerid = -1;
    if (input && input.partnerid != null && String(input.partnerid).trim() !== '') {
        partnerid = parseInt(input.partnerid, 10);
        if (!Number.isFinite(partnerid)) return { ok: false, msg: 'ID de parceiro invalido.' };
    }

    const res = await sexpressAdmin.callAction('wallet', 'createWalletVoucher', {
        amount: amount,
        registerpartnerid: partnerid
    }, { userid: operator.userid, role: operator.role });

    if (!res || Number(res.status) !== 1 || !res.token) {
        return { ok: false, msg: (res && res.msg) || 'A carteira recusou a criacao do voucher.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: 'voucher.create', target: res.token,
        after: { amount: amount, partnerid: partnerid },
        ip: ip
    });
    return { ok: true, token: res.token, amount: amount };
}

async function apply(input, operator, ip) {
    const token = String((input && input.token) || '').trim().toUpperCase();
    const userid = String((input && input.userid) || '').trim();
    if (!token) return { ok: false, msg: 'Indique o codigo do voucher.' };
    if (!/^\d+$/.test(userid)) return { ok: false, msg: 'Indique o ID do utilizador que recebe o credito.' };

    const res = await sexpressAdmin.callAction('wallet', 'applyWalletVoucherAPI', {
        token: token, userid: userid
    }, { userid: operator.userid, role: operator.role });

    if (!res || Number(res.status) !== 1) {
        return { ok: false, msg: (res && res.msg) || 'Nao foi possivel aplicar o voucher.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: 'voucher.apply', target: token,
        after: { userid: userid },
        ip: ip
    });
    return { ok: true };
}

module.exports = { list, create, apply };
