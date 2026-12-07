// Auditoria -- leitura da tabela adminauditlog (append-only, escrita por audit/audit.js).

const { select, paginate, likeTerm } = require('../db/readonly');

async function list(input) {
    const where = [];
    const args = [];

    if (input && input.operator) {
        where.push('operatoruserid = ?');
        args.push(String(input.operator));
    }
    if (input && input.action) {
        where.push('action LIKE ?');
        args.push(likeTerm(input.action));
    }
    if (input && input.from) {
        where.push('entrydate >= ?');
        args.push(String(input.from));
    }
    if (input && input.to) {
        where.push('entrydate <= ?');
        args.push(String(input.to) + ' 23:59:59');
    }

    const whereSql = where.length ? (' WHERE ' + where.join(' AND ')) : '';

    return paginate({
        baseSql: 'SELECT id, operatoruserid, operatorrole, action, target, ipaddress, entrydate FROM adminauditlog' + whereSql,
        countSql: 'SELECT COUNT(*) AS total FROM adminauditlog' + whereSql,
        args,
        orderBy: 'id DESC',
        input
    });
}

// Lista de accoes distintas, para o filtro da UI.
async function actions() {
    const rows = await select('SELECT DISTINCT action FROM adminauditlog ORDER BY action;');
    return (rows || []).map((r) => r.action);
}

module.exports = { list, actions };
