// Empresas -- leitura directa da tabela company do Sexpress.
// Identificador de negocio: company.companyid (company.id e so PK interna).
// Cada empresa pertence a um utilizador (company.userid -> systemuser.userid);
// um utilizador pode ter varias empresas.

const { selectOne, paginate, likeTerm } = require('../db/readonly');

const LIST_COLS =
    'c.companyid, c.companyname, c.companytaxid, c.billingemail, c.billingtelephone1, '
    + 'c.billingcity, c.businessline, c.entrydate, c.electronicinvoiceadhesionstatus, '
    + 'c.userid, su.userfullname AS ownerName, su.email AS ownerEmail, su.phone AS ownerPhone, '
    + 'inv.n AS invoiceCount, inv.last AS lastInvoiceDate';

const LIST_FROM =
    'FROM company c '
    + 'LEFT JOIN systemuser su ON su.userid = c.userid '
    + 'LEFT JOIN (SELECT companyid, COUNT(*) n, MAX(invoicedate) last FROM invoice GROUP BY companyid) inv '
    + 'ON inv.companyid = c.companyid';

async function list(input) {
    const q = (input && input.q || '').trim();
    let where = '';
    const args = [];
    if (q) {
        where = ' WHERE (c.companyname LIKE ? OR c.companytaxid LIKE ? OR c.companyid LIKE ? OR c.billingemail LIKE ? '
            + 'OR su.userfullname LIKE ? OR su.email LIKE ? OR su.phone LIKE ?)';
        const t = likeTerm(q);
        args.push(t, t, q + '%', t, t, t, t);
    }
    return paginate({
        baseSql: 'SELECT ' + LIST_COLS + ' ' + LIST_FROM + where,
        countSql: 'SELECT COUNT(*) AS total ' + LIST_FROM + where,
        args,
        orderBy: 'c.entrydate DESC',
        input
    });
}

async function get(companyid) {
    const company = await selectOne('SELECT * FROM company WHERE companyid = ? LIMIT 1;', [String(companyid)]);
    if (!company) return null;

    const stats = await selectOne(
        'SELECT COUNT(*) AS invoiceCount, MAX(invoicedate) AS lastInvoiceDate, '
        + 'COALESCE(SUM(totalInvoice), 0) AS invoiceTotal '
        + 'FROM invoice WHERE companyid = ?;',
        [String(companyid)]
    );
    const userCount = await selectOne('SELECT COUNT(*) AS n FROM systemuser WHERE companyid = ?;', [String(companyid)]);

    let owner = null;
    if (company.userid != null && String(company.userid) !== '' && String(company.userid) !== '0') {
        owner = await selectOne(
            'SELECT userid, userfullname, email, phone, accountstatus FROM systemuser WHERE userid = ? LIMIT 1;',
            [String(company.userid)]
        );
    }

    return {
        company,
        owner,
        stats: {
            invoiceCount: Number(stats && stats.invoiceCount) || 0,
            invoiceTotal: Number(stats && stats.invoiceTotal) || 0,
            lastInvoiceDate: (stats && stats.lastInvoiceDate) || null,
            userCount: Number(userCount && userCount.n) || 0
        }
    };
}

module.exports = { list, get };
