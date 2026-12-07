// Painel operacional -- agregacoes de leitura directa + estado dos crons.

const fs = require('fs');
const path = require('path');
const { select, selectOne } = require('../db/readonly');

const CRON_LOG_DIR = path.join(__dirname, '..', '..', '..', 'sexpressserver', 'scripts');
const CRONS = [
    { key: 'notifications', label: 'Notificacoes', file: 'notifications_cron.log' },
    { key: 'digests', label: 'Digests', file: 'digests_cron.log' },
    { key: 'loyalty_expire', label: 'Expiracao de pontos', file: 'loyalty_expire_cron.log' },
    { key: 'pay_anytime', label: 'Pay Anytime', file: 'pay_anytime_cron.log' }
];

function cronStatus() {
    return CRONS.map((c) => {
        const full = path.join(CRON_LOG_DIR, c.file);
        try {
            const st = fs.statSync(full);
            const ageH = (Date.now() - st.mtimeMs) / 3600000;
            return {
                key: c.key, label: c.label,
                lastRun: st.mtime.toISOString(),
                stale: ageH > 26 // corre 1x/dia -> mais de ~26h sem tocar = suspeito
            };
        } catch (e) {
            return { key: c.key, label: c.label, lastRun: null, stale: true };
        }
    });
}

async function getOverview() {
    const counts = await selectOne(
        'SELECT '
        + '(SELECT COUNT(*) FROM company) AS companies, '
        + '(SELECT COUNT(*) FROM systemuser) AS users, '
        + '(SELECT COUNT(*) FROM customer) AS customers, '
        + '(SELECT COUNT(*) FROM invoice) AS invoices, '
        + '(SELECT COUNT(*) FROM usersession WHERE onlinestatus = 1) AS activeSessions;'
    );

    const today = await selectOne(
        'SELECT COUNT(*) AS n, COALESCE(SUM(totalInvoice), 0) AS total '
        + 'FROM invoice WHERE DATE(systementrydate) = CURDATE();'
    );

    const last7Invoices = await select(
        'SELECT DATE(systementrydate) AS d, COUNT(*) AS n '
        + 'FROM invoice WHERE systementrydate >= DATE_SUB(CURDATE(), INTERVAL 6 DAY) '
        + 'GROUP BY DATE(systementrydate) ORDER BY d;'
    );

    const agtRejections = await selectOne(
        'SELECT COUNT(*) AS n FROM electronicrejecteddocument '
        + 'WHERE entrydate >= DATE_SUB(NOW(), INTERVAL 7 DAY);'
    );

    const recentAudit = await select(
        'SELECT operatoruserid, operatorrole, action, target, ipaddress, entrydate '
        + 'FROM adminauditlog ORDER BY id DESC LIMIT 10;'
    );

    const newCompanies30 = await selectOne(
        'SELECT COUNT(*) AS n FROM company WHERE entrydate >= DATE_SUB(NOW(), INTERVAL 30 DAY);'
    );

    return {
        counts: counts || {},
        today: { count: Number(today && today.n) || 0, total: Number(today && today.total) || 0 },
        last7Invoices: last7Invoices || [],
        agtRejections7d: Number(agtRejections && agtRejections.n) || 0,
        newCompanies30d: Number(newCompanies30 && newCompanies30.n) || 0,
        recentAudit: recentAudit || [],
        crons: cronStatus()
    };
}

module.exports = { getOverview };
