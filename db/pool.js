// Pool MySQL do sadminserver. Espelha o padrao de
// sexpressserver/v2/static_database_sexpress.js: um pool global reutilizado por
// todos os pedidos, com todos os tipos numericos forcados a string para o
// resto do codigo nao ter de adivinhar o tipo de cada campo.

const mysql = require('mysql');
const config = require('../config');

const NUMERIC_TYPES = ['TINY', 'SHORT', 'LONG', 'LONGLONG', 'FLOAT', 'DOUBLE', 'DECIMAL', 'NEWDECIMAL'];

function typeCastNumbersAsString(field, next) {
    if (NUMERIC_TYPES.includes(field.type)) {
        return field.string();
    }
    return next();
}

const pool = mysql.createPool({
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database: config.db.database,
    connectionLimit: parseInt(process.env.DB_POOL_SIZE || '100', 10),
    waitForConnections: true,
    queueLimit: 0,
    supportBigNumbers: true,
    bigNumberStrings: true,
    typeCast: typeCastNumbersAsString
});

pool.on('error', (err) => {
    console.error('[db] erro no pool MySQL:', err && err.code, err && err.message);
});

function query(sql, args) {
    return new Promise((resolve, reject) => {
        pool.query(sql, args, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

module.exports = { pool, query };
