// Configuracao do sadminserver -- SEM ficheiro .env.
//
// As credenciais da BD e o segredo partilhado sao lidos do MESMO ficheiro que
// o sexpressserver ja usa: sexpressserver/auth/{offline_auth,online_auth}.txt
// (campos db / dbuser / dbuserpw / adminsecret). Assim nao ha nada a duplicar
// nem um .env novo exposto no docroot.
//
// O resto (porta, URL do login central, etc.) tem valores por omissao para
// dev e pode ser sobreposto por variaveis de ambiente em producao.

const fs = require('fs');
const path = require('path');

const AUTH_DIR = path.join(__dirname, '..', '..', 'sexpressserver', 'auth');

function loadAuth() {
    const candidates = [
        process.env.SEXPRESS_AUTH_FILE,
        path.join(AUTH_DIR, 'offline_auth.txt'),
        path.join(AUTH_DIR, 'online_auth.txt')
    ].filter(Boolean);

    for (const file of candidates) {
        try {
            if (fs.existsSync(file)) {
                const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
                return { file, obj, isOffline: /offline_auth/.test(file) };
            }
        } catch (e) {
            console.warn('[config] nao foi possivel ler ' + file + ': ' + e.message);
        }
    }
    return { file: null, obj: {}, isOffline: true };
}

const auth = loadAuth();
if (!auth.file) {
    console.warn('[config] nenhum ficheiro de auth encontrado em ' + AUTH_DIR + ' -- a usar variaveis de ambiente.');
}

// dev = ha offline_auth.txt e NODE_ENV nao e "prod".
const isProd = (process.env.NODE_ENV === 'prod') || (!auth.isOffline && process.env.NODE_ENV !== 'dev');

function pick(envName, fromAuth, devDefault) {
    if (process.env[envName] !== undefined && process.env[envName] !== '') return process.env[envName];
    if (fromAuth !== undefined && fromAuth !== null && fromAuth !== '') return fromAuth;
    return devDefault;
}

const adminSharedSecret = pick('ADMIN_SHARED_SECRET', auth.obj.adminsecret, null);
if (!adminSharedSecret) {
    throw new Error('[config] falta o segredo partilhado: acrescenta "adminsecret" a '
        + (auth.file || 'sexpressserver/auth/offline_auth.txt')
        + ' (o sexpressserver gera-o sozinho ao arrancar) ou define ADMIN_SHARED_SECRET.');
}

const config = {
    port: parseInt(process.env.PORT || '25360', 10),
    // 127.0.0.1 = so a propria maquina (recomendado). 0.0.0.0 = rede local.
    bindHost: process.env.BIND_HOST || '127.0.0.1',
    isProd: isProd,

    db: {
        host: pick('DB_HOST', auth.obj.server, 'localhost'),
        port: parseInt(process.env.DB_PORT || '3306', 10),
        user: pick('DB_USER', auth.obj.dbuser, null),
        password: pick('DB_PASSWORD', auth.obj.dbuserpw, ''),
        database: pick('DB_NAME', auth.obj.db, null)
    },

    // Servidor central de identidade. O sgest foi tirado do ar (2026-09-03);
    // o login passou para o servidor Node em server.silicaerp.com
    // (?reqSType=STATIC&f=0), acoes getSystemLogin / getLoginStatus.
    // Exemplo local em D:/xampp/htdocs/serp/v4/app/Signup/Login.html.
    // Local dev (sonlineserver): http://localhost:25320/?reqSType=STATIC&sds=0&f=0
    centralLoginUrl: pick('CENTRAL_LOGIN_URL', null,
        'https://server.silicaerp.com/?reqSType=STATIC&f=0'),
    // Grupo Silica passado no login/estado (st / silicagroup).
    centralSilicaGroup: process.env.CENTRAL_SILICA_GROUP || 'SERP',

    // Prod: o sexpressserver v2 escuta em 25326 (ver main_sexpress_v2.js). Dev: 25325.
    sexpressAdminUrl: (process.env.SEXPRESS_ADMIN_URL
        || (isProd ? 'http://127.0.0.1:25326/admin/v1' : 'http://127.0.0.1:25325/admin/v1')).replace(/\/+$/, ''),
    adminSharedSecret: adminSharedSecret,

    silicaCompanyId: String(process.env.SILICA_COMPANY_ID || '5000'),
    sessionRevalidateMs: parseInt(process.env.SESSION_REVALIDATE_MINUTES || '5', 10) * 60 * 1000,
    totpIssuer: process.env.TOTP_ISSUER || 'Silica Admin',

    // Politica do 2.o factor por e-mail (ver auth/mfapolicy.js + migracao 0020).
    // Os e-mails do gateway estao fora do ar em Set/2026, por isso o 2.o factor
    // esta desactivado ate enforceFrom.
    //   enforceFrom: data (YYYY-MM-DD) a partir da qual o 2.o factor volta a ser
    //     exigido -- ate la o login passa directo.
    //   graceHours: a partir dessa data, quem passou o 2.o factor ha menos deste
    //     numero de horas nao volta a ser desafiado.
    // Comparacoes feitas pelo relogio do MySQL, nunca em JS.
    mfa: {
        enforceFrom: process.env.MFA_ENFORCE_FROM || '2026-10-01',
        graceHours: parseInt(process.env.MFA_GRACE_HOURS || '4', 10)
    },

    // Pasta dos anexos do Sexpress (comprovativos de deposito, etc.).
    // Prod: o repository/ real vive na raiz do site do frontend (mesmo caminho
    // que o main_sexpress_v2.js usa em APPLICATION_SERVER_DIR).
    repositoryImgDir: process.env.REPOSITORY_IMG_DIR
        || (isProd
            ? '/www/wwwroot/app.silicaexpress.ao/sexpress/repository/img'
            : path.join(__dirname, '..', '..', 'repository', 'img')),

    // Base da app do cliente (para o link da sessao assistida).
    clientAppBaseUrl: (process.env.CLIENT_APP_BASE_URL
        || (isProd ? 'https://silicaexpress.ao/sexpress/v2' : 'http://localhost:25319/sexpress/v2')).replace(/\/+$/, '')
};

if (!config.db.user || !config.db.database) {
    throw new Error('[config] credenciais da BD em falta -- confirma ' + (auth.file || 'sexpressserver/auth/offline_auth.txt')
        + ' (campos dbuser / db) ou define DB_USER / DB_NAME.');
}

module.exports = config;
