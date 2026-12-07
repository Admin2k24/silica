// Resolucao do papel efectivo do operador (decisao 3).
//
//   billingprofile >= 20              -> superadmin (ignora o local)
//   billingprofile <  20, sem linha   -> suporte
//   billingprofile <  20, com linha   -> o papel guardado em adminuserrole
//
// A pagina de gestao de papeis (Fase 1) exige a permissao central p2003 ou
// p2004 -- ver canManageRoles().

const SUPERADMIN_MIN_BILLINGPROFILE = 20;
const VALID_ROLES = ['suporte', 'operacoes', 'financeiro', 'superadmin'];

function resolveEffectiveRole(billingprofile, adminUserRoleRow) {
    const bp = parseInt(billingprofile, 10);
    if (!isNaN(bp) && bp >= SUPERADMIN_MIN_BILLINGPROFILE) {
        return 'superadmin';
    }
    if (adminUserRoleRow && VALID_ROLES.includes(adminUserRoleRow.role)) {
        return adminUserRoleRow.role;
    }
    return 'suporte';
}

function canManageRoles(permissions) {
    const p = permissions || {};
    return String(p.p2003) === '1' || String(p.p2004) === '1';
}

// Ordem de capacidade, para comparacoes ">= papel".
const RANK = { suporte: 0, operacoes: 1, financeiro: 1, superadmin: 9 };

function roleAtLeast(role, minRole) {
    return (RANK[role] || 0) >= (RANK[minRole] || 0);
}

module.exports = { resolveEffectiveRole, canManageRoles, roleAtLeast, VALID_ROLES };
