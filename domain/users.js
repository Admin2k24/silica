// Utilizadores -- leitura directa de systemuser (+ ultima usersession).

const { select, selectOne, paginate, likeTerm } = require('../db/readonly');

const LIST_COLS =
    'u.userid, u.companyid, u.userfullname, u.email, u.phone, u.accountstatus, '
    + 'u.billingprofile, u.needconfirmemail, u.needconfirmphone, u.entrydate, '
    + 'ls.sessiontime AS lastSession, ls.onlinestatus AS online';

const LIST_FROM =
    'FROM systemuser u '
    + 'LEFT JOIN (SELECT userid, MAX(sessiontime) sessiontime, '
    + '  SUBSTRING_INDEX(GROUP_CONCAT(onlinestatus ORDER BY sessiontime DESC), \',\', 1) onlinestatus '
    + '  FROM usersession GROUP BY userid) ls ON ls.userid = u.userid';

async function list(input) {
    const q = (input && input.q || '').trim();
    let where = '';
    const args = [];
    if (q) {
        where = ' WHERE (u.userfullname LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR u.userid LIKE ?)';
        const t = likeTerm(q);
        args.push(t, t, t, q + '%');
    }
    return paginate({
        baseSql: 'SELECT ' + LIST_COLS + ' ' + LIST_FROM + where,
        countSql: 'SELECT COUNT(*) AS total FROM systemuser u' + where,
        args,
        orderBy: 'u.entrydate DESC',
        input
    });
}

async function get(userid) {
    const user = await selectOne('SELECT * FROM systemuser WHERE userid = ? LIMIT 1;', [String(userid)]);
    if (!user) return null;

    const sessions = await select(
        'SELECT browser, idaddress, sessiontime, sessionouttime, onlinestatus, silicatype '
        + 'FROM usersession WHERE userid = ? ORDER BY sessiontime DESC LIMIT 15;',
        [String(userid)]
    );

    let company = null;
    if (user.companyid && String(user.companyid) !== '0') {
        company = await selectOne(
            'SELECT companyid, companyname FROM company WHERE companyid = ? LIMIT 1;',
            [String(user.companyid)]
        );
    }

    // Um utilizador pode ser dono de varias empresas (company.userid).
    const companies = await select(
        'SELECT companyid, companyname, companytaxid, entrydate '
        + 'FROM company WHERE userid = ? ORDER BY entrydate DESC LIMIT 50;',
        [String(userid)]
    );

    return { user, sessions: sessions || [], company, companies: companies || [] };
}

module.exports = { list, get };
