// Interruptores de manutencao -- lado do portal. Escreve na tabela
// platformswitch (propria do portal, como adminuserrole) + auditoria, e
// sinaliza o sexpressserver para recarregar a cache.

const { query } = require('../db/pool');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

// Fonte unica da lista de escopos para a UI. A logica do que cada escopo
// bloqueia vive no sexpressserver (v2/maintenance/maintenance.js).
const SCOPES = [
    { scope: 'internal', label: 'Toda a app do cliente (/internal)', group: 'Camadas' },
    { scope: 'external', label: 'Toda a API de parceiros (/external)', group: 'Camadas' },
    { scope: 'loyalty', label: 'Fidelizacao e gamificacao', group: 'Modulos' },
    { scope: 'wallet', label: 'Carteira', group: 'Modulos' },
    { scope: 'company', label: 'Cadastro de empresas', group: 'Modulos' },
    { scope: 'customer', label: 'Cadastro de clientes', group: 'Modulos' },
    { scope: 'signup', label: 'Cadastro de novos utilizadores', group: 'Accoes' },
    { scope: 'emission', label: 'Emissao de documentos', group: 'Accoes' }
];
const KNOWN = SCOPES.map((s) => s.scope);

// datetime-local ("YYYY-MM-DDTHH:mm") -> "YYYY-MM-DD HH:mm:00" LITERAL.
// Sem round-trip por Date (evita a conversao para UTC): a janela e hora de
// parede e e comparada com o NOW() do MySQL, tal como o resto.
function fmtDt(v) {
    if (!v) return null;
    var s = String(v).trim().replace('T', ' ');
    if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s)) return null;
    return s.length === 16 ? (s + ':00') : s.slice(0, 19);
}

async function list() {
    const rows = await query('SELECT scope, state, message, windowstart, windowend, updateduserid, statusdate FROM platformswitch;');
    const byScope = {};
    (rows || []).forEach((r) => { byScope[String(r.scope)] = r; });

    return SCOPES.map((def) => {
        const r = byScope[def.scope];
        return {
            scope: def.scope,
            label: def.label,
            group: def.group,
            state: r ? Number(r.state) : 1,
            message: r ? (r.message || '') : '',
            windowstart: r ? r.windowstart : null,
            windowend: r ? r.windowend : null,
            updatedBy: r ? String(r.updateduserid) : null,
            updatedAt: r ? r.statusdate : null
        };
    });
}

async function set(scope, input, operator, ip) {
    scope = String(scope || '').trim();
    if (KNOWN.indexOf(scope) === -1) return { ok: false, msg: 'Escopo desconhecido.' };

    const state = Number(input && input.state) === 0 ? 0 : 1;
    const message = String((input && input.message) || '').slice(0, 500);
    const ws = fmtDt(input && input.windowstart);
    const we = fmtDt(input && input.windowend);

    const before = await query('SELECT state, message, windowstart, windowend FROM platformswitch WHERE scope = ? LIMIT 1;', [scope]);
    const prev = before && before[0] ? before[0] : null;

    await query(
        'INSERT INTO platformswitch (scope, state, message, windowstart, windowend, updateduserid) '
        + 'VALUES (?, ?, ?, ?, ?, ?) '
        + 'ON DUPLICATE KEY UPDATE state = VALUES(state), message = VALUES(message), '
        + 'windowstart = VALUES(windowstart), windowend = VALUES(windowend), '
        + 'updateduserid = VALUES(updateduserid), statusdate = NOW();',
        [scope, state, message, ws, we, String(operator && operator.userid || -1)]
    );

    await writeAudit({
        operatoruserid: operator && operator.userid, operatorrole: operator && operator.role,
        action: 'maintenance.set', target: scope,
        before: prev, after: { state: state, message: message, windowstart: ws, windowend: we }, ip: ip
    });

    // sinaliza o sexpressserver (best-effort -- o TTL apanha na mesma)
    let reloaded = false;
    try {
        const r = await sexpressAdmin.reloadMaintenance();
        reloaded = !!(r && Number(r.status) === 1);
    } catch (e) {
        console.error('[maintenance] reload signal falhou:', e && e.message);
    }

    return { ok: true, state: state, reloaded: reloaded };
}

module.exports = { SCOPES, list, set };
