// Intervalo de datas por defeito do portal: ultimos 7 dias (hoje inclusive).
// Usado pelos dominios quando a view nao manda from/to validos -- evita varrer
// tabelas inteiras (invoice, walletvoucher, walletdeposit...) sem filtro util.

const DEFAULT_DAYS = 7;

function pad(n) { return String(n).padStart(2, '0'); }

function ymd(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
}

const isYmd = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}/.test(s);

// { from, to } em YYYY-MM-DD. from = hoje-(days-1), to = hoje.
function defaultDateRange(days) {
    const n = Number.isFinite(days) && days > 0 ? days : DEFAULT_DAYS;
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - (n - 1));
    return { from: ymd(from), to: ymd(to) };
}

// Resolve from/to do input: usa os valores validos, senao cai nos ultimos `days`.
function resolveRange(input, days) {
    const def = defaultDateRange(days);
    const from = isYmd(input && input.from) ? String(input.from).slice(0, 10) : def.from;
    const to = isYmd(input && input.to) ? String(input.to).slice(0, 10) : def.to;
    return { from, to };
}

module.exports = { defaultDateRange, resolveRange, ymd, isYmd, DEFAULT_DAYS };
