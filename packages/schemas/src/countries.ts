/**
 * Countries and the organisation's defaults that follow from its country (0.8.0, ED-86), shared by the API, the web
 * app and the phone app.
 *
 * An organisation has a COUNTRY (`app.tenant.country`, ISO 3166-1 alpha-2): the starting point of the defaults below,
 * shown to the operator. Each default is only a default: the organisation's administrator can change every setting
 * in Settings > Organisation, and changing the country never changes a setting already chosen or any stored data.
 *
 * Sources:
 *  - The codes: ISO 3166-1 alpha-2, the 249 officially assigned codes (https://www.iso.org/iso-3166-country-codes.html).
 *    Names are never stored: the apps show them with `Intl.DisplayNames` in the reader's language.
 *  - First day of the week: Unicode CLDR 48 `supplementalData.xml` `<weekData><firstDay>`, as Node 24's ICU 78 reports
 *    it with `Intl.Locale.prototype.getWeekInfo()` (a unit test checks the table against it).
 *  - Financial year start: see {@link FINANCIAL_YEAR_START_MONTH}.
 *  - Currency: ISO 4217 (the currency in general use for prices in the country; see {@link COUNTRY_CURRENCY}).
 */

/** Every ISO 3166-1 alpha-2 code (officially assigned), sorted. */
export const COUNTRY_CODES: readonly string[] = (
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO ' +
  'FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE ' +
  'JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO ' +
  'MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW ' +
  'PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM ' +
  'TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ');

const COUNTRY_SET: ReadonlySet<string> = new Set(COUNTRY_CODES);

/** Whether `code` is an ISO 3166-1 alpha-2 code (capitals). */
export function isCountryCode(code: string): boolean {
  return COUNTRY_SET.has(code);
}

/**
 * The country of an organisation that has none to go by: no browser hint at sign-up (the CLI, the seed, an API
 * client), and every organisation created before 0.8.0 without billing details. The same choice as the default time
 * zone (`Asia/Kolkata`, ED-84): the first customers are in India.
 */
export const DEFAULT_COUNTRY = 'IN';

// ------------------------------------------------------------------------------------------- first day of the week

/** ISO 8601 day numbers, as `Intl.Locale` `getWeekInfo().firstDay`: 1 Monday ... 7 Sunday. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

/**
 * The countries whose week does NOT start on Monday (CLDR 48 `weekData`; every other country: Monday). Sunday for
 * the United States, Canada, Japan, Brazil, India, Israel, Saudi Arabia and others; Saturday for much of the Middle
 * East and North Africa; Friday for the Maldives.
 */
export const FIRST_DAY_NOT_MONDAY: Readonly<Record<string, Weekday>> = {
  ...Object.fromEntries(
    (
      'AG AS BD BR BS BT BW BZ CA CO DM DO ET GT GU HK HN ID IL IN IS JM JP KE KH KR LA MH MM MO MT MX MZ NI NP PA ' +
      'PE PH PK PR PT PY SA SG SV TH TT TW UM US VE VI WS YE ZA ZW'
    )
      .split(' ')
      .map((c) => [c, 7]),
  ),
  ...Object.fromEntries('AF BH DJ DZ EG IQ IR JO KW LY OM QA SD SY'.split(' ').map((c) => [c, 6])),
  MV: 5,
};

/** The first day of the week in `country` (CLDR), Monday when unknown. */
export function defaultFirstDayOfWeek(country: string | null | undefined): Weekday {
  return (country && FIRST_DAY_NOT_MONDAY[country]) || 1;
}

/**
 * The first day of the week of an organisation created before 0.8.0: Monday, what the weekly report buckets always
 * used (ISO weeks), so nothing an existing organisation sees moves. New organisations take their country's.
 */
export const EXISTING_FIRST_DAY_OF_WEEK: Weekday = 1;

// ---------------------------------------------------------------------------------------------- financial year

/**
 * The month the financial year usually starts in, for the countries where that is not January (every other country:
 * January, the calendar year). It is the year most organisations there keep their accounts and file their taxes for;
 * an organisation can choose any month.
 *  - IN April: Income-tax Act 1961 s.2(34) and s.3, the "previous year" from 1 April to 31 March.
 *  - GB April: the "financial year" of corporation tax, 1 April to 31 March (HMRC, Corporation Tax rates; the
 *    personal tax year starts on 6 April).
 *  - JP April: the fiscal year of the government and most companies, 1 April to 31 March (Public Finance Act art. 11).
 *  - NZ April: the standard income year, 1 April to 31 March (Inland Revenue, "balance date").
 *  - HK April: the year of assessment, 1 April to 31 March (Inland Revenue Ordinance, Cap. 112).
 *  - LK April: the year of assessment, 1 April to 31 March (Inland Revenue Act No. 24 of 2017).
 *  - ZA March: the tax year of individuals, 1 March to the end of February (SARS); the usual year end of companies.
 *  - AU July: the income year, 1 July to 30 June (Australian Taxation Office).
 *  - PK July: the tax year, 1 July to 30 June (Income Tax Ordinance 2001 s.74).
 *  - BD July: the income year, 1 July to 30 June (Income Tax Act 2023).
 * The United States, Canada and most of Europe file on the calendar year by default (January).
 */
export const FINANCIAL_YEAR_START_MONTH: Readonly<Record<string, number>> = {
  IN: 4,
  GB: 4,
  JP: 4,
  NZ: 4,
  HK: 4,
  LK: 4,
  ZA: 3,
  AU: 7,
  PK: 7,
  BD: 7,
};

/** The month (1-12) the financial year usually starts in `country`, January when unknown. */
export function defaultFinancialYearStartMonth(country: string | null | undefined): number {
  return (country && FINANCIAL_YEAR_START_MONTH[country]) || 1;
}

/**
 * The financial year holding `day` (`YYYY-MM-DD`, a calendar day of the organisation) for a year starting in
 * `startMonth`: its first and last day, inclusive.
 */
export function financialYearOf(day: string, startMonth: number): { start: string; end: string } {
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7));
  const startYear = month >= startMonth ? year : year - 1;
  const pad = (n: number) => String(n).padStart(2, '0');
  const start = `${startYear}-${pad(startMonth)}-01`;
  // the day before the next start
  const next = new Date(Date.UTC(startYear + 1, startMonth - 1, 1) - 86_400_000);
  return { start, end: next.toISOString().slice(0, 10) };
}

/** The start (`YYYY-MM-DD`) of the week holding `day` for a week starting on `firstDay`. */
export function weekStartOf(day: string, firstDay: number): string {
  const ms = Date.parse(`${day}T00:00:00Z`);
  const isoDay = ((new Date(ms).getUTCDay() + 6) % 7) + 1; // 1 Monday ... 7 Sunday
  const back = (isoDay - firstDay + 7) % 7;
  return new Date(ms - back * 86_400_000).toISOString().slice(0, 10);
}

// --------------------------------------------------------------------------------------------------- currency

/**
 * The currency (ISO 4217) a new organisation in a country records its purchase prices in, until it chooses another.
 * Where a country uses a foreign currency (Ecuador, Panama, Timor-Leste: the US dollar; Kosovo is not an ISO code)
 * that one. Countries with no currency of their own here (Antarctica) fall back to {@link FALLBACK_CURRENCY}.
 * Recent changes: Croatia (2023) and Bulgaria (2026) use the euro; Curaçao and Sint Maarten the Caribbean guilder (XCG,
 * 2025); Zimbabwe the ZiG (ZWG, 2024).
 */
export const COUNTRY_CURRENCY: Readonly<Record<string, string>> = Object.fromEntries(
  (
    'AD:EUR AE:AED AF:AFN AG:XCD AI:XCD AL:ALL AM:AMD AO:AOA AR:ARS AS:USD AT:EUR AU:AUD AW:AWG AX:EUR AZ:AZN ' +
    'BA:BAM BB:BBD BD:BDT BE:EUR BF:XOF BG:EUR BH:BHD BI:BIF BJ:XOF BL:EUR BM:BMD BN:BND BO:BOB BQ:USD BR:BRL ' +
    'BS:BSD BT:BTN BV:NOK BW:BWP BY:BYN BZ:BZD CA:CAD CC:AUD CD:CDF CF:XAF CG:XAF CH:CHF CI:XOF CK:NZD CL:CLP ' +
    'CM:XAF CN:CNY CO:COP CR:CRC CU:CUP CV:CVE CW:XCG CX:AUD CY:EUR CZ:CZK DE:EUR DJ:DJF DK:DKK DM:XCD DO:DOP ' +
    'DZ:DZD EC:USD EE:EUR EG:EGP EH:MAD ER:ERN ES:EUR ET:ETB FI:EUR FJ:FJD FK:FKP FM:USD FO:DKK FR:EUR GA:XAF ' +
    'GB:GBP GD:XCD GE:GEL GF:EUR GG:GBP GH:GHS GI:GIP GL:DKK GM:GMD GN:GNF GP:EUR GQ:XAF GR:EUR GS:GBP GT:GTQ ' +
    'GU:USD GW:XOF GY:GYD HK:HKD HM:AUD HN:HNL HR:EUR HT:HTG HU:HUF ID:IDR IE:EUR IL:ILS IM:GBP IN:INR IO:USD ' +
    'IQ:IQD IR:IRR IS:ISK IT:EUR JE:GBP JM:JMD JO:JOD JP:JPY KE:KES KG:KGS KH:KHR KI:AUD KM:KMF KN:XCD KP:KPW ' +
    'KR:KRW KW:KWD KY:KYD KZ:KZT LA:LAK LB:LBP LC:XCD LI:CHF LK:LKR LR:LRD LS:LSL LT:EUR LU:EUR LV:EUR LY:LYD ' +
    'MA:MAD MC:EUR MD:MDL ME:EUR MF:EUR MG:MGA MH:USD MK:MKD ML:XOF MM:MMK MN:MNT MO:MOP MP:USD MQ:EUR MR:MRU ' +
    'MS:XCD MT:EUR MU:MUR MV:MVR MW:MWK MX:MXN MY:MYR MZ:MZN NA:NAD NC:XPF NE:XOF NF:AUD NG:NGN NI:NIO NL:EUR ' +
    'NO:NOK NP:NPR NR:AUD NU:NZD NZ:NZD OM:OMR PA:USD PE:PEN PF:XPF PG:PGK PH:PHP PK:PKR PL:PLN PM:EUR PN:NZD ' +
    'PR:USD PS:ILS PT:EUR PW:USD PY:PYG QA:QAR RE:EUR RO:RON RS:RSD RU:RUB RW:RWF SA:SAR SB:SBD SC:SCR SD:SDG ' +
    'SE:SEK SG:SGD SH:SHP SI:EUR SJ:NOK SK:EUR SL:SLE SM:EUR SN:XOF SO:SOS SR:SRD SS:SSP ST:STN SV:USD SX:XCG ' +
    'SY:SYP SZ:SZL TC:USD TD:XAF TF:EUR TG:XOF TH:THB TJ:TJS TK:NZD TL:USD TM:TMT TN:TND TO:TOP TR:TRY TT:TTD ' +
    'TV:AUD TW:TWD TZ:TZS UA:UAH UG:UGX UM:USD US:USD UY:UYU UZ:UZS VA:EUR VC:XCD VE:VES VG:USD VI:USD VN:VND ' +
    'VU:VUV WF:XPF WS:WST YE:YER YT:EUR ZA:ZAR ZM:ZMW ZW:ZWG'
  )
    .split(' ')
    .map((pair) => pair.split(':') as [string, string]),
);

/** The currency of a country without one in {@link COUNTRY_CURRENCY}. */
export const FALLBACK_CURRENCY = 'USD';

/** The usual currency of `country` (ISO 4217), US dollars when unknown. */
export function defaultCurrency(country: string | null | undefined): string {
  return (country && COUNTRY_CURRENCY[country]) || FALLBACK_CURRENCY;
}

// --------------------------------------------------------------------------------------------- from the browser

/**
 * The country a language tag points to: its region (`en-GB` -> GB, `es-419` -> null: a region of the world, not a
 * country), else the likely region of the language (`de` -> DE, `hi` -> IN, `en` -> US: CLDR likely subtags, through
 * `Intl.Locale.prototype.maximize`). Null when there is none or it is not a country code.
 */
export function countryOfLocale(tag: string | null | undefined): string | null {
  if (!tag) return null;
  try {
    const locale = new Intl.Locale(tag.trim());
    const region = locale.region ?? locale.maximize().region;
    return region && isCountryCode(region) ? region : null;
  } catch {
    return null;
  }
}

/**
 * The country of the first language of an `Accept-Language` header (or of `navigator.languages`) that names or
 * implies one: `en-IN,en;q=0.9` -> IN. Quality values are respected (highest first); `*` is skipped.
 */
export function countryOfLanguages(
  header: string | readonly string[] | null | undefined,
): string | null {
  if (!header) return null;
  const locales = (typeof header === 'string' ? header.split(',') : [...header])
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const quality = q ? Number(q.slice(2)) : 1;
      return { tag: tag.trim(), quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter((i) => i.tag && i.tag !== '*' && i.quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .slice(0, 10)
    .flatMap((i) => {
      try {
        return [new Intl.Locale(i.tag)];
      } catch {
        return [];
      }
    });
  for (const locale of locales) {
    if (locale.region && isCountryCode(locale.region)) return locale.region;
    // a bare language: the same language with a country further down ("en, en-IN" is India), else its likely one
    const regional = locales.find(
      (l) => l.language === locale.language && l.region && isCountryCode(l.region),
    );
    if (regional) return regional.region!;
    const country = countryOfLocale(locale.toString());
    if (country) return country;
  }
  return null;
}

/** The country of a new organisation: a valid hint, else {@link DEFAULT_COUNTRY}. */
export function initialCountry(hint: string | null | undefined): string {
  const code = hint?.trim().toUpperCase();
  return code && isCountryCode(code) ? code : DEFAULT_COUNTRY;
}

/** The settings a new organisation in `country` starts with. */
export function organisationDefaults(country: string): {
  country: string;
  base_currency: string;
  first_day_of_week: Weekday;
  financial_year_start_month: number;
} {
  return {
    country,
    base_currency: defaultCurrency(country),
    first_day_of_week: defaultFirstDayOfWeek(country),
    financial_year_start_month: defaultFinancialYearStartMonth(country),
  };
}
