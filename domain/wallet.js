// Carteira de um utilizador -- REPLICA SO DE CONSULTA da pagina mywallet.
//
// Orquestra as accoes existentes do modulo wallet do sexpressserver via
// /admin/v1 (que injecta api_key; validateSession aceita-o). Passa-se sempre o
// userid do utilizador-alvo. Nenhuma escrita -- as accoes (aprovar deposito,
// emitir/aplicar voucher) ficam nas paginas Depositos / Vouchers.

const { resolveRange } = require('../util/dates');
const { writeAudit } = require('../audit/audit');
const sexpressAdmin = require('../sexpress_admin_client');

const DEFAULT_DAYS = 180;
const PAGE_ITEMS = 25;

const OP_TYPE = { 1: 'Bónus', 2: 'Voucher', 3: 'Depósito bancário', 4: 'Transferência bancária' };
// Estado do deposito (igual a domain/deposits.js).
const DEPOSIT_STATUS = { 0: 'pendente', 1: 'aprovado', 3: 'anulado' };

function page(input) {
    let p = parseInt(input && input.page, 10);
    if (!Number.isFinite(p) || p < 1) p = 1;
    return { page: p, startIdx: (p - 1) * PAGE_ITEMS, pageItem: PAGE_ITEMS };
}

function isArr(r) { return Array.isArray(r); }
function errOf(r) { return (r && (r.msg || r.error)) || 'Resposta inesperada da carteira.'; }

async function call(action, extra) {
    return sexpressAdmin.callAction('wallet', action, extra);
}

async function overview(userid) {
    const r = await call('getWalletBalanceCurrent', { userid: String(userid) });
    if (!isArr(r) || !r.length) return { error: errOf(r) };
    const credit = Number(r[0].creditamount) || 0;
    const debit = Number(r[0].debitamount) || 0;
    return { credit, debit, balance: credit - debit };
}

async function movements(userid, input) {
    const rng = resolveRange(input, DEFAULT_DAYS);
    const pg = page(input);
    const r = await call('getWalletBalanceList', {
        userid: String(userid), startDate: rng.from, endDate: rng.to,
        startIdx: pg.startIdx, pageItem: pg.pageItem
    });
    if (!isArr(r)) return { error: errOf(r) };
    return {
        rows: r.map((x) => ({
            description: x.description || '',
            credit: Number(x.creditamount) || 0,
            debit: Number(x.debitamount) || 0,
            balance: Number(x.balance) || 0,
            entrydate: x.entrydate || null,
            walletdepositid: x.walletdepositid && String(x.walletdepositid) !== '0' ? String(x.walletdepositid) : '',
            walletpaymentid: x.walletpaymentid && String(x.walletpaymentid) !== '0' ? String(x.walletpaymentid) : ''
        })),
        page: pg.page, limit: pg.pageItem, hasMore: r.length === pg.pageItem
    };
}

// Estado do debito de comissao, a partir de invoicenumber/transitionnumber (ver
// reverseCommissionPayment em wallet_sexpress.js): 'reversed' -- ja estornado
// (nao pode voltar a ser); 'linked' -- ligado a um documento (nao pode ser
// estornado); 'open' -- sem documento, candidato a estorno. A decisao final e
// sempre confirmada no servidor (a consulta ao vivo la e que manda), isto e so
// para decidir se mostra o botao.
function paymentState(invoicenumber, transitionnumber) {
    if (invoicenumber === 'ESTORNADO' || /-REV$/.test(String(transitionnumber || ''))) return 'reversed';
    if (invoicenumber) return 'linked';
    return 'open';
}

async function payments(userid, input) {
    const rng = resolveRange(input, DEFAULT_DAYS);
    const pg = page(input);
    const r = await call('getWalletPaymentList', {
        userid: String(userid), startDate: rng.from, endDate: rng.to,
        startIdx: pg.startIdx, pageItem: pg.pageItem
    });
    if (!isArr(r)) return { error: errOf(r) };
    return {
        rows: r.map((x) => ({
            invoicenumber: x.invoicenumber || '',
            companyname: x.companyname || '',
            companyid: x.companyid != null ? String(x.companyid) : '',
            amount: Number(x.amount) || 0,
            transitionnumber: x.transitionnumber || '',
            entrydate: x.entrydate || null,
            state: paymentState(x.invoicenumber, x.transitionnumber)
        })),
        page: pg.page, limit: pg.pageItem, hasMore: r.length === pg.pageItem
    };
}

// Estorno de comissao debitada sem documento emitido (anomalia) -- accionado
// pelo suporte a partir da ficha da carteira. Reaproveita a accao
// reverseCommissionPayment (wallet_sexpress.js), que ja garante: nao apaga (cria
// credito novo em walletbalance), nao estorna duas vezes (dedupe por
// transitionnumber) e recusa se entretanto foi mesmo emitido um documento.
async function reverseCommission(userid, transitionnumber, reason, operator, ip) {
    transitionnumber = String(transitionnumber || '').trim();
    reason = String(reason || '').trim();
    if (!transitionnumber) return { ok: false, msg: 'Referência em falta.' };
    if (!reason) return { ok: false, msg: 'Indique o motivo do estorno.' };

    const r = await sexpressAdmin.callAction('wallet', 'reverseCommissionPayment',
        { userid: String(userid), transitionnumber: transitionnumber, reason: reason },
        { userid: operator.userid, role: operator.role });

    if (!r || Number(r.status) !== 1) {
        return { ok: false, msg: (r && r.msg) || 'O Sílica Express recusou o estorno.' };
    }
    if (!r.reversed) {
        return { ok: false, msg: r.msg || 'Não foi possível estornar.' };
    }

    await writeAudit({
        operatoruserid: operator.userid, operatorrole: operator.role,
        action: 'wallet.commission.reverse',
        target: String(userid) + '/' + transitionnumber,
        before: { transitionnumber: transitionnumber },
        after: { amount: r.amount, walletpaymentid: r.walletpaymentid, reason: reason },
        ip: ip
    });
    return { ok: true, amount: r.amount };
}

async function deposits(userid, input) {
    const rng = resolveRange(input, DEFAULT_DAYS);
    const pg = page(input);
    // getWalletDepositListAdmin: sem desencriptar (colunas em claro), paginado em SQL.
    const r = await call('getWalletDepositListAdmin', {
        userid: String(userid), startDate: rng.from, endDate: rng.to,
        page: pg.page, limit: pg.pageItem
    });
    if (!r || Number(r.status) !== 1 || !Array.isArray(r.rows)) return { error: errOf(r) };
    const total = Number(r.total) || 0;
    return {
        rows: r.rows.map((x) => {
            const stt = Number(x.operationtstatus);
            const opt = x.operationtype != null ? Number(x.operationtype) : null;
            return {
                walletdepositid: String(x.walletdepositid),
                amount: Number(x.amount) || 0,
                operationtstatus: stt,
                statusLabel: DEPOSIT_STATUS[stt] || String(stt),
                operationtype: opt,
                operationtypeLabel: opt != null ? (OP_TYPE[opt] || String(opt)) : '',
                ibansource: x.ibansource || '',
                operationnumber: x.operationnumber || '',
                comment: x.comment || '',
                hasComprovativo: !!x.photo,
                entrydate: x.entrydate || null,
                approvedate: x.approvedate || null
            };
        }),
        total: total, page: pg.page, limit: pg.pageItem,
        pages: Math.max(1, Math.ceil(total / pg.pageItem))
    };
}

module.exports = { overview, movements, payments, deposits, reverseCommission };
