// Gestao de papeis locais (adminuserrole). Unica escrita da Fase 1.
//
// Nao ha lista de "utilizadores da equipa" na BD local do Sexpress (os
// operadores vivem no central). Usamos como universo os operadores que ja
// entraram no portal -- registados em adminauditlog (action auth.login).

const { query } = require('../db/pool');
const { writeAudit } = require('../audit/audit');
const rolesLib = require('../auth/roles');

// Operadores conhecidos (ja fizeram login) + o papel local, se houver.
async function listTeam() {
    const rows = await query(
        'SELECT k.operatoruserid AS userid, k.lastemail AS email, k.lastseen, '
        + '       r.role AS localRole, r.statusdate AS roleSince '
        + 'FROM ('
        + '  SELECT operatoruserid, MAX(entrydate) AS lastseen, '
        + '         SUBSTRING_INDEX(GROUP_CONCAT(target ORDER BY entrydate DESC), \',\', 1) AS lastemail '
        + '  FROM adminauditlog '
        + '  WHERE operatoruserid > 0 AND action = ? '
        + '  GROUP BY operatoruserid'
        + ') k '
        + 'LEFT JOIN adminuserrole r ON r.userid = k.operatoruserid '
        + 'ORDER BY k.lastseen DESC;',
        ['auth.login']
    );
    return (rows || []).map((r) => ({
        userid: String(r.userid),
        email: r.email || '',
        lastSeen: r.lastseen,
        localRole: r.localRole || null,
        roleSince: r.roleSince || null
    }));
}

async function assign(userid, role, operator, ip) {
    const uid = String(userid || '').trim();
    if (!/^\d+$/.test(uid)) return { ok: false, msg: 'userid invalido.' };
    if (!rolesLib.VALID_ROLES.includes(role)) return { ok: false, msg: 'Papel invalido.' };

    const before = await query('SELECT role FROM adminuserrole WHERE userid = ? LIMIT 1;', [uid]);
    const prev = before && before[0] ? before[0].role : null;

    await query(
        'INSERT INTO adminuserrole (userid, role, entryuser) VALUES (?, ?, ?) '
        + 'ON DUPLICATE KEY UPDATE role = VALUES(role), statusdate = NOW();',
        [uid, role, String(operator && operator.userid || -1)]
    );

    await writeAudit({
        operatoruserid: operator && operator.userid, operatorrole: operator && operator.role,
        action: 'roles.assign', target: uid,
        before: prev ? { role: prev } : null, after: { role: role }, ip: ip
    });
    return { ok: true, previous: prev, role: role };
}

async function clear(userid, operator, ip) {
    const uid = String(userid || '').trim();
    if (!/^\d+$/.test(uid)) return { ok: false, msg: 'userid invalido.' };

    const before = await query('SELECT role FROM adminuserrole WHERE userid = ? LIMIT 1;', [uid]);
    if (!before || !before[0]) return { ok: false, msg: 'Este operador nao tem papel local.' };

    await query('DELETE FROM adminuserrole WHERE userid = ?;', [uid]);
    await writeAudit({
        operatoruserid: operator && operator.userid, operatorrole: operator && operator.role,
        action: 'roles.clear', target: uid,
        before: { role: before[0].role }, after: null, ip: ip
    });
    return { ok: true, previous: before[0].role };
}

module.exports = { listTeam, assign, clear };
