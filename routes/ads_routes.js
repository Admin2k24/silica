// Gestor de anuncios (Fase 1 -- imagem). Acesso: operacoes ou superadmin.
//
// Fina: autentica, regista na auditoria e reencaminha para as accoes do
// sexpressserver (/admin/v1/ads) -- e la que vive a regra (estado calculado,
// composicao do URL com UTM, validacao), para o portal nunca divergir do que
// o servidor de anuncios faz de facto.

const express = require('express');
const { requireAuth, requireRoleIn, clientIp } = require('../auth/middleware');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

const router = express.Router();
router.use(requireAuth, requireRoleIn('operacoes', 'superadmin'));

function operatorOf(req) {
    return { userid: req.sadmin.userid, role: req.sadmin.role };
}

// Reencaminha uma accao. Devolve { ok, r } ou null (ja respondeu 500).
async function forward(res, action, filterInfo, operator, label) {
    try {
        const r = await sexpressAdmin.callAction('ads', action, filterInfo, operator);
        return { ok: !!r && Number(r.status) === 1, r: r };
    } catch (e) {
        console.error('[ads_routes] ' + label, e && e.message);
        res.status(500).json({ status: 0, msg: 'Erro a comunicar com o servidor de anuncios.' });
        return null;
    }
}

function fail(res, out, fallback) {
    res.json({ status: 0, msg: (out.r && out.r.msg) || fallback });
}

router.get('/', async (req, res) => {
    const out = await forward(res, 'adminListAds', {
        includeArchived: req.query.includeArchived === '1' ? '1' : '0',
        from: req.query.from, to: req.query.to
    }, operatorOf(req), 'list');
    if (!out) return;
    if (!out.ok) return fail(res, out, 'Erro a obter os anuncios.');
    res.json({ status: 1, data: out.r });
});

// URL final (com UTM) por momento -- a mesma funcao que o clique usa.
router.post('/preview-url', async (req, res) => {
    const b = req.body || {};
    const out = await forward(res, 'previewAdUrl', {
        ctaurl: b.ctaurl, title: b.title, id: b.id,
        utmsource: b.utmsource, utmmedium: b.utmmedium, utmcampaign: b.utmcampaign
    }, operatorOf(req), 'preview-url');
    if (!out) return;
    if (!out.ok) return fail(res, out, 'URL invalido.');
    res.json({ status: 1, urls: out.r.urls });
});

// Imagem em bruto (Content-Type image/jpeg|png). O parser so corre depois da
// autenticacao (router.use acima).
router.post('/media',
    express.raw({ type: ['image/jpeg', 'image/png'], limit: '9mb' }),
    async (req, res) => {
        if (!Buffer.isBuffer(req.body) || req.body.length === 0) {
            return res.json({ status: 0, msg: 'Envie uma imagem JPG ou PNG.' });
        }
        try {
            const r = await sexpressAdmin.uploadAdMedia(req.body, req.headers['content-type'], operatorOf(req));
            if (!r || Number(r.status) !== 1) {
                return res.json({ status: 0, msg: (r && r.msg) || 'Nao foi possivel carregar a imagem.' });
            }
            res.json({ status: 1, mediafile: r.mediafile, width: r.width, height: r.height, bytes: r.bytes });
        } catch (e) {
            console.error('[ads_routes] media', e && e.message);
            res.status(500).json({ status: 0, msg: 'Erro a carregar a imagem.' });
        }
    });

// Video em bruto (Content-Type video/*), reencaminhado em streaming. O
// sexpressserver responde assim que valida (ffprobe) e regista; a optimizacao
// corre em segundo plano -- ver /media-status.
const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v'];
const VIDEO_MAX_BYTES = 150 * 1024 * 1024;

router.post('/video', async (req, res) => {
    const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const len = parseInt(req.headers['content-length'], 10);
    if (VIDEO_TYPES.indexOf(type) === -1) {
        return res.status(415).json({ status: 0, msg: 'Formato nao suportado. Use MP4, MOV ou WebM.' });
    }
    if (!Number.isFinite(len) || len <= 0) {
        return res.status(411).json({ status: 0, msg: 'Tamanho do ficheiro em falta.' });
    }
    if (len > VIDEO_MAX_BYTES) {
        return res.status(413).json({ status: 0, msg: 'Video demasiado grande (maximo 150 MB).' });
    }

    const op = operatorOf(req);
    try {
        const r = await sexpressAdmin.uploadAdVideo(req, op);
        if (!r || Number(r.status) !== 1) {
            return res.json({ status: 0, code: r && r.code, msg: (r && r.msg) || 'Nao foi possivel carregar o video.' });
        }
        await writeAudit({
            operatoruserid: op.userid, operatorrole: op.role,
            action: 'ad.video.upload', target: r.mediafile,
            after: { sourcebytes: r.sourcebytes, durationsec: r.durationsec, reused: !!r.reused },
            ip: clientIp(req)
        });
        res.json({
            status: 1, mediafile: r.mediafile, posterfile: r.posterfile, mediatype: 'video', mstate: r.mstate,
            durationsec: r.durationsec, width: r.width, height: r.height, hasaudio: !!r.hasaudio,
            sourcebytes: r.sourcebytes, bytes: r.bytes, reused: !!r.reused
        });
    } catch (e) {
        console.error('[ads_routes] video', e && e.message);
        if (!res.headersSent) {
            res.status(500).json({ status: 0, msg: 'Erro a carregar o video.' });
        }
    }
});

// Estado da optimizacao de um video (o portal consulta de poucos em poucos segundos).
router.get('/media-status', async (req, res) => {
    const file = String(req.query.file || '');
    if (!/^ad-[a-f0-9]{24}\.mp4$/.test(file)) {
        return res.json({ status: 0, msg: 'Ficheiro invalido.' });
    }
    const out = await forward(res, 'adminMediaStatus', { mediafile: file }, operatorOf(req), 'media-status');
    if (!out) return;
    if (!out.ok) return fail(res, out, 'Video nao encontrado.');
    res.json({ status: 1, media: out.r.media });
});

router.get('/:id(\\d+)', async (req, res) => {
    const out = await forward(res, 'adminGetAd', { id: req.params.id }, operatorOf(req), 'get');
    if (!out) return;
    if (!out.ok) return fail(res, out, 'Anuncio nao encontrado.');
    res.json({ status: 1, data: out.r });
});

// Criar (sem id) ou editar (com id).
router.post('/', async (req, res) => {
    const b = req.body || {};
    const op = operatorOf(req);
    const out = await forward(res, 'adminSaveAd', {
        id: b.id, title: b.title, advertiser: b.advertiser, placement: b.placement,
        weight: b.weight, startdate: b.startdate, enddate: b.enddate,
        ctaurl: b.ctaurl, ctalabel: b.ctalabel,
        utmsource: b.utmsource, utmmedium: b.utmmedium, utmcampaign: b.utmcampaign,
        paused: b.paused ? '1' : '0',
        mediafile: b.mediafile, mediawidth: b.mediawidth, mediaheight: b.mediaheight, mediabytes: b.mediabytes,
        operatorUserId: op.userid
    }, op, 'save');
    if (!out) return;
    if (!out.ok) return fail(res, out, 'Nao foi possivel guardar o anuncio.');

    await writeAudit({
        operatoruserid: op.userid, operatorrole: op.role,
        action: b.id ? 'ad.update' : 'ad.create', target: 'ad:' + out.r.id,
        after: {
            title: b.title, placement: b.placement, weight: b.weight,
            startdate: b.startdate, enddate: b.enddate, ctaurl: b.ctaurl,
            mediafile: b.mediafile || undefined, paused: !!b.paused
        },
        ip: clientIp(req)
    });
    res.json({ status: 1, id: out.r.id });
});

router.post('/:id(\\d+)/pause', async (req, res) => {
    const paused = !!(req.body && req.body.paused);
    const op = operatorOf(req);
    const out = await forward(res, 'adminSetAdPaused', { id: req.params.id, paused: paused ? '1' : '0' }, op, 'pause');
    if (!out) return;
    if (!out.ok) return fail(res, out, 'Nao foi possivel alterar o anuncio.');
    await writeAudit({
        operatoruserid: op.userid, operatorrole: op.role,
        action: paused ? 'ad.pause' : 'ad.resume', target: 'ad:' + req.params.id, ip: clientIp(req)
    });
    res.json({ status: 1, paused: paused });
});

router.post('/:id(\\d+)/archive', async (req, res) => {
    const op = operatorOf(req);
    const out = await forward(res, 'adminArchiveAd', { id: req.params.id }, op, 'archive');
    if (!out) return;
    if (!out.ok) return fail(res, out, 'Nao foi possivel arquivar o anuncio.');
    await writeAudit({
        operatoruserid: op.userid, operatorrole: op.role,
        action: 'ad.archive', target: 'ad:' + req.params.id, ip: clientIp(req)
    });
    res.json({ status: 1 });
});

module.exports = router;
