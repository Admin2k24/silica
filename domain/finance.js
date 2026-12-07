// Relatorios financeiros (tesouraria) -- 100% leitura sobre a BD do Sexpress.
// Ver a analise: entradas por canal, comissoes faturado vs cobrado, isencoes.

const { select, selectOne } = require('../db/readonly');

const EXEMPTION_CAP = 1000000;          // comissao = 0 abaixo deste acumulado
const AD_GATE_30D = 9000;
const AD_GATE_365D = 100000;

// Intervalo: default = mes corrente. Devolve strings "YYYY-MM-DD HH:mm:ss".
function range(input) {
    let from = input && input.from;
    let to = input && input.to;
    const okDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s);
    if (!okDate(from) || !okDate(to)) {
        return { from: null, to: null, useDefault: true };
    }
    return { from: from.slice(0, 10) + ' 00:00:00', to: to.slice(0, 10) + ' 23:59:59', useDefault: false };
}
// clausula BETWEEN com fallback ao mes corrente (relogio do MySQL)
function betweenSql(col, r) {
    if (r.useDefault) {
        return { sql: col + ' >= DATE_FORMAT(CURDATE(), \'%Y-%m-01\') AND ' + col + ' < DATE_FORMAT(CURDATE() + INTERVAL 1 MONTH, \'%Y-%m-01\')', args: [] };
    }
    return { sql: col + ' BETWEEN ? AND ?', args: [r.from, r.to] };
}
// mesmo intervalo, deslocado para tras (para comparacao)
function prevBetweenSql(col, r) {
    if (r.useDefault) {
        return { sql: col + ' >= DATE_FORMAT(CURDATE() - INTERVAL 1 MONTH, \'%Y-%m-01\') AND ' + col + ' < DATE_FORMAT(CURDATE(), \'%Y-%m-01\')', args: [] };
    }
    return {
        sql: col + ' >= DATE_SUB(?, INTERVAL DATEDIFF(?, ?) + 1 DAY) AND ' + col + ' < ?',
        args: [r.from, r.to, r.from, r.from]
    };
}

function monthlyFill(rows, r) {
    // rows: [{m:'YYYY-MM', v:number}]
    const byM = {};
    (rows || []).forEach((x) => { byM[x.m] = Number(x.v) || 0; });
    // deriva o span de meses do intervalo (ou 12 no default)
    let start, end;
    if (r.useDefault) {
        end = new Date(); start = new Date(); start.setMonth(start.getMonth() - 11);
    } else {
        start = new Date(r.from); end = new Date(r.to);
    }
    start.setDate(1);
    const out = [];
    const d = new Date(start);
    while (d <= end && out.length < 60) {
        const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        out.push({ label: key, value: byM[key] || 0 });
        d.setMonth(d.getMonth() + 1);
    }
    return out;
}

// ---------- Entradas ----------
async function inflows(input) {
    const r = range(input);
    const w = betweenSql('approvedate', r);
    const pw = prevBetweenSql('approvedate', r);
    const wSom = betweenSql('entrydate', r);

    const cur = await selectOne(
        'SELECT '
        + 'SUM(CASE WHEN operationtype = 4 THEN amount ELSE 0 END) AS deposits, '
        + 'SUM(CASE WHEN operationtype = 2 THEN amount ELSE 0 END) AS vouchers, '
        + 'SUM(CASE WHEN operationtype = 3 THEN amount ELSE 0 END) AS points, '
        + 'SUM(CASE WHEN operationtype NOT IN (2,3,4) THEN amount ELSE 0 END) AS other '
        + 'FROM walletdeposit WHERE operationtstatus = 1 AND ' + w.sql + ';',
        w.args
    );
    const prev = await selectOne(
        'SELECT SUM(CASE WHEN operationtype IN (2,4) THEN amount ELSE 0 END) AS realmoney '
        + 'FROM walletdeposit WHERE operationtstatus = 1 AND ' + pw.sql + ';',
        pw.args
    );
    const direct = await selectOne(
        'SELECT COALESCE(SUM(amount), 0) AS v, COUNT(*) AS n FROM somnesreference '
        + 'WHERE referencestatus = 1 AND ' + wSom.sql + ';',
        wSom.args
    );

    // serie mensal (dep+voucher+directo somados)
    const wm = betweenSql('approvedate', r);
    const seriesRows = await select(
        'SELECT DATE_FORMAT(approvedate, \'%Y-%m\') AS m, SUM(amount) AS v '
        + 'FROM walletdeposit WHERE operationtstatus = 1 AND operationtype IN (2,4) AND ' + wm.sql + ' '
        + 'GROUP BY m ORDER BY m;',
        wm.args
    );

    // pendente a data (independente do intervalo)
    const pendDep = await selectOne('SELECT COALESCE(SUM(amount),0) AS v, COUNT(*) AS n FROM walletdeposit WHERE operationtstatus = 0;');
    const pendVou = await selectOne('SELECT COALESCE(SUM(amount),0) AS v, COUNT(*) AS n FROM walletvoucher WHERE tokensatus = 0;');

    // detalhe (aprovados no intervalo)
    const wd = betweenSql('wd.approvedate', r);
    const detail = await select(
        'SELECT wd.walletdepositid, wd.userid, u.userfullname, wd.operationtype, wd.amount, '
        + 'wd.ibansource, wd.operationnumber, wd.approvedate, wd.approveuserid '
        + 'FROM walletdeposit wd LEFT JOIN systemuser u ON u.userid = wd.userid '
        + 'WHERE wd.operationtstatus = 1 AND wd.operationtype IN (2,3,4) AND ' + wd.sql + ' '
        + 'ORDER BY wd.approvedate DESC LIMIT 300;',
        wd.args
    );

    const dep = Number(cur && cur.deposits) || 0;
    const vou = Number(cur && cur.vouchers) || 0;
    const dir = Number(direct && direct.v) || 0;
    const totalIn = dep + vou + dir;
    const prevIn = (Number(prev && prev.realmoney) || 0);

    return {
        range: { from: r.from, to: r.to, isDefault: r.useDefault },
        channels: {
            deposits: dep,
            vouchers: vou,
            direct: dir,
            points: Number(cur && cur.points) || 0,
            other: Number(cur && cur.other) || 0
        },
        totalIn: totalIn,
        prevTotalIn: prevIn,
        series: monthlyFill((seriesRows || []).map((x) => ({ m: x.m, v: x.v })), r),
        pending: {
            deposits: { value: Number(pendDep.v) || 0, count: Number(pendDep.n) || 0 },
            vouchers: { value: Number(pendVou.v) || 0, count: Number(pendVou.n) || 0 }
        },
        detail: (detail || []).map((d) => ({
            walletdepositid: String(d.walletdepositid),
            userid: String(d.userid),
            userfullname: d.userfullname || '',
            channel: d.operationtype === 4 ? 'deposito' : (d.operationtype === 2 ? 'voucher' : 'pontos'),
            amount: Number(d.amount) || 0,
            ibansource: d.ibansource || '',
            operationnumber: d.operationnumber || '',
            approvedate: d.approvedate,
            approveuserid: d.approveuserid != null ? String(d.approveuserid) : null
        }))
    };
}

// ---------- Comissoes ----------
async function commissions(input) {
    const r = range(input);
    const wInv = betweenSql('systementrydate', r);
    const wPay = betweenSql('entrydate', r);
    const wSom = betweenSql('entrydate', r);

    const billed = await selectOne(
        'SELECT COALESCE(SUM(silicacomission), 0) AS v, COUNT(*) AS n '
        + 'FROM invoice WHERE silicacomission > 0 AND ' + wInv.sql + ';',
        wInv.args
    );
    const paidWallet = await selectOne(
        'SELECT COALESCE(SUM(amount), 0) AS v, COUNT(*) AS n FROM walletpayment WHERE ' + wPay.sql + ';',
        wPay.args
    );
    const paidDirect = await selectOne(
        'SELECT COALESCE(SUM(amount), 0) AS v, COUNT(*) AS n FROM somnesreference WHERE referencestatus = 1 AND ' + wSom.sql + ';',
        wSom.args
    );

    // series: faturada por mes
    const wm = betweenSql('systementrydate', r);
    const billedSeries = await select(
        'SELECT DATE_FORMAT(systementrydate, \'%Y-%m\') AS m, SUM(silicacomission) AS v '
        + 'FROM invoice WHERE silicacomission > 0 AND ' + wm.sql + ' GROUP BY m ORDER BY m;',
        wm.args
    );
    const wmp = betweenSql('entrydate', r);
    const paidSeries = await select(
        'SELECT DATE_FORMAT(entrydate, \'%Y-%m\') AS m, SUM(amount) AS v '
        + 'FROM walletpayment WHERE ' + wmp.sql + ' GROUP BY m ORDER BY m;',
        wmp.args
    );

    // detalhe: facturas com comissao no intervalo
    const wd = betweenSql('i.systementrydate', r);
    const detail = await select(
        'SELECT i.companyid, i.invoicetype, i.invoicenumber, i.invoicedate, i.totalInvoice, i.silicacomission, '
        + '(i.somnestoken IS NOT NULL AND i.somnestoken <> \'\') AS viaSomnes, c.companyname '
        + 'FROM invoice i LEFT JOIN company c ON c.companyid = i.companyid '
        + 'WHERE i.silicacomission > 0 AND ' + wd.sql + ' ORDER BY i.invoicedate DESC LIMIT 300;',
        wd.args
    );

    const b = Number(billed && billed.v) || 0;
    const pW = Number(paidWallet && paidWallet.v) || 0;
    const pD = Number(paidDirect && paidDirect.v) || 0;

    return {
        range: { from: r.from, to: r.to, isDefault: r.useDefault },
        billed: b, billedCount: Number(billed && billed.n) || 0,
        paidWallet: pW, paidWalletCount: Number(paidWallet && paidWallet.n) || 0,
        paidDirect: pD, paidDirectCount: Number(paidDirect && paidDirect.n) || 0,
        gap: b - pW - pD,
        billedSeries: monthlyFill((billedSeries || []).map((x) => ({ m: x.m, v: x.v })), r),
        paidSeries: monthlyFill((paidSeries || []).map((x) => ({ m: x.m, v: x.v })), r),
        detail: (detail || []).map((d) => ({
            companyid: String(d.companyid),
            companyname: d.companyname || '',
            invoicetype: d.invoicetype,
            invoicenumber: d.invoicenumber,
            invoicedate: d.invoicedate,
            totalInvoice: Number(d.totalInvoice) || 0,
            silicacomission: Number(d.silicacomission) || 0,
            method: String(d.viaSomnes) === '1' ? 'directo' : 'carteira/outro'
        }))
    };
}

// ---------- Isencoes ----------
async function exemptions() {
    const rows = await select(
        'SELECT b.userid, u.userfullname, u.email, SUM(b.totalInvoice) AS acc '
        + 'FROM systemuserbilling b LEFT JOIN systemuser u ON u.userid = b.userid '
        + 'GROUP BY b.userid ORDER BY acc DESC;'
    );

    let exemptCount = 0, consumed = 0, margin = 0, nearLimit = 0, paying = 0;
    const exemptList = [];
    (rows || []).forEach((x) => {
        const acc = Number(x.acc) || 0;
        if (acc >= EXEMPTION_CAP) { paying++; return; }
        exemptCount++;
        consumed += acc;
        margin += (EXEMPTION_CAP - acc);
        if (acc >= 800000) nearLimit++;
        exemptList.push({
            userid: String(x.userid),
            userfullname: x.userfullname || '',
            email: x.email || '',
            consumed: acc,
            margin: EXEMPTION_CAP - acc,
            near: acc >= 800000
        });
    });

    // ad-gate: comissao paga (walletpayment + somnesreference status 1) por user, janelas 30/365d
    const gateRows = await select(
        'SELECT x.userid, '
        + '(COALESCE(wp30.v,0) + COALESCE(sr30.v,0)) AS paid30, '
        + '(COALESCE(wp365.v,0) + COALESCE(sr365.v,0)) AS paid365 '
        + 'FROM (SELECT DISTINCT userid FROM walletpayment UNION SELECT DISTINCT userid FROM somnesreference) x '
        + 'LEFT JOIN (SELECT userid, SUM(amount) v FROM walletpayment WHERE entrydate >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY userid) wp30 ON wp30.userid = x.userid '
        + 'LEFT JOIN (SELECT userid, SUM(amount) v FROM somnesreference WHERE referencestatus = 1 AND entrydate >= DATE_SUB(NOW(), INTERVAL 30 DAY) GROUP BY userid) sr30 ON sr30.userid = x.userid '
        + 'LEFT JOIN (SELECT userid, SUM(amount) v FROM walletpayment WHERE entrydate >= DATE_SUB(NOW(), INTERVAL 365 DAY) GROUP BY userid) wp365 ON wp365.userid = x.userid '
        + 'LEFT JOIN (SELECT userid, SUM(amount) v FROM somnesreference WHERE referencestatus = 1 AND entrydate >= DATE_SUB(NOW(), INTERVAL 365 DAY) GROUP BY userid) sr365 ON sr365.userid = x.userid;'
    );
    // no ad-gate = quem NAO consta acima (paid30/365 = 0) ou consta mas abaixo dos limiares.
    // total de utilizadores: os que ja emitiram (tem billing). Ad-gate aplica-se a quem emite.
    const emittersRow = await selectOne('SELECT COUNT(DISTINCT userid) AS n FROM systemuserbilling;');
    let belowThresholds = 0;
    (gateRows || []).forEach((g) => {
        if (Number(g.paid30) < AD_GATE_30D && Number(g.paid365) < AD_GATE_365D) belowThresholds++;
    });
    const emitters = Number(emittersRow && emittersRow.n) || 0;
    const payersTracked = (gateRows || []).length;
    const inAdGate = emitters - (payersTracked - belowThresholds); // emitters menos os que ja passaram os limiares

    const adWatch = await selectOne('SELECT COUNT(*) AS views, COUNT(DISTINCT userid) AS users FROM adwatchconfirmation;');

    return {
        cap: EXEMPTION_CAP,
        kpis: {
            exemptCount: exemptCount,
            payingCount: paying,
            consumed: consumed,
            margin: margin,
            nearLimit: nearLimit,
            inAdGate: Math.max(0, inAdGate),
            adWatchViews: Number(adWatch && adWatch.views) || 0,
            adWatchUsers: Number(adWatch && adWatch.users) || 0
        },
        exemptList: exemptList
    };
}

module.exports = { inflows, commissions, exemptions };
