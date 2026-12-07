// Comunicacoes (Fase 4).
//
//   broadcast()        -> aviso de sistema a todos os utilizadores, via
//                         /admin/v1/notification sendSystemBroadcast. Disparo
//                         assincrono: o loop percorre ~19k utilizadores no
//                         sexpressserver; nao se espera pela resposta.
//   broadcastHistory() -> avisos ja enviados (notificationlog + assunto do audit).
//   activity()         -> painel so-leitura: volume por tipo, serie diaria,
//                         newsletters, opt-outs, alcance. SQL directo.
//   optOuts()          -> quem desligou categorias (notificationpreference=0).
//
// Datas: sempre pelo relogio do MySQL (NOW() - INTERVAL ? DAY). Zero migracao,
// sexpressserver intocado.

const { select, selectOne, paginate, likeTerm } = require('../db/readonly');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

const BROADCAST_CODE = 'SYSTEM_BROADCAST';

function cleanCode(v) {
    return String(v || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40);
}

async function broadcast(input, operator, ip) {
    const code = cleanCode(input && input.code);
    const subject = String((input && input.subject) || '').trim();
    const body = String((input && input.body) || '').trim();

    if (!code) return { ok: false, msg: 'Indique um codigo para o aviso (ex.: AVISO-20260903-1).' };
    if (!subject) return { ok: false, msg: 'Indique o assunto.' };
    if (!body) return { ok: false, msg: 'Indique o corpo do aviso.' };

    // Regista primeiro -- e aqui que fica o assunto/corpo (o sendSystemBroadcast
    // so grava contagens em notificationlog).
    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: 'broadcast.send', target: code,
        after: { subject: subject, bodyPreview: body.slice(0, 500) },
        ip: ip
    });

    // Fire-and-forget: NAO esperar. O loop no sexpressserver demora horas.
    sexpressAdmin.callAction('notification', 'sendSystemBroadcast',
        { code: code, subject: subject, body: body },
        { userid: operator.userid, role: operator.role }
    ).then((r) => {
        if (!r || Number(r.status) !== 1) {
            console.error('[communications] sendSystemBroadcast devolveu', JSON.stringify(r));
        } else {
            console.log('[communications] broadcast ' + code + ' -> ' + JSON.stringify(r));
        }
    }).catch((e) => console.error('[communications] sendSystemBroadcast', e && e.message));

    return { ok: true, code: code };
}

async function broadcastHistory() {
    const rows = await select(
        'SELECT refkey AS code, COUNT(*) AS recipients, MIN(entrydate) AS startedat, MAX(entrydate) AS lastat '
        + 'FROM notificationlog WHERE code = ? GROUP BY refkey ORDER BY startedat DESC LIMIT 50;',
        [BROADCAST_CODE]
    );
    // assunto: a linha de auditoria mais recente para cada code
    const audit = await select(
        "SELECT target AS code, payloadafter, entrydate FROM adminauditlog "
        + "WHERE action = 'broadcast.send' ORDER BY id DESC;"
    );
    const subjectByCode = {};
    (audit || []).forEach((a) => {
        if (subjectByCode[a.code] !== undefined) return;
        let subj = '';
        try { subj = (JSON.parse(a.payloadafter) || {}).subject || ''; } catch (e) { /* noop */ }
        subjectByCode[a.code] = subj;
    });

    // avisos que estao no audit mas ainda sem nenhuma linha em notificationlog
    // (gateway em baixo, ou envio a comecar) -- mostrar tambem.
    const seen = {};
    const out = (rows || []).map((r) => {
        seen[r.code] = true;
        return {
            code: r.code,
            subject: subjectByCode[r.code] || '',
            recipients: Number(r.recipients) || 0,
            startedat: r.startedat,
            lastat: r.lastat
        };
    });
    (audit || []).forEach((a) => {
        if (seen[a.code]) return;
        seen[a.code] = true;
        let subj = '';
        try { subj = (JSON.parse(a.payloadafter) || {}).subject || ''; } catch (e) { /* noop */ }
        out.push({ code: a.code, subject: subj, recipients: 0, startedat: a.entrydate, lastat: a.entrydate });
    });
    out.sort((a, b) => new Date(b.startedat) - new Date(a.startedat));
    return out.slice(0, 50);
}

function clampDays(d) {
    const n = parseInt(d, 10);
    if (n === 7 || n === 30 || n === 90) return n;
    return 30;
}

function fillSeries(rows, days) {
    const byDay = {};
    (rows || []).forEach((r) => { byDay[String(r.d).slice(0, 10)] = Number(r.n) || 0; });
    const out = [];
    const start = new Date();
    start.setDate(start.getDate() - (days - 1));
    for (let i = 0; i < days; i++) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        const key = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
        out.push({ label: key.slice(5), value: byDay[key] || 0 });
    }
    return out;
}

async function activity(input) {
    const days = clampDays(input && input.days);

    const byType = await select(
        'SELECT code, COUNT(*) AS n, MAX(entrydate) AS last FROM notificationlog '
        + 'WHERE entrydate >= NOW() - INTERVAL ? DAY GROUP BY code ORDER BY n DESC;',
        [days]
    );
    const seriesRows = await select(
        'SELECT DATE(entrydate) AS d, COUNT(*) AS n FROM notificationlog '
        + 'WHERE entrydate >= NOW() - INTERVAL ? DAY GROUP BY d ORDER BY d;',
        [days]
    );
    const newsletters = await select(
        'SELECT newsletterid, COUNT(*) AS sent, COALESCE(SUM(openstatus),0) AS opens, '
        + 'COALESCE(SUM(clickstatus),0) AS clicks FROM newslettersent '
        + 'GROUP BY newsletterid ORDER BY newsletterid DESC LIMIT 40;'
    );
    const optOutRows = await select(
        'SELECT category, COUNT(*) AS n FROM notificationpreference WHERE enabled = 0 GROUP BY category;'
    );
    const legacyOptOut = await selectOne('SELECT COUNT(*) AS n FROM newsletter WHERE newslettersubscrib = 0;');
    const reachable = await selectOne("SELECT COUNT(*) AS n FROM systemuser WHERE email <> '';");
    const pushUsers = await selectOne('SELECT COUNT(DISTINCT userid) AS n FROM webpushsubscrition WHERE subscriptionstatus = 1;');

    const series = fillSeries(seriesRows, days);
    const totalSent = series.reduce((a, x) => a + x.value, 0);
    const optOutByCategory = (optOutRows || []).map((r) => ({ category: r.category, count: Number(r.n) || 0 }));
    const optOutTotal = optOutByCategory.reduce((a, x) => a + x.count, 0);

    return {
        days: days,
        kpis: {
            sent: totalSent,
            reachable: Number(reachable && reachable.n) || 0,
            optOuts: optOutTotal,
            legacyOptOuts: Number(legacyOptOut && legacyOptOut.n) || 0,
            pushUsers: Number(pushUsers && pushUsers.n) || 0
        },
        series: series,
        byType: (byType || []).map((r) => ({ code: r.code, count: Number(r.n) || 0, last: r.last })),
        newsletters: (newsletters || []).map((r) => {
            const sent = Number(r.sent) || 0;
            const opens = Number(r.opens) || 0;
            const clicks = Number(r.clicks) || 0;
            return {
                newsletterid: String(r.newsletterid),
                sent: sent,
                opens: opens,
                clicks: clicks,
                openRate: sent ? Math.round((opens / sent) * 100) : 0,
                clickRate: sent ? Math.round((clicks / sent) * 100) : 0
            };
        }),
        optOutByCategory: optOutByCategory
    };
}

async function optOuts(input) {
    input = input || {};
    const q = String(input.q || '').trim();
    let where = ' WHERE p.enabled = 0';
    const args = [];
    if (q) {
        where += ' AND (u.userfullname LIKE ? OR u.email LIKE ?)';
        const t = likeTerm(q);
        args.push(t, t);
    }
    const from = 'FROM notificationpreference p LEFT JOIN systemuser u ON u.userid = p.userid' + where;
    return paginate({
        baseSql: 'SELECT p.userid, u.userfullname, u.email, p.category, p.channel, p.statusdate ' + from,
        countSql: 'SELECT COUNT(*) AS total ' + from,
        args: args,
        orderBy: 'p.statusdate DESC',
        input: input
    });
}

module.exports = { broadcast, broadcastHistory, activity, optOuts };
