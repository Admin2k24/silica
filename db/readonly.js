// Helpers de leitura sobre o pool MySQL. Tudo SELECT -- as unicas escritas do
// portal (adminuserrole, adminauthcode, adminauditlog) usam directamente
// db/pool.js.

const { query } = require('./pool');

function select(sql, args) {
    return query(sql, args || []);
}

async function selectOne(sql, args) {
    const rows = await query(sql, args || []);
    return (rows && rows[0]) || null;
}

// page/limit saneados. limit entre 1 e max (default 100).
function pageParams(input, max) {
    const cap = max || 100;
    let page = parseInt(input && input.page, 10);
    let limit = parseInt(input && input.limit, 10);
    if (!Number.isFinite(page) || page < 1) page = 1;
    if (!Number.isFinite(limit) || limit < 1) limit = 20;
    if (limit > cap) limit = cap;
    return { page, limit, offset: (page - 1) * limit };
}

// Executa a query paginada + a contagem. baseSql SEM LIMIT nem ORDER BY;
// orderBy e uma string ja validada pelo chamador (nunca vem do utilizador).
async function paginate({ baseSql, countSql, args, orderBy, input, max }) {
    const { page, limit, offset } = pageParams(input, max);
    const rows = await query(
        baseSql + (orderBy ? ' ORDER BY ' + orderBy : '') + ' LIMIT ? OFFSET ?',
        (args || []).concat([limit, offset])
    );
    const c = await selectOne(countSql, args || []);
    const total = c ? Number(c.total || c.n || Object.values(c)[0] || 0) : 0;
    return { rows, total, page, limit, pages: Math.max(1, Math.ceil(total / limit)) };
}

// "%termo%" seguro para LIKE (escapa % _ \).
function likeTerm(q) {
    return '%' + String(q || '').replace(/[\\%_]/g, (m) => '\\' + m).trim() + '%';
}

module.exports = { select, selectOne, paginate, pageParams, likeTerm };
