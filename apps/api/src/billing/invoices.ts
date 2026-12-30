import { languageDirection } from '@assettracker/schemas';
import { Inject, Injectable, Logger } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { APP_CONFIG } from '../config/config.module.js';
import type { AppConfig } from '../config/env.js';
import { PLANS, type CardPlanKey } from '../control-plane/index.js';
import { IdentityDb, type IdentityTx } from '../identity/index.js';
import { uuidv7 } from '../ids/uuidv7.js';
import { mailDate, mailMoney, mailText } from '../mail/index.js';
import { problem } from '../platform/index.js';
import { STORAGE_ADAPTER, type StorageAdapter } from '../ports/index.js';
import { ServiceSettings } from '../service-settings/index.js';
import { Prisma } from '../tenancy/index.js';
import { invoiceTexts } from './invoice-texts.js';
import type { StoredLocationEvidence } from './location.js';
import {
  printable,
  registerPdfFonts,
  scriptOfLanguage,
  writeText,
  type WriteOptions,
} from './pdf-fonts.js';
import { ControlPlaneMailer } from './control-plane-mailer.js';
import {
  documentNumber,
  exportWithIgst,
  financialYear,
  GST_STATES,
  indianDay,
  splitTax,
  supplyForPayment,
  type SupplyType,
} from './gst.js';

/** How long the renewal job tries again an invoice mail that failed (AUDIT B.159, M9). */
const MAIL_RETRY_DAYS = 7;

/** The supplier's details as printed (a snapshot is kept on every invoice). */
export interface SupplierDetails {
  legal_name: string;
  address: string;
  gstin: string | null;
  /** Our CIN; absent or null on a document issued without one: no line. */
  cin?: string | null;
  state_code: string | null;
}

/** The customer's details as printed (from the billing details, else the name and email of the checkout). */
export interface CustomerDetails {
  legal_name: string;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  postal_code: string | null;
  state_code: string | null;
  country: string;
  gstin: string | null;
  email: string | null;
}

export interface InvoiceRow {
  id: string;
  kind: 'invoice' | 'credit_note';
  number: string;
  financial_year: string;
  sequence: number;
  tenant_id: string | null;
  signup_id: string | null;
  subscription_id: string | null;
  payment_id: string;
  original_invoice_id: string | null;
  issued_on: Date;
  supplier: SupplierDetails;
  customer: CustomerDetails;
  place_of_supply: string;
  supply_type: SupplyType;
  sac: string;
  description: string;
  period_start: Date | null;
  period_end: Date | null;
  currency: string;
  amount_taxable: bigint | number;
  cgst: bigint | number;
  sgst: bigint | number;
  igst: bigint | number;
  amount_total: bigint | number;
  tax_rate_bp: number;
  /** ED-99: the tax Stripe Tax collected on top of our price (a customer abroad), and its name; null: none. */
  foreign_tax_amount: bigint | number | null;
  foreign_tax_label: string | null;
  /** ED-101: the logo it was issued with (a snapshot: a later logo never changes an issued document). */
  logo_image_id?: string | null;
  pdf_key: string | null;
  emailed_at: Date | null;
  created_at: Date;
}

export const INVOICE_COLUMNS = `id::text as id, kind, number, financial_year, sequence, tenant_id::text as tenant_id,
  signup_id::text as signup_id, subscription_id::text as subscription_id, payment_id::text as payment_id,
  original_invoice_id::text as original_invoice_id, issued_on, supplier, customer, place_of_supply, supply_type, sac,
  description, period_start, period_end, currency, amount_taxable, cgst, sgst, igst, amount_total, tax_rate_bp, pdf_key,
  emailed_at, created_at, foreign_tax_amount, foreign_tax_label, logo_image_id`;

const n = (v: bigint | number) => Number(v);

/**
 * The store's owner of OUR billing documents: a reserved id in the 	enants/<id>/<year>/<uuid> key scheme (M2-SEC-02)
 * that is no organisation, so the purge of an organisation never removes its invoices (statutory retention).
 */
export const BILLING_DOCUMENTS_OWNER = '00000000-0000-4000-8000-00000000b111';
const PrismaRaw = (sql: string) => Prisma.raw(sql);

/** What an invoice is for: a paid payment of a subscription. */
export interface InvoiceInput {
  paymentId: string;
  tenantId: string | null;
  signupId: string | null;
  subscriptionId: string;
  plan: CardPlanKey;
  interval: 'monthly' | 'yearly';
  periodStart: Date | null;
  periodEnd: Date | null;
  currency: string;
  amountTaxable: number;
  amountTax: number;
  fallbackCustomer: { name: string | null; email: string | null };
  issuedAt: Date;
  /** The provider reported a card or payer outside India (an export); null/absent: Indian. */
  international?: boolean | null;
  /** 0.8.3: the location evidence of the payment, kept on the invoice for the statutory period. */
  locationEvidence?: StoredLocationEvidence | null;
  /** ED-99: the tax Stripe Tax calculated and collected on top of our price for a customer abroad (never GST). */
  foreignTax?: { amount: number; label: string } | null;
}

/**
 * Our GST tax invoices and credit notes (ED-85). One invoice per successful payment, numbered in a consecutive series
 * per financial year: the number is taken from `identity.invoice_series` INSIDE the transaction that records the
 * payment (the series row stays locked until it commits; a rolled-back transaction gives the number back), so the
 * series has no gap and no duplicate under concurrency. The PDF (pdfkit, embedded Noto fonts) is rendered after the commit,
 * stored under `tenants/<BILLING_DOCUMENTS_OWNER>/<year>/<id>.pdf` (no organisation's prefix) and mailed; a failed render is
 * retried by the renewal job (`pdf_key` empty), a failed mail for `MAIL_RETRY_DAYS` days (`emailed_at` empty; AUDIT
 * B.159), and the download renders it again when missing.
 */
@Injectable()
export class InvoiceService {
  private readonly logger = new Logger(InvoiceService.name);

  constructor(
    private readonly identity: IdentityDb,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly mailer: ControlPlaneMailer,
    private readonly settings: ServiceSettings,
  ) {}

  /** Our company in force now (ED-101: the operator console's, else the server's), copied into each document. */
  supplier(): SupplierDetails {
    return this.settings.company;
  }

  /** The next number of a series, taken in the caller's transaction (no gaps: the row is locked until commit). */
  private async nextNumber(
    itx: IdentityTx,
    kind: 'invoice' | 'credit_note',
    fy: string,
  ): Promise<number> {
    const rows = await itx.$queryRaw<Array<{ n: number }>>`
      insert into identity.invoice_series (series, next_number) values (${`${kind}:${fy}`}, 2)
      on conflict (series) do update set next_number = identity.invoice_series.next_number + 1, updated_at = now()
      returning next_number - 1 as n`;
    return Number(rows[0]!.n);
  }

  private async customerOf(
    itx: IdentityTx,
    tenantId: string | null,
    fallback: { name: string | null; email: string | null },
  ): Promise<CustomerDetails> {
    if (tenantId) {
      const rows = await itx.$queryRaw<
        Array<Omit<CustomerDetails, 'email'> & { email: string | null }>
      >`
        select legal_name, address_line1, address_line2, city, postal_code, state_code, country, gstin, email
          from identity.billing_profile where tenant_id = ${tenantId}::uuid`;
      const p = rows[0];
      if (p) return { ...p, email: p.email ?? fallback.email };
    }
    return {
      legal_name: fallback.name ?? fallback.email ?? 'Customer',
      address_line1: null,
      address_line2: null,
      city: null,
      postal_code: null,
      state_code: null,
      country: 'IN',
      gstin: null,
      email: fallback.email,
    };
  }

  /** Issues the invoice of a paid payment, in the caller's transaction; idempotent per payment. */
  async issueInTx(itx: IdentityTx, input: InvoiceInput): Promise<string> {
    const existing = await itx.$queryRaw<Array<{ id: string }>>`
      select id::text as id from identity.billing_invoice
       where payment_id = ${input.paymentId}::uuid and kind = 'invoice'`;
    if (existing[0]) return existing[0].id;
    const supplier = this.supplier();
    const customer = await this.customerOf(itx, input.tenantId, input.fallbackCustomer);
    // GST rule of 2026-12-15: the payment (the card's country as the provider reports it), not the typed billing
    // country, decides an export
    const supply = supplyForPayment(
      { country: customer.country, stateCode: customer.state_code },
      supplier.state_code,
      { currency: input.currency, international: input.international ?? null },
    );
    // tax charged on an export (the details changed after the checkout) is still tax: IGST
    const effective =
      supply.supplyType === 'export' && input.amountTax > 0
        ? { ...supply, supplyType: 'inter_state' as const }
        : supply;
    let split = splitTax(input.amountTax, this.config.BILLING_GST_RATE_BP, effective);
    let amountTaxable = input.amountTaxable;
    // ED-99: without a Letter of Undertaking an export pays IGST, taken out of the price paid (which stays the same)
    if (effective.supplyType === 'export' && !this.config.BILLING_EXPORT_UNDER_LUT) {
      const rate = this.config.BILLING_GST_RATE_BP;
      const out = exportWithIgst(input.amountTaxable, rate);
      amountTaxable = out.taxable;
      split = { ...split, igst: out.igst, rateBp: rate };
    }
    const fy = financialYear(input.issuedAt);
    const seq = await this.nextNumber(itx, 'invoice', fy);
    const id = uuidv7();
    const plan = PLANS[input.plan].name;
    const period =
      input.periodStart && input.periodEnd
        ? ` (${indianDay(input.periodStart)} to ${indianDay(new Date(input.periodEnd.getTime() - 1))})`
        : '';
    await itx.$executeRaw`
      insert into identity.billing_invoice
        (id, kind, number, financial_year, sequence, tenant_id, signup_id, subscription_id, payment_id, issued_on,
         supplier, customer, place_of_supply, supply_type, sac, description, period_start, period_end, currency,
         amount_taxable, cgst, sgst, igst, amount_total, tax_rate_bp, location_evidence, foreign_tax_amount,
         foreign_tax_label, logo_image_id)
      values (${id}::uuid, 'invoice', ${documentNumber(this.config.BILLING_INVOICE_PREFIX, fy, seq)}, ${fy}, ${seq},
              ${input.tenantId}::uuid, ${input.signupId}::uuid, ${input.subscriptionId}::uuid, ${input.paymentId}::uuid,
              ${indianDay(input.issuedAt)}::date, ${JSON.stringify(supplier)}::jsonb, ${JSON.stringify(customer)}::jsonb,
              ${split.placeOfSupply}, ${split.supplyType}, ${this.config.BILLING_SAC_CODE},
              ${`Axemtra ${plan} plan, ${input.interval}${period}`.slice(0, 300)},
              ${input.periodStart ? indianDay(input.periodStart) : null}::date,
              ${input.periodEnd ? indianDay(new Date(input.periodEnd.getTime() - 1)) : null}::date,
              ${input.currency}, ${amountTaxable}, ${split.cgst}, ${split.sgst}, ${split.igst},
              ${amountTaxable + split.cgst + split.sgst + split.igst}, ${split.rateBp},
              ${input.locationEvidence ? JSON.stringify(input.locationEvidence) : null}::jsonb,
              ${input.foreignTax && input.foreignTax.amount > 0 ? input.foreignTax.amount : null}::bigint,
              ${input.foreignTax && input.foreignTax.amount > 0 ? input.foreignTax.label.slice(0, 200) || 'Tax' : null},
              ${this.settings.logo?.id ?? null})`;
    return id;
  }

  /** A credit note for a refund of `amount` (minor units) of an invoice, in the caller's transaction. */
  async creditNoteInTx(
    itx: IdentityTx,
    invoiceId: string,
    amount: number,
    reason: string,
    issuedAt: Date,
  ): Promise<string> {
    const rows = await itx.$queryRaw<InvoiceRow[]>`
      select ${PrismaRaw(INVOICE_COLUMNS)} from identity.billing_invoice where id = ${invoiceId}::uuid`;
    const inv = rows[0];
    if (!inv) throw new Error(`no invoice ${invoiceId}`);
    const total = n(inv.amount_total);
    const share = Math.min(1, amount / total);
    const part = (v: bigint | number) => Math.round(n(v) * share);
    let cgst = part(inv.cgst);
    let sgst = part(inv.sgst);
    let igst = part(inv.igst);
    const taxable = amount - cgst - sgst - igst;
    // ED-99: the provider gives back its tax in the same proportion (Stripe refunds it with the payment)
    const foreignTax =
      inv.foreign_tax_amount !== null ? Math.round(n(inv.foreign_tax_amount) * share) : null;
    if (taxable < 0) {
      cgst = 0;
      sgst = 0;
      igst = 0;
    }
    const fy = financialYear(issuedAt);
    const seq = await this.nextNumber(itx, 'credit_note', fy);
    const id = uuidv7();
    await itx.$executeRaw`
      insert into identity.billing_invoice
        (id, kind, number, financial_year, sequence, tenant_id, signup_id, subscription_id, payment_id,
         original_invoice_id, issued_on, supplier, customer, place_of_supply, supply_type, sac, description,
         period_start, period_end, currency, amount_taxable, cgst, sgst, igst, amount_total, tax_rate_bp,
         foreign_tax_amount, foreign_tax_label, logo_image_id)
      values (${id}::uuid, 'credit_note', ${documentNumber(this.config.BILLING_CREDIT_NOTE_PREFIX, fy, seq)}, ${fy},
              ${seq}, ${inv.tenant_id}::uuid, ${inv.signup_id}::uuid, ${inv.subscription_id}::uuid,
              ${inv.payment_id}::uuid, ${inv.id}::uuid, ${indianDay(issuedAt)}::date,
              ${JSON.stringify(inv.supplier)}::jsonb, ${JSON.stringify(inv.customer)}::jsonb, ${inv.place_of_supply},
              ${inv.supply_type}, ${inv.sac}, ${`Credit note for invoice ${inv.number}: ${reason}`.slice(0, 300)},
              ${inv.period_start}::date, ${inv.period_end}::date, ${inv.currency},
              ${Math.max(0, taxable)}, ${cgst}, ${sgst}, ${igst}, ${Math.max(0, taxable) + cgst + sgst + igst},
              ${inv.tax_rate_bp}, ${foreignTax}::bigint, ${foreignTax !== null ? inv.foreign_tax_label : null},
              ${this.settings.logo?.id ?? null})`;
    return id;
  }

  async byId(id: string): Promise<InvoiceRow | null> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<InvoiceRow[]>`
          select ${PrismaRaw(INVOICE_COLUMNS)} from identity.billing_invoice where id = ${id}::uuid`,
    );
    return rows[0] ?? null;
  }

  /** The organisation's invoices and credit notes, newest first. */
  async list(tenantId: string): Promise<InvoiceRow[]> {
    return this.identity.tx(
      (itx) =>
        itx.$queryRaw<InvoiceRow[]>`
          select ${PrismaRaw(INVOICE_COLUMNS)} from identity.billing_invoice
           where tenant_id = ${tenantId}::uuid
           order by issued_on desc, created_at desc limit 200`,
    );
  }

  /** The PDF of one of the organisation's invoices: the stored file, else rendered (and stored) again. */
  async pdfFor(tenantId: string, id: string): Promise<{ number: string; body: Buffer }> {
    const inv = await this.byId(id);
    if (!inv || inv.tenant_id !== tenantId) throw problem.notFound('No invoice with this id.');
    if (inv.pdf_key) {
      try {
        const stream = await this.storage.read(inv.pdf_key);
        const chunks: Buffer[] = [];
        for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        return { number: inv.number, body: Buffer.concat(chunks) };
      } catch {
        // missing in the store: rendered again below
      }
    }
    return { number: inv.number, body: await this.store(inv) };
  }

  private async store(inv: InvoiceRow): Promise<Buffer> {
    // ED-87: in the organisation's language and regional format at the time it is first rendered (then stored)
    // ED-101: with the logo it was issued with; one that cannot be read fails the render (tried again), so a document
    // is never stored without it
    const logo = inv.logo_image_id ? await this.settings.image(inv.logo_image_id) : null;
    if (inv.logo_image_id && !logo) throw new Error(`no image ${inv.logo_image_id}`);
    const pdf = await renderInvoicePdf(inv, await this.mailer.regionalFor(inv.tenant_id), logo);
    const key = `tenants/${BILLING_DOCUMENTS_OWNER}/${inv.issued_on.toISOString().slice(0, 4)}/${inv.id}.pdf`;
    await this.storage.write(key, pdf, { contentType: 'application/pdf' });
    await this.identity.tx(
      (itx) =>
        itx.$executeRaw`update identity.billing_invoice set pdf_key = ${key} where id = ${inv.id}::uuid`,
    );
    return pdf;
  }

  /**
   * After the commit: renders and stores the PDF and mails the customer ("Invoice AT/2627/00001"). Best effort; a
   * failure is logged and picked up again by {@link catchUp}.
   */
  async finish(id: string): Promise<void> {
    const inv = await this.byId(id);
    if (!inv) return;
    try {
      if (!inv.pdf_key) await this.store(inv);
    } catch (err) {
      this.logger.error(`invoice ${inv.number}: PDF not stored (${String(err)})`);
      return;
    }
    if (inv.emailed_at || !inv.customer.email) return;
    const credit = inv.kind === 'credit_note';
    // ED-87: the organisation's language and regional format
    const regional = await this.mailer.regionalFor(inv.tenant_id);
    const t = mailText(regional.language);
    const vars = {
      number: inv.number,
      amount: mailMoney(n(inv.amount_total), inv.currency, regional.locale),
      description: inv.description,
    };
    const sent = await this.mailer.send(inv.customer.email, {
      title: t(credit ? 'billing.credit-note.title' : 'billing.invoice.title', vars),
      body: t(credit ? 'billing.credit-note.body' : 'billing.invoice.body', vars),
      url: `${this.config.WEB_BASE_URL.replace(/\/+$/, '')}/settings/plan`,
      ctaLabel: t('billing.cta.invoices'),
      language: regional.language,
    });
    if (sent) {
      await this.identity.tx(
        (itx) =>
          itx.$executeRaw`update identity.billing_invoice set emailed_at = now() where id = ${inv.id}::uuid`,
      );
    }
  }

  /**
   * Invoices whose PDF or mail failed earlier (the renewal job): those without a stored PDF, and (AUDIT B.159, M9: the
   * query read only `pdf_key`, so a mail that failed after the PDF was stored was never sent) those of the last
   * `MAIL_RETRY_DAYS` days with a customer e-mail and no `emailed_at`, in a random order so a few addresses that keep
   * failing never hold back the others. Answers how many were tried.
   */
  async catchUp(limit = 20): Promise<number> {
    const rows = await this.identity.tx(
      (itx) =>
        itx.$queryRaw<Array<{ id: string }>>`
          (select id::text as id from identity.billing_invoice
            where pdf_key is null and created_at < now() - interval '5 minutes'
            order by created_at limit ${limit})
          union
          (select id::text as id from identity.billing_invoice
            where pdf_key is not null and emailed_at is null and coalesce(customer->>'email', '') <> ''
              and created_at < now() - interval '5 minutes'
              and created_at > now() - make_interval(days => ${MAIL_RETRY_DAYS}::int)
            order by random() limit ${limit})`,
    );
    for (const r of rows) await this.finish(r.id);
    return rows.length;
  }
}

/** The logo's largest size on a document, in points. */
const LOGO_WIDTH = 180;
const LOGO_HEIGHT = 48;

/**
 * The GST tax invoice (or credit note) as a one-page A4 PDF. Pure apart from pdfkit. 0.8.1: the embedded Noto fonts
 * (pdf-fonts.ts), so a Hindi document and any name in Latin, Greek, Cyrillic, Devanagari or Arabic script print as
 * text. A right-to-left language (Arabic) mirrors the page: texts aligned right, the title on the left, the amounts
 * in the left column and the descriptions in the right one.
 */
export async function renderInvoicePdf(
  inv: InvoiceRow,
  regional: { language?: string | null; locale?: string | null } = {},
  logo: { bytes: Uint8Array; width: number; height: number } | null = null,
): Promise<Buffer> {
  // ED-87: the texts in the organisation's language, days and amounts in its regional format
  const t = invoiceTexts(regional.language);
  const base = scriptOfLanguage(regional.language);
  const money = (minor: number, currency: string) => mailMoney(minor, currency, regional.locale);
  const doc = new PDFDocument({
    size: 'A4',
    margin: 50,
    compress: true,
    lang: (regional.language ?? 'en').toLowerCase(),
    info: {
      Title: t(inv.kind === 'credit_note' ? 'meta.credit' : 'meta.invoice', { number: inv.number }),
      Producer: 'Axemtra',
      Creator: 'Axemtra',
    },
  });
  registerPdfFonts(doc);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const finished = new Promise<void>((resolve, reject) => {
    doc.on('end', resolve);
    doc.on('error', reject);
  });
  const credit = inv.kind === 'credit_note';
  // right to left (Arabic): every block mirrored, a box at x of width w moves to the page's other side
  const rtl = languageDirection(regional.language) === 'rtl';
  const side = (options?: WriteOptions): WriteOptions | undefined => {
    if (!rtl) return options;
    const o = options ?? {};
    const mirrored: WriteOptions = {
      ...o,
      direction: 'rtl',
      align: o.align === 'right' ? 'left' : 'right',
    };
    if (o.x !== undefined) {
      const width = o.width ?? doc.page.width - doc.page.margins.right - o.x;
      mirrored.x = doc.page.width - o.x - width;
      mirrored.width = width;
    }
    return mirrored;
  };
  const write = (text: string, options?: WriteOptions) => writeText(doc, text, base, side(options));
  const bold = (text: string, options?: WriteOptions) =>
    writeText(doc, text, base, { ...side(options), bold: true });
  const day = (d: Date | null) => (d ? mailDate(d, regional.locale) : '');
  // ED-101: our logo in the top corner across from the title (mirrored with the page), in a box of its own, so the
  // texts below never move over it
  let below = 0;
  if (logo) {
    const scale = Math.min(1, LOGO_WIDTH / logo.width, LOGO_HEIGHT / logo.height);
    const [width, height] = [logo.width * scale, logo.height * scale];
    const { left, right, top } = doc.page.margins;
    doc.image(Buffer.from(logo.bytes), rtl ? doc.page.width - right - width : left, top, {
      width,
      height,
    });
    below = top + height + 10;
  }
  doc.fontSize(16);
  bold(t(credit ? 'title.credit' : 'title.invoice'), { align: 'right' });
  doc.fontSize(9);
  write(t('original'), { align: 'right' });
  doc.moveDown();
  doc.y = Math.max(doc.y, below);
  doc.fontSize(11);
  bold(printable(inv.supplier.legal_name));
  doc.fontSize(9);
  write(printable(inv.supplier.address));
  write(t('gstin', { gstin: inv.supplier.gstin ?? t('gstin.unset') }));
  if (inv.supplier.cin) write(t('cin', { cin: inv.supplier.cin }));
  if (inv.supplier.state_code) {
    write(
      t('state', {
        name: GST_STATES[inv.supplier.state_code] ?? '',
        code: inv.supplier.state_code,
      }),
    );
  }
  doc.moveDown();
  bold(t(credit ? 'number.credit' : 'number.invoice', { number: inv.number }));
  write(t('issued', { day: day(inv.issued_on) }));
  write(t('place-of-supply', { place: printable(inv.place_of_supply) }));
  write(t('reverse-charge'));
  doc.moveDown();
  bold(t('bill-to'));
  const c = inv.customer;
  write(printable(c.legal_name));
  for (const line of [
    c.address_line1,
    c.address_line2,
    [c.city, c.postal_code].filter(Boolean).join(' '),
  ]) {
    if (line) write(printable(line));
  }
  if (c.state_code) write(t('state', { name: GST_STATES[c.state_code] ?? '', code: c.state_code }));
  if (c.country && c.country !== 'IN') write(t('country', { country: c.country }));
  write(t('gstin', { gstin: c.gstin ?? t('gstin.unregistered') }));
  doc.moveDown();
  const rows: Array<[string, string]> = [
    [
      t('line', { description: printable(inv.description), sac: inv.sac }),
      money(n(inv.amount_taxable), inv.currency),
    ],
  ];
  const rate = inv.tax_rate_bp / 100;
  if (inv.supply_type === 'intra_state') {
    rows.push([t('cgst', { rate: rate / 2 }), money(n(inv.cgst), inv.currency)]);
    rows.push([t('sgst', { rate: rate / 2 }), money(n(inv.sgst), inv.currency)]);
  } else if (inv.supply_type === 'inter_state') {
    rows.push([t('igst', { rate }), money(n(inv.igst), inv.currency)]);
  } else if (n(inv.igst) > 0) {
    // ED-99: an export without a Letter of Undertaking (BILLING_EXPORT_UNDER_LUT=false)
    rows.push([t('igst.export-paid', { rate }), money(n(inv.igst), inv.currency)]);
  } else {
    rows.push([t('igst.export'), money(0, inv.currency)]);
  }
  const x = 50;
  const w = doc.page.width - 100;
  for (const [label, value] of rows) {
    const y = doc.y;
    write(label, { x, y, width: w - 130 });
    const after = doc.y;
    write(value, { x: x + w - 130, y, width: 130, align: 'right' });
    doc.y = Math.max(after, doc.y);
    doc.moveDown(0.4);
  }
  const y = doc.y + 4;
  doc
    .moveTo(x, y)
    .lineTo(x + w, y)
    .stroke();
  doc.moveDown(0.6);
  const ty = doc.y;
  bold(t(credit ? 'total.credit' : 'total.invoice'), { x, y: ty, width: w - 130 });
  bold(money(n(inv.amount_total), inv.currency), {
    x: x + w - 130,
    y: ty,
    width: 130,
    align: 'right',
  });
  // ED-99: the tax Stripe Tax collected for the customer's country, on top of our invoice's total (not GST; Stripe
  // calculated it, the supplier files it where it is registered)
  if (inv.foreign_tax_amount !== null && n(inv.foreign_tax_amount) > 0) {
    doc.moveDown(0.6);
    for (const [label, value] of [
      [
        t('foreign-tax', { label: printable(inv.foreign_tax_label ?? '') }),
        money(n(inv.foreign_tax_amount), inv.currency),
      ],
      [t('total.charged'), money(n(inv.amount_total) + n(inv.foreign_tax_amount), inv.currency)],
    ] as const) {
      const fy = doc.y;
      write(label, { x, y: fy, width: w - 130 });
      const after = doc.y;
      write(value, { x: x + w - 130, y: fy, width: 130, align: 'right' });
      doc.y = Math.max(after, doc.y);
      doc.moveDown(0.4);
    }
  }
  doc.moveDown(2);
  doc.fontSize(8);
  write(t(credit ? 'note.credit' : 'note.invoice'), { x, y: doc.y, width: w });
  doc.moveDown(2);
  write(t('for', { supplier: printable(inv.supplier.legal_name) }), { width: w, align: 'right' });
  write(t('signatory'), { width: w, align: 'right' });
  doc.end();
  await finished;
  return Buffer.concat(chunks);
}
