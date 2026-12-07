// Ficha 360 de uma empresa: junta empresa + utilizadores + facturas recentes
// + rejeicoes AGT + eventos de auditoria que a mencionam.

const { select, selectOne } = require('../db/readonly');

async function get(companyid) {
    const cid = String(companyid);
    const company = await selectOne('SELECT * FROM company WHERE companyid = ? LIMIT 1;', [cid]);
    if (!company) return null;

    const users = await select(
        'SELECT userid, userfullname, email, phone, accountstatus, billingprofile, entrydate '
        + 'FROM systemuser WHERE companyid = ? ORDER BY entrydate DESC LIMIT 50;',
        [cid]
    );

    const invoiceStats = await selectOne(
        'SELECT COUNT(*) AS n, COALESCE(SUM(totalInvoice), 0) AS total, '
        + 'MIN(invoicedate) AS first, MAX(invoicedate) AS last '
        + 'FROM invoice WHERE companyid = ?;',
        [cid]
    );

    const recentInvoices = await select(
        'SELECT invoicetype, invoicenumber, invoicedate, customername, totalInvoice, '
        + 'invoicestatus, electronicsubmissionstatus '
        + 'FROM invoice WHERE companyid = ? ORDER BY invoicedate DESC LIMIT 15;',
        [cid]
    );

    const agtRejections = await select(
        'SELECT invoicetype, rejecteddocumentno, electronicsubmissionstatus, entrydate '
        + 'FROM electronicrejecteddocument WHERE companyid = ? ORDER BY entrydate DESC LIMIT 15;',
        [cid]
    );

    const auditEvents = await select(
        'SELECT operatoruserid, operatorrole, action, target, entrydate '
        + 'FROM adminauditlog WHERE target = ? OR target LIKE ? ORDER BY id DESC LIMIT 20;',
        [cid, '%companyid:' + cid + '%']
    );

    return {
        company,
        users: users || [],
        invoiceStats: {
            count: Number(invoiceStats && invoiceStats.n) || 0,
            total: Number(invoiceStats && invoiceStats.total) || 0,
            first: (invoiceStats && invoiceStats.first) || null,
            last: (invoiceStats && invoiceStats.last) || null
        },
        recentInvoices: recentInvoices || [],
        agtRejections: agtRejections || [],
        auditEvents: auditEvents || []
    };
}

module.exports = { get };
