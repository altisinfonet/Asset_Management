/** Why the user landed on the login screen (shown as a banner). */
export type LoginReason = 'expired' | 'signed_out' | 'password_reset';

/**
 * Every in-app URL is built here (ADR-0002). Detail pages are fixed paths with a query string,
 * never `/assets/<id>`, because the static export can only prerender paths known at build time.
 */
export const routes = {
  login: '/login',
  /** Login with a post-login destination (`next`) and/or the reason the user is here. */
  loginWith: ({ next, reason }: { next?: string; reason?: LoginReason } = {}) => {
    const params = new URLSearchParams();
    if (reason) params.set('reason', reason);
    if (next && next !== '/') params.set('next', next);
    const query = params.toString();
    return query ? `/login?${query}` : '/login';
  },
  forgotPassword: '/forgot-password',
  resetPassword: (token: string) => `/reset-password?token=${encodeURIComponent(token)}`,
  invitation: (token: string) => `/invitation?token=${encodeURIComponent(token)}`,
  /** V1.1-6: public, the receiver's e-mailed link to confirm a hand-over. */
  confirmReceipt: (token: string) => `/confirm-receipt?token=${encodeURIComponent(token)}`,
  /** M6-TOPS-01 (ED-78): public self-service sign-up and its email link. */
  signup: '/signup',
  signupVerify: (token: string) => `/signup/verify?token=${encodeURIComponent(token)}`,
  /** MFA enrolment (QR + recovery codes); `next` is where to go afterwards. */
  mfaEnrol: (next?: string) =>
    next && next !== '/' ? `/mfa/enroll?next=${encodeURIComponent(next)}` : '/mfa/enroll',
  security: '/account/security',
  /** ED-98: where Google or Microsoft sends the browser back (registered with the provider; trailing slash). */
  federatedCallback: (provider: 'google' | 'microsoft') => `/auth/callback/${provider}/`,
  /** 0.8.1: Account > Preferences, the person's own language, regional format and time zone (moved from Security). */
  preferences: '/account/preferences',
  /** M6-TOPS-06 (ED-83): Help and support (guides, the support address, Contact support), in the user menu. */
  help: '/help',
  /** M6-MOBL-02 (ED-80): Account > Delete account, and the public pages around it. */
  deleteAccount: '/account/delete',
  accountDeleted: '/account-deleted',
  /** Public: how to delete an account (Google Play's web link; draft text for the lawyer). */
  deleteAccountInfo: '/delete-account',
  accountDeletionConfirm: (token: string) =>
    `/account-deletion/confirm?token=${encodeURIComponent(token)}`,
  accountDeletionCancel: (token: string) =>
    `/account-deletion/cancel?token=${encodeURIComponent(token)}`,
  dashboard: '/',
  assets: '/assets',
  assetView: (id: string, tab?: string) =>
    `/assets/view?id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`,
  /** Asset opened by a scan: the primary custody action takes focus (rapid desk workflow). */
  assetScanned: (id: string) => `/assets/view?id=${encodeURIComponent(id)}&scanned=1`,
  assetNew: '/assets/new',
  /** New asset prefilled from an existing one (everything but tag and serial). */
  assetClone: (id: string) => `/assets/new?clone=${encodeURIComponent(id)}`,
  assetEdit: (id: string) => `/assets/edit?id=${encodeURIComponent(id)}`,
  /** Resolve a scanned tag or QR code to an asset (`/s/<code>` redirects here). */
  assetByCode: (code: string) => `/assets/view?code=${encodeURIComponent(code)}`,
  /**
   * The asset list opened with a filter: a location (with its sublocations), a holder, a state
   * type (`state_type`, comma-separated for several), checked-out assets (`assigned=yes`), the
   * overdue ones (`overdue=1`), a model (`model_id`), the archived ones (`archived=only`) or the
   * assets of one receipt (`receipt_id`, ED-42).
   */
  assetsFiltered: ({
    location,
    department,
    person,
    stateType,
    assigned,
    overdue,
    model,
    archived,
    receipt,
    status,
    category,
  }: {
    location?: string;
    department?: string;
    person?: string;
    stateType?: string;
    assigned?: boolean;
    overdue?: boolean;
    model?: string;
    archived?: 'include' | 'only';
    receipt?: string;
    /** A status label (`status`) or a category (`category`), as the list's own filters link them. */
    status?: string;
    category?: string;
  }) => {
    const params = new URLSearchParams();
    if (location) params.set('location', location);
    if (department) params.set('department', department);
    if (person) params.set('person', person);
    if (model) params.set('model_id', model);
    if (stateType) params.set('state_type', stateType);
    if (assigned) params.set('assigned', 'yes');
    if (overdue) params.set('overdue', '1');
    if (archived) params.set('archived', archived);
    if (receipt) params.set('receipt_id', receipt);
    if (status) params.set('status', status);
    if (category) params.set('category', category);
    const query = params.toString();
    return query ? `/assets?${query}` : '/assets';
  },
  /** Locations tree, optionally with one location selected (`?id=`). */
  locations: (id?: string) => (id ? `/locations?id=${encodeURIComponent(id)}` : '/locations'),
  /** Stock: models (units by state), accessories and consumables; `kind` picks the tab. */
  stock: (kind?: 'accessory' | 'consumable' | 'model') => (kind ? `/stock?kind=${kind}` : '/stock'),
  /** One model with its units by state and its minimum (M2-REG-04). */
  stockModel: (id: string) => `/stock/model?id=${encodeURIComponent(id)}`,
  /** Receive N units of a model (one serial number per unit); `model` preselects it. */
  stockReceive: (model?: string) =>
    model ? `/stock/receive?model=${encodeURIComponent(model)}` : '/stock/receive',
  stockView: (kind: 'accessory' | 'consumable', id: string, tab?: string) =>
    `/stock/view?kind=${kind}&id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`,
  /** Software licences (M5-LIC): the list, and one licence with its seats. */
  licenses: '/licenses',
  licenseView: (id: string) => `/licenses/view?id=${encodeURIComponent(id)}`,
  /** Repair log; `id` opens one repair's drawer. */
  repairs: (id?: string) => (id ? `/repairs?id=${encodeURIComponent(id)}` : '/repairs'),
  /** Loaner dashboard: pool cards, overdue loans, recent activity. */
  loaners: '/loaners',
  /** The loaner desk: `lend` (default) or `return` (bulk return by scan). */
  loanerDesk: (mode?: 'lend' | 'return') =>
    mode === 'return' ? '/loaners/desk?mode=return' : '/loaners/desk',
  /** V1.1-6: the screen turned towards the receiver to confirm one hand-over. */
  handOver: (assignmentId: string) => `/hand-over?assignment=${encodeURIComponent(assignmentId)}`,
  /** Pools and the organisation's loan defaults. */
  loanerPools: '/loaners/pools',
  /** One pool with its devices; `show` filters them (available, on loan, overdue, due today). */
  loanerPool: (id: string, show?: 'available' | 'on_loan' | 'overdue' | 'due_today') =>
    `/loaners/pool?id=${encodeURIComponent(id)}${show ? `&show=${show}` : ''}`,
  /**
   * The standard reports (M5-RPT-01, ED-72), run one at a time on `/reports/run`: `report` picks one,
   * the other parameters are its filters (lists comma-separated), `sort` and the shown columns
   * (`cols`). Without a report: the Reports overview (`/reports`, founder request 2026-12-08). An old
   * link `/reports?report=...` still opens the report (the overview forwards it).
   */
  reports: (report?: string, filters: Record<string, string> = {}) => {
    if (!report) return '/reports';
    const params = new URLSearchParams();
    params.set('report', report);
    for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
    return `/reports/run?${params.toString()}`;
  },
  /** The report runner without a report chosen (it opens the first one the user may run). */
  reportsRun: '/reports/run',
  /**
   * The Reports overview with a date range: a preset (`7d`, `30d`, `90d`, `12m`) or `custom` with
   * `from` and `to` (the organisation's days, inclusive). The default (30 days) leaves the address bare.
   */
  reportsOverview: (range?: { range: string; from?: string; to?: string }) => {
    if (!range || range.range === '30d') return '/reports';
    const params = new URLSearchParams({ range: range.range });
    if (range.range === 'custom') {
      if (range.from) params.set('from', range.from);
      if (range.to) params.set('to', range.to);
    }
    return `/reports?${params.toString()}`;
  },
  /** Stocktakes: in progress, completed and cancelled (M3-STK-03). */
  stocktakes: '/stocktakes',
  /** One stocktake (WEB-18); `tab` picks the item filter (`variance`, `missing` ...). */
  stocktake: (id: string, tab?: string) =>
    `/stocktakes/view?id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`,
  /** Past and running imports (resume one from here). */
  imports: '/imports',
  /** The import wizard, step 1; `entity` preselects the kind of data (the Assets page starts it with `asset`). */
  importNew: (entity?: string) =>
    entity ? `/imports/new?entity=${encodeURIComponent(entity)}` : '/imports/new',
  /** One import: the wizard resumes at the step its state calls for (`step` goes back to an earlier one). */
  importJob: (id: string, step?: 'file' | 'mapping' | 'values') =>
    `/imports/job?id=${encodeURIComponent(id)}${step ? `&step=${step}` : ''}`,
  /** The Snipe-IT importer (M5-SNIPE, ED-71): its runs and the saved connections. */
  snipeit: '/imports/snipeit',
  /** One Snipe-IT run: the screen follows the run's state, so reopening it resumes where it is. */
  snipeitRun: (id: string) => `/imports/snipeit/run?id=${encodeURIComponent(id)}`,
  /** A new Snipe-IT run (connect, then choose); `connection` preselects a saved connection. */
  snipeitNew: (connection?: string) =>
    connection
      ? `/imports/snipeit/run?connection=${encodeURIComponent(connection)}`
      : '/imports/snipeit/run',
  /** One webhook endpoint (M5-HOOK, ED-74): its health, actions and delivery log. */
  webhookView: (id: string) => `/settings/webhooks/view?id=${encodeURIComponent(id)}`,
  notificationSettings: '/account/notifications',
  /** The asset list with the progress of a label batch open (the "labels ready" notification). */
  labelBatch: (id: string) => `/assets?label_batch=${encodeURIComponent(id)}`,
  /** The asset list with the progress of a CSV export open (the "export ready" notification). */
  exportJob: (id: string) => `/assets?export=${encodeURIComponent(id)}`,
  people: '/people',
  /** The people list opened with one department chosen (`?department=`). */
  peopleInDepartment: (id: string) => `/people?department=${encodeURIComponent(id)}`,
  personView: (id: string, tab?: string) =>
    `/people/view?id=${encodeURIComponent(id)}${tab ? `&tab=${tab}` : ''}`,
  settings: (section: SettingsSection = 'organisation') => `/settings/${section}`,
  /**
   * Operator console (M4-TOPS-01, ED-58): our own staff, outside the tenant app (own session and
   * CSRF token, never the tenant sign-in). The organisations list is the console's home.
   */
  operator: '/operator',
  operatorLogin: '/operator/login',
  /** M6-TOPS-01 (ED-78): sign-ups waiting for a second Free organisation, and the funnel. */
  operatorSignups: '/operator/signups',
  /** ED-85: the payment providers (keys, test, enable) and the routing rules of new checkouts. */
  operatorPaymentProviders: '/operator/payment-providers',
  /** 0.8.0 (ED-88): the price list per currency. */
  operatorPrices: '/operator/prices',
  /** ED-87: the languages customers may choose. */
  operatorLanguages: '/operator/languages',
  /** ED-101: the settings of the whole service. */
  operatorSettings: '/operator/settings',
  /** The organisations list, optionally searched (`?q=`: name, slug or owner email). */
  operatorOrganisations: (q?: string) => (q ? `/operator?q=${encodeURIComponent(q)}` : '/operator'),
  /** ED-83: the Contact support messages of every organisation, optionally of one (`?organisation=`). */
  operatorSupportRequests: (organisation?: string) =>
    organisation
      ? `/operator/support-requests?organisation=${encodeURIComponent(organisation)}`
      : '/operator/support-requests',
  /** M6-TOPS-03 (ED-96): the busiest organisations, or one organisation's usage (`?organisation=`). */
  operatorUsage: (organisation?: string) =>
    organisation
      ? `/operator/usage?organisation=${encodeURIComponent(organisation)}`
      : '/operator/usage',
  /** The operator audit log, optionally narrowed to one organisation (`?organisation=`). */
  operatorAudit: (organisation?: string) =>
    organisation
      ? `/operator/audit?organisation=${encodeURIComponent(organisation)}`
      : '/operator/audit',
} as const;

/** Settings sections that exist in M1. Keep in sync with `generateStaticParams` in settings/[section]. */
export const SETTINGS_SECTIONS = [
  'organisation',
  // M4-TOPS-03: the first-run set-up guide, reachable again at any time (organisation:manage)
  'setup',
  'users',
  'categories',
  'models',
  'manufacturers',
  'fields',
  'status',
  'tags',
  'vendors',
  'departments',
  'notifications',
  // M4-SHA-02: the full export of the organisation's data (organisation:manage)
  'data-export',
  // M5-AUD-01 (ED-73): the audit log and its retention (audit:read)
  'audit-log',
  // M5-HOOK (ED-74): outgoing webhooks (webhook:manage); one endpoint is /settings/webhooks/view
  'webhooks',
  // M5-API-01 (ED-75): API keys for scripts and integrations (apikey:manage)
  'api-keys',
  // M6-BILL-02 (ED-77): the plan, its usage and the upgrade (organisation:manage)
  'plan',
  // M6-TOPS-04 (ED-82): the organisation's consent for the support console (organisation:manage)
  'support-access',
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

export function isSettingsSection(value: string): value is SettingsSection {
  return (SETTINGS_SECTIONS as readonly string[]).includes(value);
}

const QR_PATH = /^\/s\/([A-Za-z0-9_-]+)\/?$/;

/** Extract the code from a QR deep link path (`/s/<code>`), or null. */
export function parseQrPath(pathname: string): string | null {
  return QR_PATH.exec(pathname)?.[1] ?? null;
}
