// Relatorios operacionais.
//   - dailyResults: mesma ideia do getSExpresResultList do modulo `api`, mas
//     em SQL directo (a accao devolve `day` como "Wed Aug 02", sem ano).
//   - promoters: via a accao getSExpresCampaignList (devolve campaign.* util).

const { select } = require('../db/readonly');
const { resolveRange } = require('../util/dates');
const sexpressAdmin = require('../sexpress_admin_client');

// from/to validos vindos da view, ou os ultimos 7 dias por defeito.
function dateRange(input) {
    const r = resolveRange(input);
    return { startDate: r.from, endDate: r.to };
}

// Resultados diarios (novos users, activos, facturacao, facturas, proformas, comissoes).
async function dailyResults(input) {
    const { startDate, endDate } = dateRange(input);
    const uid = /^\d+$/.test(String(input && input.userid)) ? String(input.userid) : null;
    const pid = /^\d+$/.test(String(input && input.partnerid)) ? String(input.partnerid) : null;

    const uWhere = (uid ? ' AND U.userid = ?' : '') + (pid ? ' AND U.registerpartnerid = ?' : '');
    const uArgs = [].concat(uid ? [uid] : [], pid ? [pid] : []);

    // Filtro sargable: col >= from AND col < to+1d (nunca DATE(col), que mata o indice).
    const users = await select(
        'SELECT DATE_FORMAT(U.entrydate, \'%Y-%m-%d\') AS day, COUNT(*) AS n '
        + 'FROM systemuser U '
        + 'WHERE U.entrydate >= ? AND U.entrydate < ? + INTERVAL 1 DAY' + uWhere + ' GROUP BY day;',
        [startDate, endDate].concat(uArgs)
    );
    const activity = await select(
        'SELECT DATE_FORMAT(I.systementrydate, \'%Y-%m-%d\') AS day, '
        + 'COUNT(DISTINCT I.userid) AS activeusers, COALESCE(SUM(I.totalInvoice),0) AS billingamount, '
        + 'COUNT(I.id) AS invoices, COALESCE(SUM(I.silicacomission),0) AS silicacomission '
        + 'FROM invoice I JOIN systemuser U ON U.userid = I.userid '
        + 'WHERE I.systementrydate >= ? AND I.systementrydate < ? + INTERVAL 1 DAY' + uWhere + ' GROUP BY day;',
        [startDate, endDate].concat(uArgs)
    );
    const wds = await select(
        'SELECT DATE_FORMAT(WD.systementrydate, \'%Y-%m-%d\') AS day, COUNT(*) AS n '
        + 'FROM workingdocument WD JOIN systemuser U ON U.userid = WD.userid '
        + 'WHERE WD.systementrydate >= ? AND WD.systementrydate < ? + INTERVAL 1 DAY' + uWhere + ' GROUP BY day;',
        [startDate, endDate].concat(uArgs)
    );

    const map = {};
    const ensure = (d) => (map[d] = map[d] || { day: d, users: 0, activeusers: 0, billingamount: 0, invoices: 0, wds: 0, silicacomission: 0 });
    (users || []).forEach((r) => { ensure(r.day).users = Number(r.n) || 0; });
    (activity || []).forEach((r) => {
        const x = ensure(r.day);
        x.activeusers = Number(r.activeusers) || 0;
        x.billingamount = Number(r.billingamount) || 0;
        x.invoices = Number(r.invoices) || 0;
        x.silicacomission = Number(r.silicacomission) || 0;
    });
    (wds || []).forEach((r) => { ensure(r.day).wds = Number(r.n) || 0; });

    return { rows: Object.values(map).sort((a, b) => a.day.localeCompare(b.day)) };
}

// Promotores / campanhas.
async function promoters(input) {
    const { startDate, endDate } = dateRange(input);
    const r = await sexpressAdmin.callAction('api', 'getSExpresCampaignList', {
        startDate: startDate,
        endDate: endDate,
        campaignid: /^\d+$/.test(String(input && input.campaignid)) ? String(input.campaignid) : -1,
        startIdx: 0,
        pageItems: 200
    });
    if (!Array.isArray(r)) return { error: (r && r.msg) || 'Resposta inesperada.' };
    return {
        rows: r.map((c) => ({
            campaignid: String(c.campaignid),
            fullname: c.fullname || '',
            identification: c.identification || '',
            email: c.email || '',
            phone: c.phone || '',
            accountstatus: Number(c.accountstatus),
            users: Number(c.users) || 0,
            entrydate: c.entrydate
        }))
    };
}

module.exports = { dailyResults, promoters };
