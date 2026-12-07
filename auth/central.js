// Cliente do servidor central de identidade.
//
// O sgest foi tirado do ar (2026-09-03). O login passou para o servidor Node
// em server.silicaerp.com -- endpoint ?reqSType=STATIC&f=0, mesmo padrao que
// o browser do serp usa (ver slibrary/js/_static_login_su.js +
// serp/v4/assets/js/login_serp.js). Corpo: action=<X>&filterInfo=<JSON>.
//   getSystemLogin  { username, pass, st, wc:"LOGIN", browser }
//     -> { status, sessionid, userid, companyid, userfullname, email, ... }
//   getLoginStatus  { sessionId, silicagroup, frc:1, browser }
//     -> { sessionStatus:{status,msg}, systemUser, companyInfo, licenseInfo, dependencyInfo }
//
// Node 18: fetch e URLSearchParams sao globais.

const config = require('../config');

const TIMEOUT_MS = 15000;

function pickSetCookie(res) {
    // undici expoe getSetCookie(); fallback para o header simples.
    let list = [];
    if (typeof res.headers.getSetCookie === 'function') {
        list = res.headers.getSetCookie();
    } else {
        const raw = res.headers.get('set-cookie');
        if (raw) list = [raw];
    }
    // Guardamos so "nome=valor" (o primeiro segmento de cada cookie).
    return list.map((c) => String(c).split(';')[0]).join('; ');
}

async function postForm(action, filterInfo, cookieJar) {
    const body = new URLSearchParams();
    body.set('action', action);
    body.set('filterInfo', JSON.stringify(filterInfo));

    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (cookieJar) headers['Cookie'] = cookieJar;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    let res;
    try {
        res = await fetch(config.centralLoginUrl, {
            method: 'POST',
            headers,
            body: body.toString(),
            signal: ctrl.signal
        });
    } finally {
        clearTimeout(timer);
    }

    const text = await res.text();
    let json;
    try {
        json = JSON.parse(text);
    } catch (e) {
        const err = new Error('Resposta nao-JSON do servidor central (' + res.status + ').');
        err.raw = text.slice(0, 500);
        throw err;
    }
    return { json, setCookie: pickSetCookie(res) };
}

// Passo 1: autentica. Devolve { ok, sessionId, userid, cookieJar, raw }.
// raw NUNCA e devolvido para lá do sadminserver -- contem hash da password.
async function login(username, password, browser, ipaddress) {
    const filterInfo = {
        st: config.centralSilicaGroup,
        wc: 'LOGIN',
        username: String(username || '').trim(),
        pass: String(password || '').trim(),
        browser: browser || 'sadminserver',
        ipaddress: ipaddress || ''
    };
    const { json, setCookie } = await postForm('getSystemLogin', filterInfo);
    const ok = String(json && json.status) === '1';
    // So precisamos de status + sessionid aqui -- o resto vem do getLoginStatus.
    return {
        ok,
        sessionId: ok ? String(json.sessionid || '') : '',
        userid: ok ? String(json.userid || json.id || '') : '',
        cookieJar: setCookie || ''
    };
}

// Passo 2: estado completo da sessao. frc:1 forca recheck no central.
// Devolve { sessionStatus:{status,msg}, systemUser, companyInfo, licenseInfo, dependencyInfo }.
async function getLoginStatus(sessionId, cookieJar, browser, ipaddress) {
    const filterInfo = {
        sessionId: String(sessionId || ''),
        silicagroup: config.centralSilicaGroup,
        frc: 1,
        browser: browser || 'sadminserver',
        ipaddress: ipaddress || ''
    };
    const { json, setCookie } = await postForm('getLoginStatus', filterInfo, cookieJar);
    return { status: json, cookieJar: setCookie || cookieJar || '' };
}

// Termina a sessao no central (best-effort).
async function logout(sessionId, userid, cookieJar) {
    try {
        await postForm('getLoginLogoutRequest', {
            sessionId: String(sessionId || ''),
            sessionid: String(sessionId || ''),
            userid: String(userid || '')
        }, cookieJar);
    } catch (e) {
        // best-effort -- a sessao local ja vai ser destruida de qualquer forma
    }
}

module.exports = { login, getLoginStatus, logout };
