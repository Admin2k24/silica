// Documentos emitidos por um utilizador ou por uma empresa.
//
// Junta num so sitio invoice (FT/FR/VD), workingdocument (PP/OR), creditnote (NC)
// e payment (RC), via SQL directo read-only sobre a BD do Sexpress -- as accoes
// getDocumentList/getPaymentList do sale_sexpress exigem sessao de utilizador e
// nao servem ao portal.
//
// Datas: filtra por systementrydate (sargable, indexado); mostra/ordena por
// invoicedate (string "YYYY-MM-DDTHH:mm:ss").

const config = require('../config');
const { select, selectOne, pageParams } = require('../db/readonly');
const { resolveRange } = require('../util/dates');

// Replicado de sexpressserver/v2/sale/sale_sexpress.js:22-27.
const DOC_TYPE_LABEL = {
    FT: 'Factura', FR: 'Factura-Recibo', RC: 'Recibo', NC: 'Nota de Crédito',
    PP: 'Proforma', OR: 'Orçamento', VD: 'Venda a Dinheiro'
};

const STATUS_LABEL = { N: 'normal', A: 'anulado' };

// Cada fonte: nome, coluna de total, coluna de estado, tipos que cobre.
const SOURCES = [
    { src: 'invoice', table: 'invoice', total: 'totalInvoice', status: 'invoicestatus', types: ['FT', 'FR', 'VD'] },
    { src: 'workingdocument', table: 'workingdocument', total: 'totalInvoice', status: 'invoicestatus', types: ['PP', 'OR'] },
    { src: 'creditnote', table: 'creditnote', total: 'totalInvoice', status: 'invoicestatus', types: ['NC'] },
    { src: 'payment', table: 'payment', total: 'grosstotal', status: 'paymentstatus', types: ['RC'] }
];

function shape(row) {
    const type = String(row.invoicetype || '').toUpperCase();
    const st = String(row.status || '').toUpperCase();
    const printnumber = row.printnumber ? String(row.printnumber) : '';
    return {
        src: row.src,
        id: String(row.id),
        number: row.invoicenumber || '',
        type: type,
        typeLabel: DOC_TYPE_LABEL[type] || 'Documento',
        date: row.invoicedate || null,
        systementrydate: row.systementrydate || null,
        total: Number(row.total) || 0,
        customerName: row.customername || '',
        customerTaxid: row.customertaxid || '',
        status: st,
        statusLabel: STATUS_LABEL[st] || (st || '—'),
        printnumber: printnumber,
        printUrl: printnumber ? (config.clientAppBaseUrl + '/printform/sale.html?pn=' + encodeURIComponent(printnumber)) : null
    };
}

// Constroi uma subconsulta normalizada + os seus args, ou null se o filtro de
// tipo a exclui.
function subquery(source, scope, filters) {
    if (filters.type && source.types.indexOf(filters.type) === -1) return null;

    const conds = [scope.col + ' = ?'];
    const args = [scope.val];

    conds.push('systementrydate >= ? AND systementrydate < ? + INTERVAL 1 DAY');
    args.push(filters.from, filters.to);

    if (filters.type) {
        conds.push('invoicetype = ?');
        args.push(filters.type);
    }
    if (filters.status) {
        conds.push('UPPER(' + source.status + ') = ?');
        args.push(filters.status);
    }
    if (filters.q) {
        conds.push('(invoicenumber LIKE ? OR customername LIKE ? OR customertaxid LIKE ?)');
        const like = '%' + filters.q + '%';
        args.push(like, like, like);
    }

    const sql = "SELECT '" + source.src + "' AS src, id, invoicenumber, invoicetype, invoicedate, "
        + 'systementrydate, ' + source.total + ' AS total, customername, customertaxid, '
        + source.status + ' AS status, printnumber, companyid, userid '
        + 'FROM ' + source.table + ' WHERE ' + conds.join(' AND ');
    return { sql, args };
}

async function list(input) {
    input = input || {};

    const scope = (/^\d+$/.test(String(input.userid)))
        ? { col: 'userid', val: String(input.userid) }
        : (/^\d+$/.test(String(input.companyid)))
            ? { col: 'companyid', val: String(input.companyid) }
            : null;
    if (!scope) return { error: 'Indique o utilizador ou a empresa.' };

    const rng = resolveRange(input, 30);
    const type = /^[A-Za-z]{2}$/.test(String(input.type || '')) ? String(input.type).toUpperCase() : '';
    const status = /^[NA]$/i.test(String(input.status || '')) ? String(input.status).toUpperCase() : '';
    const q = String(input.q || '').replace(/[\\%_]/g, (m) => '\\' + m).trim();
    const filters = { from: rng.from, to: rng.to, type, status, q };

    const parts = [];
    const partArgs = [];
    SOURCES.forEach((s) => {
        const p = subquery(s, scope, filters);
        if (p) { parts.push(p.sql); partArgs.push.apply(partArgs, p.args); }
    });
    if (!parts.length) return { rows: [], total: 0, page: 1, limit: 20, pages: 1, kpis: { count: 0, total: 0, anulled: 0 } };

    const union = parts.join(' UNION ALL ');
    const { page, limit, offset } = pageParams(input, 200);

    const rows = await select(
        'SELECT * FROM (' + union + ') t ORDER BY t.invoicedate DESC, t.id DESC LIMIT ? OFFSET ?;',
        partArgs.concat([limit, offset])
    );

    const agg = await selectOne(
        'SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS amount, '
        + "COALESCE(SUM(CASE WHEN UPPER(status) = 'A' THEN 1 ELSE 0 END), 0) AS anulled "
        + 'FROM (' + union + ') t;',
        partArgs
    );
    const total = Number(agg && agg.n) || 0;

    return {
        rows: rows.map(shape),
        total: total,
        page: page,
        limit: limit,
        pages: Math.max(1, Math.ceil(total / limit)),
        kpis: {
            count: total,
            total: Number(agg && agg.amount) || 0,
            anulled: Number(agg && agg.anulled) || 0
        }
    };
}

module.exports = { list, DOC_TYPE_LABEL };
