import { describe, expect, it } from 'vitest';
import { type AccessSubject, decideAccess } from './access.js';
import { loadContract, ruleOf } from '../../test/support/contract.js';
import { BUILTIN_ROLES, PERMISSIONS } from './permissions.js';
import type { GrantedRole } from './policy.service.js';

/**
 * ROLE-MATRIX (M1-AUTH-01): walks EVERY operation of the contract and asserts the guard's decision
 * for each built-in role, an API key, and an anonymous caller. The decision function is the one the
 * auth guard calls (`decideAccess`), fed with the contract's own `x-permission`, `x-self-service` and
 * `security: []`. A permission missing from a role, a new operation without a permission, or a
 * self-service operation that stops being whitelisted fails here.
 */

const { operations, permissions } = loadContract();

const grantFor = (role: (typeof BUILTIN_ROLES)[number]): GrantedRole => ({
  assignmentId: 'a',
  roleId: role.key,
  roleKey: role.key,
  permissions: role.permissions,
  scopeType: 'tenant',
  scopeCompanyId: null,
  scopeLocationId: null,
});

const subjectOf = (
  roleKey: string,
  method: AccessSubject['method'] = 'session',
): AccessSubject => ({
  method,
  grants: [grantFor(BUILTIN_ROLES.find((r) => r.key === roleKey)!)],
  keyScopes: method === 'api_key' ? ['*'] : null,
});

describe('contract coverage', () => {
  it('reads the whole contract', () => {
    expect(operations.length).toBeGreaterThanOrEqual(132);
  });

  it('every operation is public, permissioned, self-service or explicitly "any signed-in principal"', () => {
    const anySignedIn = operations.filter(
      (o) => !o.public && !o.permission && !o.selfService && !o.operator,
    );
    // Exactly these two: `GET /v1/auth/me` and `POST /v1/auth/logout`. A new one must be a conscious decision.
    // M6 (ED-77): the organisation's plan, read by everyone signed in (the 90 % banner, the locked menu items)
    expect(anySignedIn.map((o) => o.operationId).sort()).toEqual(
      ['getMe', 'getOrganisationPlan', 'logout'].sort(),
    );
  });

  it('the public operations are exactly the unauthenticated auth endpoints and the health/version probes', () => {
    expect(
      operations
        .filter((o) => o.public)
        .map((o) => o.operationId)
        .sort(),
    ).toEqual(
      [
        'acceptInvitation',
        'downloadLocalFile',
        'forgotPassword',
        'getCapabilities',
        'getHealth',
        'getInvitation',
        'getPasswordPolicy',
        'getVersion',
        'login',
        'operatorLogin',
        'mobileAuthorize',
        'mobileAuthorizeMfa',
        'mobileRevoke',
        'mobileToken',
        'resetPassword',
        'uploadLocalFile',
        'verifyMfa',
        // M6-TOPS-01 (ED-78): public self-service sign-up
        'getSignupStatus',
        'signUp',
        'resendSignupVerification',
        'verifySignup',
        'confirmSignupPassword',
        'setSignupPassword',
        'createSignupOrganisation',
        'joinSignupInvitation',
        'checkoutSignup',
        // ED-79: Razorpay's webhook (the signature over the raw body is the credential)
        'receiveRazorpayWebhook',
        // ED-80: the mailed links of "Delete my account" (the single-use token is the credential)
        'confirmAccountDeletion',
        'cancelAccountDeletion',
      ].sort(),
    );
  });

  it('the permission catalogue is exactly the set of x-permission values in the contract', () => {
    expect([...PERMISSIONS].sort()).toEqual(permissions);
  });
});

describe('role x operation matrix', () => {
  const roles = BUILTIN_ROLES.map((r) => r.key);

  it.each(roles)('%s: the guard decision matches the contract for every operation', (roleKey) => {
    const subject = subjectOf(roleKey);
    const role = BUILTIN_ROLES.find((r) => r.key === roleKey)!;
    for (const op of operations) {
      const decision = decideAccess(ruleOf(op), subject);
      let expected: string;
      if (op.operator)
        expected = 'forbidden'; // ED-58: no tenant principal is ever an operator
      else if (op.public || (!op.permission && !op.selfService)) expected = 'allow';
      else if (op.selfService)
        expected = 'allow'; // any authenticated browser session
      else {
        const granted =
          role.permissions.includes('*') ||
          role.permissions.includes(op.permission!) ||
          role.permissions.includes(`${op.permission!.split(':')[0]}:*`);
        expected = granted ? 'allow' : 'forbidden';
      }
      expect(decision, `${roleKey} ${op.method.toUpperCase()} ${op.path} (${op.operationId})`).toBe(
        expected,
      );
    }
  });

  it('operator operations (ED-58) refuse every tenant principal: each role, by session, phone token or API key', () => {
    const operatorOps = operations.filter((o) => o.operator);
    expect(operatorOps.map((o) => o.operationId).sort()).toEqual(
      [
        'createOperatorOrganisation',
        'getOperatorMe',
        'listOperatorAuditEvents',
        'listOperatorOrganisations',
        'operatorLogout',
        'reactivateOperatorOrganisation',
        'resendOperatorOwnerInvitation',
        'suspendOperatorOrganisation',
        // M6 (ED-77, ED-78): the Plan action, second Free organisations, the funnel
        'getOperatorOrganisationPlan',
        'setOperatorOrganisationPlan',
        'listOperatorSignupApprovals',
        'approveOperatorSecondFreeOrganisation',
        'getOperatorFunnel',
        // M6-BILL-03 (ED-81): paid but unfinished sign-ups
        'listOperatorUnfinishedSignups',
        'resolveOperatorUnfinishedSignup',
      ].sort(),
    );
    for (const op of operatorOps) {
      expect(op.path.startsWith('/v1/operator/'), op.operationId).toBe(true);
      expect(op.permission, op.operationId).toBeNull();
      expect(op.selfService, op.operationId).toBe(false);
      for (const roleKey of roles) {
        for (const method of ['session', 'mobile', 'api_key'] as const) {
          expect(
            decideAccess(ruleOf(op), subjectOf(roleKey, method)),
            `${roleKey} ${method} ${op.operationId}`,
          ).toBe('forbidden');
        }
      }
    }
    // Only the operator sign-in is public under /v1/operator; no tenant operation lives there.
    expect(
      operations
        .filter((o) => o.path.startsWith('/v1/operator/') && !o.operator)
        .map((o) => o.operationId),
    ).toEqual(['operatorLogin']);
  });

  it('anonymous callers may only use public operations', () => {
    for (const op of operations) {
      const decision = decideAccess(ruleOf(op), null);
      expect(decision, op.operationId).toBe(op.public ? 'allow' : 'unauthorized');
    }
  });

  it('self-service operations are whitelisted for every role but refuse an API key', () => {
    const selfService = operations.filter((o) => o.selfService);
    expect(selfService.length).toBeGreaterThanOrEqual(7);
    for (const op of selfService) {
      for (const roleKey of roles) {
        expect(decideAccess(ruleOf(op), subjectOf(roleKey)), `${roleKey} ${op.operationId}`).toBe(
          'allow',
        );
        expect(
          decideAccess(ruleOf(op), subjectOf(roleKey, 'api_key')),
          `key ${op.operationId}`,
        ).toBe('forbidden');
      }
    }
  });

  it('a mobile access token is decided exactly like a browser session, for every role and operation (ED-44)', () => {
    for (const roleKey of roles) {
      for (const op of operations) {
        expect(
          decideAccess(ruleOf(op), subjectOf(roleKey, 'mobile')),
          `${roleKey} ${op.operationId}`,
        ).toBe(decideAccess(ruleOf(op), subjectOf(roleKey, 'session')));
      }
    }
  });

  it('tenant_admin may do everything a signed-in user can do (the operator console is not for users)', () => {
    for (const op of operations.filter((o) => !o.public && !o.operator)) {
      expect(decideAccess(ruleOf(op), subjectOf('tenant_admin')), op.operationId).toBe('allow');
    }
  });

  it('every built-in role can search (ED-14)', () => {
    for (const role of BUILTIN_ROLES) {
      expect(
        role.key === 'tenant_admin' || role.permissions.includes('search:read'),
        role.key,
      ).toBe(true);
      const search = operations.find((o) => o.operationId === 'search')!;
      expect(decideAccess(ruleOf(search), subjectOf(role.key))).toBe('allow');
    }
  });

  // Explicit expectations: a change to the bundles has to touch this table, not just the sources.
  const ALL = ['tenant_admin', 'asset_manager', 'technician', 'auditor', 'viewer'];
  const allowed: Record<string, string[]> = {
    // operationId -> roles that may call it
    listUsers: ['tenant_admin', 'asset_manager', 'auditor'],
    createUser: ['tenant_admin'],
    updateUser: ['tenant_admin'],
    archiveUser: ['tenant_admin'],
    resetUserMfa: ['tenant_admin'],
    listUserSessions: ['tenant_admin'],
    listRoles: ['tenant_admin', 'asset_manager', 'auditor'],
    createApiKey: ['tenant_admin'],
    listApiKeys: ['tenant_admin'],
    listAssets: ['tenant_admin', 'asset_manager', 'technician', 'auditor', 'viewer'],
    createAsset: ['tenant_admin', 'asset_manager'],
    archiveAsset: ['tenant_admin', 'asset_manager'],
    checkoutAsset: ['tenant_admin', 'asset_manager', 'technician'],
    checkinAsset: ['tenant_admin', 'asset_manager', 'technician'],
    listAuditLog: ['tenant_admin', 'asset_manager', 'auditor'],
    // registry (M1-REG): reads for everybody, catalogue writes for managers, asset writes by permission
    getAsset: ALL,
    getAssetSummary: ALL,
    resolveScan: ALL,
    search: ALL,
    listCategories: ALL,
    getCategory: ALL,
    listManufacturers: ALL,
    listModels: ALL,
    listStatusLabels: ALL,
    listVendors: ALL,
    listCustomFields: ALL,
    getAssetTagTemplate: ALL,
    updateAsset: ['tenant_admin', 'asset_manager', 'technician'],
    bulkUpdateAssets: ['tenant_admin', 'asset_manager', 'technician'],
    restoreAsset: ['tenant_admin', 'asset_manager'],
    bulkArchiveAssets: ['tenant_admin', 'asset_manager'],
    bulkRestoreAssets: ['tenant_admin', 'asset_manager'],
    cloneAsset: ['tenant_admin', 'asset_manager'],
    createCategory: ['tenant_admin', 'asset_manager'],
    updateCategory: ['tenant_admin', 'asset_manager'],
    archiveCategory: ['tenant_admin', 'asset_manager'],
    createManufacturer: ['tenant_admin', 'asset_manager'],
    updateManufacturer: ['tenant_admin', 'asset_manager'],
    archiveManufacturer: ['tenant_admin', 'asset_manager'],
    createAssetModel: ['tenant_admin', 'asset_manager'],
    updateAssetModel: ['tenant_admin', 'asset_manager'],
    archiveAssetModel: ['tenant_admin', 'asset_manager'],
    createStatusLabel: ['tenant_admin', 'asset_manager'],
    updateStatusLabel: ['tenant_admin', 'asset_manager'],
    archiveStatusLabel: ['tenant_admin', 'asset_manager'],
    createVendor: ['tenant_admin', 'asset_manager'],
    updateVendor: ['tenant_admin', 'asset_manager'],
    archiveVendor: ['tenant_admin', 'asset_manager'],
    createCustomFieldDef: ['tenant_admin', 'asset_manager'],
    updateCustomFieldDef: ['tenant_admin', 'asset_manager'],
    archiveCustomFieldDef: ['tenant_admin', 'asset_manager'],
    putAssetTagTemplate: ['tenant_admin', 'asset_manager'],
    // M2 wave 1: locations, people, custody, history
    listLocations: ALL,
    getLocation: ALL,
    createLocation: ['tenant_admin', 'asset_manager'],
    updateLocation: ['tenant_admin', 'asset_manager'],
    archiveLocation: ['tenant_admin', 'asset_manager'],
    listPeople: ALL,
    getPerson: ALL,
    listPersonAssignments: ALL,
    listPersonHistory: ALL,
    createPerson: ['tenant_admin', 'asset_manager'],
    updatePerson: ['tenant_admin', 'asset_manager'],
    archivePerson: ['tenant_admin', 'asset_manager'],
    // [DEPT] managed departments (ED-17): everybody reads, the asset manager (and the administrator) writes
    listDepartments: ALL,
    getDepartment: ALL,
    createDepartment: ['tenant_admin', 'asset_manager'],
    updateDepartment: ['tenant_admin', 'asset_manager'],
    archiveDepartment: ['tenant_admin', 'asset_manager'],
    transferAsset: ['tenant_admin', 'asset_manager', 'technician'],
    listAssetAssignments: ALL,
    listAssetHistory: ALL,
    moveAsset: ['tenant_admin', 'asset_manager', 'technician'],
    bulkMoveAssets: ['tenant_admin', 'asset_manager', 'technician'],
    markAssetLost: ['tenant_admin', 'asset_manager', 'technician'],
    markAssetFound: ['tenant_admin', 'asset_manager', 'technician'],
    disposeAsset: ['tenant_admin', 'asset_manager'],
    // [M2-W2 ACC]: BEGIN accessories and consumables
    listAccessories: ALL,
    getAccessory: ALL,
    listAccessoryAssignments: ALL,
    createAccessory: ['tenant_admin', 'asset_manager'],
    updateAccessory: ['tenant_admin', 'asset_manager'],
    archiveAccessory: ['tenant_admin', 'asset_manager'],
    checkoutAccessory: ['tenant_admin', 'asset_manager', 'technician'],
    checkinAccessory: ['tenant_admin', 'asset_manager', 'technician'],
    listConsumables: ALL,
    getConsumable: ALL,
    listStockMovements: ALL,
    listPersonStockMovements: ALL,
    createConsumable: ['tenant_admin', 'asset_manager'],
    updateConsumable: ['tenant_admin', 'asset_manager'],
    archiveConsumable: ['tenant_admin', 'asset_manager'],
    createStockMovement: ['tenant_admin', 'asset_manager', 'technician'],
    // [M2-W2 ACC]: END
    // [LOAN] loaner pools (ED-20): everybody reads; the pool rules need loaner:manage (asset manager);
    // lending and returning by scanning needs loaner:checkout (technician too)
    listLoanerPools: ALL,
    getLoanerPool: ALL,
    listLoanerPoolMembers: ALL,
    listLoans: ALL,
    getLoan: ALL,
    listOverdueCheckouts: ALL,
    getLoanerDashboard: ALL,
    createLoanerPool: ['tenant_admin', 'asset_manager'],
    updateLoanerPool: ['tenant_admin', 'asset_manager'],
    archiveLoanerPool: ['tenant_admin', 'asset_manager'],
    addLoanerPoolMember: ['tenant_admin', 'asset_manager'],
    removeLoanerPoolMember: ['tenant_admin', 'asset_manager'],
    bulkAddLoanerPoolMembers: ['tenant_admin', 'asset_manager'],
    bulkRemoveLoanerPoolMembers: ['tenant_admin', 'asset_manager'],
    checkoutLoaner: ['tenant_admin', 'asset_manager', 'technician'],
    quickCheckoutLoaners: ['tenant_admin', 'asset_manager', 'technician'],
    returnLoans: ['tenant_admin', 'asset_manager', 'technician'],
    extendLoan: ['tenant_admin', 'asset_manager', 'technician'],
    // [LOAN] the organisation's custody settings are catalogue-level like the file settings (LIFE-09)
    getCustodySettings: ALL,
    putCustodySettings: ['tenant_admin', 'asset_manager'],
    // files (M2-FILE): everyone reads attachments; uploading needs attachment:write; settings are catalogue-level
    listAttachments: ALL,
    getAttachment: ALL,
    createAttachment: ['tenant_admin', 'asset_manager', 'technician'],
    completeAttachment: ['tenant_admin', 'asset_manager', 'technician'],
    archiveAttachment: ['tenant_admin', 'asset_manager', 'technician'],
    getFilesSettings: ALL,
    putFilesSettings: ['tenant_admin', 'asset_manager'],
    // [M2-W2 LABELS] printing needs asset:label; calibrating a template needs catalog:manage
    listLabelTemplates: ['tenant_admin', 'asset_manager', 'technician'],
    getLabelTemplate: ['tenant_admin', 'asset_manager', 'technician'],
    updateLabelTemplate: ['tenant_admin', 'asset_manager'],
    createLabelBatch: ['tenant_admin', 'asset_manager', 'technician'],
    listLabelBatches: ['tenant_admin', 'asset_manager', 'technician'],
    getLabelBatch: ['tenant_admin', 'asset_manager', 'technician'],
    // [STK] stocktakes (ED-51, founder decision 2026-12-01): technicians, asset managers, administrators
    // and auditors, never a Viewer (neither running nor reading them)
    listStocktakes: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    getStocktake: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    getStocktakeVariance: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    listStocktakeItems: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    createStocktake: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    scanStocktake: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    markStocktakeItem: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    completeStocktake: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    cancelStocktake: ['tenant_admin', 'asset_manager', 'technician', 'auditor'],
    // [M5-AUD] the audit log screen (ED-73): its readers see the facets and the retention; only an
    // organisation-wide Administrator changes the retention
    getAuditLogFacets: ['tenant_admin', 'asset_manager', 'auditor'],
    getAuditLogSettings: ['tenant_admin', 'asset_manager', 'auditor'],
    putAuditLogSettings: ['tenant_admin'],
  };
  it.each(Object.entries(allowed))('%s is allowed for exactly %j', (operationId, expectedRoles) => {
    const op = operations.find((o) => o.operationId === operationId);
    expect(op, `operation ${operationId} not found in the contract`).toBeDefined();
    const actual = BUILTIN_ROLES.filter(
      (r) => decideAccess(ruleOf(op!), subjectOf(r.key)) === 'allow',
    ).map((r) => r.key);
    expect(actual.sort()).toEqual([...expectedRoles].sort());
  });

  it('no non-admin role can mutate users, roles or API keys', () => {
    const sensitive = operations.filter(
      (o) => o.permission === 'user:manage' || o.permission === 'apikey:manage',
    );
    expect(sensitive.length).toBeGreaterThanOrEqual(11);
    for (const op of sensitive) {
      for (const roleKey of roles.filter((r) => r !== 'tenant_admin')) {
        expect(decideAccess(ruleOf(op), subjectOf(roleKey)), `${roleKey} ${op.operationId}`).toBe(
          'forbidden',
        );
      }
    }
  });
});
