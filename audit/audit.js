// Registo de auditoria. Toda a accao de escrita do portal chama writeAudit()
// antes de responder. Append-only -- ver migracao 0016 (adminauditlog).

const { query } = require('../db/pool');

function toText(v) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string') return v;
    try {
        return JSON.stringify(v);
    } catch (e) {
        return String(v);
    }
}

// entry: { operatoruserid, operatorrole, action, target, before, after, ip }
async function writeAudit(entry) {
    try {
        await query(
            'INSERT INTO adminauditlog '
            + '(operatoruserid, operatorrole, action, target, payloadbefore, payloadafter, ipaddress) '
            + 'VALUES (?, ?, ?, ?, ?, ?, ?);',
            [
                String(entry.operatoruserid || '-1'),
                String(entry.operatorrole || ''),
                String(entry.action || ''),
                String(entry.target || ''),
                toText(entry.before),
                toText(entry.after),
                String(entry.ip || '')
            ]
        );
    } catch (e) {
        // Nunca deixar a auditoria rebentar o pedido -- mas deixar rasto no log.
        console.error('[audit] falha a gravar:', entry && entry.action, e && e.message);
    }
}

module.exports = { writeAudit };
