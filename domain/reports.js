// Relatorios de negocio -- 100% leitura, agregacao sobre a BD do Sexpress.
// Sem billing SaaS / churn / receita-por-plano (dados de plano vivem no central).

const { select, selectOne } = require('../db/readonly');

function months(input) {
    const n = parseInt(input && input.months, 10);
    if ([6, 12, 24].indexOf(n) !== -1) return n;
    return 12;
}

// serie mensal de contagens de <table>.<dateCol> nos ultimos N meses
async function monthlySeries(table, dateCol, n) {
    return select(
        'SELECT DATE_FORMAT(' + dateCol + ', \'%Y-%m\') AS m, COUNT(*) AS n '
        + 'FROM ' + table + ' '
        + 'WHERE ' + dateCol + ' >= DATE_SUB(DATE_FORMAT(CURDATE(), \'%Y-%m-01\'), INTERVAL ? MONTH) '
        + 'GROUP BY m ORDER BY m;',
        [n - 1]
    );
}

// preenche meses em falta com 0 para o grafico
function fillMonths(rows, n) {
    const byM = {};
    (rows || []).forEach((r) => { byM[r.m] = Number(r.n); });
    const out = [];
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - (n - 1));
    for (let i = 0; i < n; i++) {
        const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
        out.push({ label: key, value: byM[key] || 0 });
        d.setMonth(d.getMonth() + 1);
    }
    return out;
}

async function overview(input) {
    const n = months(input);

    const counts = await selectOne(
        'SELECT '
        + '(SELECT COUNT(*) FROM company) AS companies, '
        + '(SELECT COUNT(*) FROM systemuser) AS users, '
        + '(SELECT COUNT(*) FROM customer) AS customers, '
        + '(SELECT COUNT(*) FROM invoice) AS invoices, '
        + '(SELECT COALESCE(SUM(totalInvoice),0) FROM invoice) AS invoiceValue, '
        + '(SELECT COUNT(DISTINCT companyid) FROM invoice) AS companiesWithInvoice, '
        + '(SELECT COUNT(*) FROM company WHERE electronicinvoiceadhesionstatus = 2) AS agtAdhered;'
    );

    // variacao: novos registos nos ultimos 30d vs 30d anteriores
    const delta = await selectOne(
        'SELECT '
        + '(SELECT COUNT(*) FROM company WHERE entrydate >= DATE_SUB(NOW(), INTERVAL 30 DAY)) AS companies30, '
        + '(SELECT COUNT(*) FROM company WHERE entrydate >= DATE_SUB(NOW(), INTERVAL 60 DAY) AND entrydate < DATE_SUB(NOW(), INTERVAL 30 DAY)) AS companiesPrev30, '
        + '(SELECT COUNT(*) FROM invoice WHERE systementrydate >= DATE_SUB(NOW(), INTERVAL 30 DAY)) AS invoices30, '
        + '(SELECT COUNT(*) FROM invoice WHERE systementrydate >= DATE_SUB(NOW(), INTERVAL 60 DAY) AND systementrydate < DATE_SUB(NOW(), INTERVAL 30 DAY)) AS invoicesPrev30;'
    );

    const growth = {
        companies: fillMonths(await monthlySeries('company', 'entrydate', n), n),
        users: fillMonths(await monthlySeries('systemuser', 'entrydate', n), n),
        customers: fillMonths(await monthlySeries('customer', 'entrydate', n), n),
        invoices: fillMonths(await monthlySeries('invoice', 'systementrydate', n), n)
    };

    const ttf = await selectOne(
        'SELECT ROUND(AVG(DATEDIFF(fi.first, c.entrydate))) AS days '
        + 'FROM company c '
        + 'JOIN (SELECT companyid, MIN(invoicedate) AS first FROM invoice GROUP BY companyid) fi '
        + '  ON fi.companyid = c.companyid;'
    );

    const seg = await selectOne(
        'SELECT '
        + 'SUM(CASE WHEN li.last IS NULL THEN 1 ELSE 0 END) AS noinvoice, '
        + 'SUM(CASE WHEN li.last >= DATE_SUB(CURDATE(), INTERVAL 90 DAY) THEN 1 ELSE 0 END) AS active, '
        + 'SUM(CASE WHEN li.last IS NOT NULL AND li.last < DATE_SUB(CURDATE(), INTERVAL 90 DAY) THEN 1 ELSE 0 END) AS dormant '
        + 'FROM company c '
        + 'LEFT JOIN (SELECT companyid, MAX(invoicedate) AS last FROM invoice GROUP BY companyid) li '
        + '  ON li.companyid = c.companyid;'
    );

    const billingMonthly = await select(
        'SELECT DATE_FORMAT(invoicedate, \'%Y-%m\') AS m, COUNT(*) AS n, COALESCE(SUM(totalInvoice),0) AS v '
        + 'FROM invoice '
        + 'WHERE invoicedate >= DATE_SUB(DATE_FORMAT(CURDATE(), \'%Y-%m-01\'), INTERVAL ? MONTH) '
        + 'GROUP BY m ORDER BY m;',
        [n - 1]
    );
    const bmByM = {};
    billingMonthly.forEach((r) => { bmByM[r.m] = { n: Number(r.n), v: Number(r.v) }; });
    const billingSeries = fillMonths([], n).map((x) => ({
        label: x.label,
        count: (bmByM[x.label] || {}).n || 0,
        value: (bmByM[x.label] || {}).v || 0
    }));

    const byType = await select(
        'SELECT invoicetype AS type, COUNT(*) AS n, COALESCE(SUM(totalInvoice),0) AS v FROM invoice GROUP BY invoicetype ORDER BY v DESC;'
    );

    const wallet = await select(
        'SELECT operationtstatus AS st, COUNT(*) AS n, COALESCE(SUM(amount),0) AS v FROM walletdeposit GROUP BY operationtstatus;'
    );
    const walletMap = { pending: { n: 0, v: 0 }, approved: { n: 0, v: 0 }, canceled: { n: 0, v: 0 } };
    (wallet || []).forEach((r) => {
        const k = Number(r.st) === 1 ? 'approved' : (Number(r.st) === 3 ? 'canceled' : 'pending');
        walletMap[k].n += Number(r.n);
        walletMap[k].v += Number(r.v);
    });

    const loyalty = await selectOne(
        'SELECT COUNT(DISTINCT userid) AS usersWithLedger, COALESCE(SUM(points),0) AS netPoints FROM loyalty_ledger;'
    ).catch(() => ({ usersWithLedger: 0, netPoints: 0 }));

    const activeUsers = await selectOne(
        'SELECT '
        + '(SELECT COUNT(DISTINCT userid) FROM usersession WHERE sessiontime >= DATE_SUB(NOW(), INTERVAL 7 DAY)) AS d7, '
        + '(SELECT COUNT(DISTINCT userid) FROM usersession WHERE sessiontime >= DATE_SUB(NOW(), INTERVAL 30 DAY)) AS d30;'
    );

    const totalCompanies = Number(counts.companies) || 0;
    const withInvoice = Number(counts.companiesWithInvoice) || 0;

    return {
        months: n,
        kpis: {
            companies: totalCompanies,
            users: Number(counts.users) || 0,
            customers: Number(counts.customers) || 0,
            invoices: Number(counts.invoices) || 0,
            invoiceValue: Number(counts.invoiceValue) || 0,
            activationRate: totalCompanies ? Math.round((withInvoice / totalCompanies) * 100) : 0,
            agtAdheredRate: totalCompanies ? Math.round((Number(counts.agtAdhered) / totalCompanies) * 100) : 0,
            newCompanies30: Number(delta.companies30) || 0,
            newCompaniesPrev30: Number(delta.companiesPrev30) || 0,
            invoices30: Number(delta.invoices30) || 0,
            invoicesPrev30: Number(delta.invoicesPrev30) || 0
        },
        growth: growth,
        activation: {
            totalCompanies: totalCompanies,
            withInvoice: withInvoice,
            avgDaysToFirstInvoice: ttf && ttf.days != null ? Number(ttf.days) : null,
            segments: {
                active: Number(seg && seg.active) || 0,
                dormant: Number(seg && seg.dormant) || 0,
                noinvoice: Number(seg && seg.noinvoice) || 0
            }
        },
        billing: {
            series: billingSeries,
            byType: (byType || []).map((r) => ({ type: r.type, count: Number(r.n), value: Number(r.v) })),
            avgTicket: (Number(counts.invoices) > 0) ? Math.round(Number(counts.invoiceValue) / Number(counts.invoices)) : 0
        },
        wallet: walletMap,
        loyalty: {
            usersWithLedger: Number(loyalty && loyalty.usersWithLedger) || 0,
            netPoints: Number(loyalty && loyalty.netPoints) || 0
        },
        activeUsers: { d7: Number(activeUsers.d7) || 0, d30: Number(activeUsers.d30) || 0 }
    };
}

async function companiesBySegment(segment) {
    let having;
    if (segment === 'active') having = 'li.last >= DATE_SUB(CURDATE(), INTERVAL 90 DAY)';
    else if (segment === 'dormant') having = 'li.last IS NOT NULL AND li.last < DATE_SUB(CURDATE(), INTERVAL 90 DAY)';
    else having = 'li.last IS NULL'; // noinvoice

    const rows = await select(
        'SELECT c.companyid, c.companyname, c.entrydate, li.last AS lastInvoiceDate, COALESCE(li.n,0) AS invoiceCount '
        + 'FROM company c '
        + 'LEFT JOIN (SELECT companyid, MAX(invoicedate) AS last, COUNT(*) AS n FROM invoice GROUP BY companyid) li '
        + '  ON li.companyid = c.companyid '
        + 'WHERE ' + having + ' '
        + 'ORDER BY li.last IS NULL, li.last ASC, c.entrydate ASC;'
    );
    return (rows || []).map((r) => ({
        companyid: String(r.companyid),
        companyname: r.companyname || '',
        entrydate: r.entrydate,
        lastInvoiceDate: r.lastInvoiceDate || null,
        invoiceCount: Number(r.invoiceCount) || 0
    }));
}

async function topCompanies(input) {
    const metric = (input && input.metric) === 'count' ? 'count' : 'value';
    let limit = parseInt(input && input.limit, 10);
    if (!Number.isFinite(limit) || limit < 1 || limit > 100) limit = 20;
    const orderBy = metric === 'count' ? 'invoiceCount' : 'invoiceValue';

    const rows = await select(
        'SELECT c.companyid, c.companyname, COUNT(i.id) AS invoiceCount, COALESCE(SUM(i.totalInvoice),0) AS invoiceValue, '
        + 'MAX(i.invoicedate) AS lastInvoiceDate '
        + 'FROM company c JOIN invoice i ON i.companyid = c.companyid '
        + 'GROUP BY c.companyid, c.companyname '
        + 'ORDER BY ' + orderBy + ' DESC LIMIT ?;',
        [limit]
    );
    return (rows || []).map((r) => ({
        companyid: String(r.companyid),
        companyname: r.companyname || '',
        invoiceCount: Number(r.invoiceCount) || 0,
        invoiceValue: Number(r.invoiceValue) || 0,
        lastInvoiceDate: r.lastInvoiceDate || null
    }));
}

module.exports = { overview, companiesBySegment, topCompanies };
