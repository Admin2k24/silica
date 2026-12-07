// Politica do 2.o factor por e-mail do sadminserver.
//
// Duas limitacoes, ambas avaliadas pelo relogio do MySQL (nunca em JS -- fuso
// horario entre Node e MySQL):
//   1. Ate config.mfa.enforceFrom o 2.o factor esta DESACTIVADO -- os e-mails
//      do gateway estao fora do ar (Set/2026). O login passa directo.
//   2. A partir dessa data, um operador que passou o 2.o factor ha menos de
//      config.mfa.graceHours horas nao volta a ser desafiado.
//
// A ultima passagem por operador vive na tabela adminmfapass (migracao 0020).

const config = require('../config');
const { query } = require('../db/pool');

// Devolve { required: bool, reason: 'disabled' | 'grace' | 'required' }.
async function evaluate(userid) {
    const uid = String(userid || '');
    let r = {};
    try {
        const rows = await query(
            'SELECT (NOW() >= ?) AS enforce, '
            + 'EXISTS(SELECT 1 FROM adminmfapass '
            + '       WHERE userid = ? AND verifiedat > DATE_SUB(NOW(), INTERVAL ? HOUR)) AS ingrace;',
            [config.mfa.enforceFrom, uid, config.mfa.graceHours]
        );
        r = (rows && rows[0]) || {};
    } catch (e) {
        // Se a tabela ainda nao existe (migracao 0020 por correr) ou a BD falha,
        // caimos no comportamento seguro: exigir o 2.o factor.
        console.error('[mfapolicy] evaluate', e && e.message);
        return { required: true, reason: 'required' };
    }

    if (String(r.enforce) !== '1') return { required: false, reason: 'disabled' };
    if (String(r.ingrace) === '1') return { required: false, reason: 'grace' };
    return { required: true, reason: 'required' };
}

// Regista que o operador acabou de passar o 2.o factor (best-effort).
async function recordPass(userid, ipaddress) {
    try {
        await query(
            'INSERT INTO adminmfapass (userid, verifiedat, ipaddress) VALUES (?, NOW(), ?) '
            + 'ON DUPLICATE KEY UPDATE verifiedat = NOW(), ipaddress = VALUES(ipaddress);',
            [String(userid || ''), String(ipaddress || '').slice(0, 64)]
        );
    } catch (e) {
        console.error('[mfapolicy] recordPass', e && e.message);
    }
}

module.exports = { evaluate, recordPass };
