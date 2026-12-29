/**
 * Billing details for any country (0.8.0, ED-86): the shape of an address per country and the tax IDs, shared by the
 * API (which checks them) and the web form (which shows them). India keeps exactly the rules of ED-85 (GST state,
 * GSTIN with its check character, an optional PIN code without a format check).
 *
 * Sources:
 *  - Postal codes (label, required, format) and the countries that use a state, province or region in an address:
 *    Google's address metadata for libaddressinput (https://chromium-i18n.appspot.com/ssl-address/data/<CC>, fields
 *    `zip`, `require`, `state_name_type`, `zip_name_type`), the data browsers use for address autofill, and the
 *    Universal Postal Union's addressing pages (https://www.upu.int/en/Postal-Solutions/Programmes-Services/Addressing-Solutions).
 *    Only the formats below are checked; anywhere else the postal code is optional free text (at most 20 characters)
 *    and the region optional free text (at most 100). No check is Latin-only: names and streets may be in any script.
 *  - Region codes: ISO 3166-2 subdivision codes (without the country prefix): US, CA, AU, BR, MX, JP. India keeps the
 *    GST state codes (the first two digits of a GSTIN; CBIC), not ISO 3166-2:IN, because they decide the tax.
 *  - Tax IDs: see {@link TAX_ID_TYPES}.
 */

// ------------------------------------------------------------------------------------------------- India (GST)

/** GST state and union-territory codes (the first two digits of a GSTIN). */
export const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
};

export const GST_STATE_CODES = Object.keys(GST_STATES);

/** A GSTIN's shape: state code, PAN (5 letters, 4 digits, 1 letter), entity number, Z, check character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/**
 * A CIN's shape (India's Corporate Identification Number, on the company's bills): listed or unlisted, industry code,
 * state, year of incorporation, company type, registration number.
 */
export const CIN_PATTERN = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** Whether a GSTIN is well formed and its check character (the last one, mod-36 Luhn) is right. */
export function gstinValid(gstin: string): boolean {
  if (!GSTIN_PATTERN.test(gstin)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(gstin[i]!) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(v / 36) + (v % 36);
  }
  const check = GSTIN_CHARS[(36 - (sum % 36)) % 36];
  return gstin[14] === check;
}

// ---------------------------------------------------------------------------------------------- address shapes

/** The word a country uses for its postal code (the apps translate it). */
export type PostalCodeLabel =
  'pin_code' | 'zip_code' | 'postcode' | 'eircode' | 'cep' | 'postal_code';
/** The word for the level below the country. */
export type RegionLabel = 'state' | 'province' | 'prefecture' | 'region';

export interface AddressFormat {
  postalLabel: PostalCodeLabel;
  /** A format checked (after trimming, case-insensitive); a postal code with a format is required. */
  postalPattern?: RegExp;
  /** An example in the right format, shown as the field's placeholder. */
  postalExample?: string;
  regionLabel: RegionLabel;
  /** The subdivisions to choose from (code -> name); the region is then required. Else free text, optional. */
  regions?: Readonly<Record<string, string>>;
}

const listOf = (pairs: string): Readonly<Record<string, string>> =>
  Object.fromEntries(pairs.split('|').map((p) => p.split('=') as [string, string]));

/** ISO 3166-2:US: the states, the District of Columbia and the inhabited territories. */
export const US_STATES = listOf(
  'AL=Alabama|AK=Alaska|AZ=Arizona|AR=Arkansas|CA=California|CO=Colorado|CT=Connecticut|DE=Delaware|' +
    'DC=District of Columbia|FL=Florida|GA=Georgia|HI=Hawaii|ID=Idaho|IL=Illinois|IN=Indiana|IA=Iowa|KS=Kansas|' +
    'KY=Kentucky|LA=Louisiana|ME=Maine|MD=Maryland|MA=Massachusetts|MI=Michigan|MN=Minnesota|MS=Mississippi|' +
    'MO=Missouri|MT=Montana|NE=Nebraska|NV=Nevada|NH=New Hampshire|NJ=New Jersey|NM=New Mexico|NY=New York|' +
    'NC=North Carolina|ND=North Dakota|OH=Ohio|OK=Oklahoma|OR=Oregon|PA=Pennsylvania|RI=Rhode Island|' +
    'SC=South Carolina|SD=South Dakota|TN=Tennessee|TX=Texas|UT=Utah|VT=Vermont|VA=Virginia|WA=Washington|' +
    'WV=West Virginia|WI=Wisconsin|WY=Wyoming|AS=American Samoa|GU=Guam|MP=Northern Mariana Islands|' +
    'PR=Puerto Rico|VI=U.S. Virgin Islands',
);
/** ISO 3166-2:CA: provinces and territories. */
export const CA_PROVINCES = listOf(
  'AB=Alberta|BC=British Columbia|MB=Manitoba|NB=New Brunswick|NL=Newfoundland and Labrador|' +
    'NS=Nova Scotia|NT=Northwest Territories|NU=Nunavut|ON=Ontario|PE=Prince Edward Island|QC=Quebec|' +
    'SK=Saskatchewan|YT=Yukon',
);
/** ISO 3166-2:AU: states and territories. */
export const AU_STATES = listOf(
  'ACT=Australian Capital Territory|NSW=New South Wales|NT=Northern Territory|QLD=Queensland|' +
    'SA=South Australia|TAS=Tasmania|VIC=Victoria|WA=Western Australia',
);
/** ISO 3166-2:BR: the states and the Federal District. */
export const BR_STATES = listOf(
  'AC=Acre|AL=Alagoas|AP=Amapá|AM=Amazonas|BA=Bahia|CE=Ceará|DF=Distrito Federal|ES=Espírito Santo|' +
    'GO=Goiás|MA=Maranhão|MT=Mato Grosso|MS=Mato Grosso do Sul|MG=Minas Gerais|PA=Pará|PB=Paraíba|PR=Paraná|' +
    'PE=Pernambuco|PI=Piauí|RJ=Rio de Janeiro|RN=Rio Grande do Norte|RS=Rio Grande do Sul|RO=Rondônia|' +
    'RR=Roraima|SC=Santa Catarina|SP=São Paulo|SE=Sergipe|TO=Tocantins',
);
/** ISO 3166-2:MX: the states and Mexico City. */
export const MX_STATES = listOf(
  'AGU=Aguascalientes|BCN=Baja California|BCS=Baja California Sur|CAM=Campeche|CHP=Chiapas|' +
    'CHH=Chihuahua|CMX=Ciudad de México|COA=Coahuila|COL=Colima|DUR=Durango|GUA=Guanajuato|GRO=Guerrero|' +
    'HID=Hidalgo|JAL=Jalisco|MEX=Estado de México|MIC=Michoacán|MOR=Morelos|NAY=Nayarit|NLE=Nuevo León|' +
    'OAX=Oaxaca|PUE=Puebla|QUE=Querétaro|ROO=Quintana Roo|SLP=San Luis Potosí|SIN=Sinaloa|SON=Sonora|' +
    'TAB=Tabasco|TAM=Tamaulipas|TLA=Tlaxcala|VER=Veracruz|YUC=Yucatán|ZAC=Zacatecas',
);
/** ISO 3166-2:JP: the 47 prefectures. */
export const JP_PREFECTURES = listOf(
  '01=Hokkaido|02=Aomori|03=Iwate|04=Miyagi|05=Akita|06=Yamagata|07=Fukushima|08=Ibaraki|09=Tochigi|' +
    '10=Gunma|11=Saitama|12=Chiba|13=Tokyo|14=Kanagawa|15=Niigata|16=Toyama|17=Ishikawa|18=Fukui|19=Yamanashi|' +
    '20=Nagano|21=Gifu|22=Shizuoka|23=Aichi|24=Mie|25=Shiga|26=Kyoto|27=Osaka|28=Hyogo|29=Nara|30=Wakayama|' +
    '31=Tottori|32=Shimane|33=Okayama|34=Hiroshima|35=Yamaguchi|36=Tokushima|37=Kagawa|38=Ehime|39=Kochi|' +
    '40=Fukuoka|41=Saga|42=Nagasaki|43=Kumamoto|44=Oita|45=Miyazaki|46=Kagoshima|47=Okinawa',
);

const P = (pattern: string) => new RegExp(`^(?:${pattern})$`, 'i');

/** The countries with a known shape; any other: {@link DEFAULT_ADDRESS_FORMAT}. */
export const ADDRESS_FORMATS: Readonly<Record<string, AddressFormat>> = {
  // India: as in ED-85 (the state is the GST state, required; the PIN code optional and not checked)
  IN: { postalLabel: 'pin_code', regionLabel: 'state', regions: GST_STATES },
  US: {
    postalLabel: 'zip_code',
    postalPattern: P('\\d{5}(?:-\\d{4})?'),
    postalExample: '95014',
    regionLabel: 'state',
    regions: US_STATES,
  },
  CA: {
    postalLabel: 'postal_code',
    postalPattern: P('[ABCEGHJ-NPRSTVXY]\\d[ABCEGHJ-NPRSTV-Z] ?\\d[ABCEGHJ-NPRSTV-Z]\\d'),
    postalExample: 'H3Z 2Y7',
    regionLabel: 'province',
    regions: CA_PROVINCES,
  },
  AU: {
    postalLabel: 'postcode',
    postalPattern: P('\\d{4}'),
    postalExample: '2060',
    regionLabel: 'state',
    regions: AU_STATES,
  },
  BR: {
    postalLabel: 'cep',
    postalPattern: P('\\d{5}-?\\d{3}'),
    postalExample: '40301-110',
    regionLabel: 'state',
    regions: BR_STATES,
  },
  MX: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{5}'),
    postalExample: '02860',
    regionLabel: 'state',
    regions: MX_STATES,
  },
  JP: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{3}-?\\d{4}'),
    postalExample: '154-0023',
    regionLabel: 'prefecture',
    regions: JP_PREFECTURES,
  },
  GB: {
    postalLabel: 'postcode',
    postalPattern: P('GIR ?0AA|[A-Z]{1,2}\\d[A-Z\\d]? ?\\d[A-Z]{2}'),
    postalExample: 'EC1Y 8SY',
    regionLabel: 'region',
  },
  IE: {
    postalLabel: 'eircode',
    postalExample: 'A65 F4E2',
    regionLabel: 'region',
  },
  DE: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{5}'),
    postalExample: '26133',
    regionLabel: 'region',
  },
  FR: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{2} ?\\d{3}'),
    postalExample: '33380',
    regionLabel: 'region',
  },
  ES: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{5}'),
    postalExample: '28039',
    regionLabel: 'region',
  },
  IT: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{5}'),
    postalExample: '00144',
    regionLabel: 'region',
  },
  NL: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4} ?[A-Z]{2}'),
    postalExample: '1234 AB',
    regionLabel: 'region',
  },
  BE: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4}'),
    postalExample: '4000',
    regionLabel: 'region',
  },
  AT: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4}'),
    postalExample: '1010',
    regionLabel: 'region',
  },
  CH: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4}'),
    postalExample: '2544',
    regionLabel: 'region',
  },
  DK: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4}'),
    postalExample: '8660',
    regionLabel: 'region',
  },
  NO: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4}'),
    postalExample: '0025',
    regionLabel: 'region',
  },
  SE: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{3} ?\\d{2}'),
    postalExample: '113 51',
    regionLabel: 'region',
  },
  FI: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{5}'),
    postalExample: '00550',
    regionLabel: 'region',
  },
  PL: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{2}-\\d{3}'),
    postalExample: '00-950',
    regionLabel: 'region',
  },
  PT: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4}-\\d{3}'),
    postalExample: '2725-079',
    regionLabel: 'region',
  },
  NZ: {
    postalLabel: 'postcode',
    postalPattern: P('\\d{4}'),
    postalExample: '6001',
    regionLabel: 'region',
  },
  SG: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{6}'),
    postalExample: '238880',
    regionLabel: 'region',
  },
  ZA: {
    postalLabel: 'postal_code',
    postalPattern: P('\\d{4}'),
    postalExample: '0083',
    regionLabel: 'region',
  },
};

export const DEFAULT_ADDRESS_FORMAT: AddressFormat = {
  postalLabel: 'postal_code',
  regionLabel: 'region',
};

export function addressFormat(country: string): AddressFormat {
  return ADDRESS_FORMATS[country] ?? DEFAULT_ADDRESS_FORMAT;
}

/** Whether the postal code is required in `country` (a format is known; never in India: ED-85 kept it optional). */
export function postalCodeRequired(country: string): boolean {
  return !!addressFormat(country).postalPattern;
}

/** Whether `country` uses a subdivision chosen from a list (and so requires one). */
export function regionRequired(country: string): boolean {
  return !!addressFormat(country).regions;
}

// ---------------------------------------------------------------------------------------------------- tax IDs

/**
 * The kinds of tax ID a customer can give (optional everywhere). The format is checked only where it is published
 * and stable; `other` takes any text (1-50 characters). Each kind belongs to the countries listed; `other` to all.
 *  - `in_gstin` India's GSTIN (CBIC, GST rule 10): 15 characters, check character (mod-36), its state code first.
 *  - `eu_vat` an EU VAT number, with its country prefix (Greece: EL): the formats of the European Commission's VIES
 *    ("VIES VAT number validation, FAQ: format of a VAT number").
 *  - `gb_vat` a UK VAT registration number: GB and 9 digits (12 for a branch; GD/HA for government departments and
 *    health authorities), HMRC VAT Notice 700/1 section 1.
 *  - `au_abn` an Australian Business Number: 11 digits with the ABN check (ATO, "Format of the ABN": subtract 1 from
 *    the first digit, weights 10 1 3 5 7 9 11 13 15 17 19, the sum divisible by 89).
 *  - `ca_gst_hst` a Canadian GST/HST number: the 9-digit business number, RT and a 4-digit account (CRA, "Business
 *    number program accounts").
 *  - `ch_vat` a Swiss (and Liechtenstein) VAT number: CHE and 9 digits, optionally MWST, TVA, IVA or TPV (Federal Tax
 *    Administration, UID).
 *  - `no_vat` a Norwegian VAT number: the 9-digit organisation number with MVA (Brønnøysund Register Centre).
 *  - `sg_gst` a Singapore GST registration number: 9 or 10 letters and digits (the company's UEN or an M-number;
 *    IRAS); only the length and characters are checked.
 *  - `ae_trn` a UAE Tax Registration Number: 15 digits (Federal Tax Authority).
 *  - `sa_vat` a Saudi VAT number: 15 digits, first and last 3 (ZATCA).
 *  - `us_ein` a US Employer Identification Number: 9 digits, written 12-3456789 (IRS).
 */
export const TAX_ID_TYPES = [
  'in_gstin',
  'eu_vat',
  'gb_vat',
  'au_abn',
  'ca_gst_hst',
  'ch_vat',
  'no_vat',
  'sg_gst',
  'ae_trn',
  'sa_vat',
  'us_ein',
  'other',
] as const;
export type TaxIdType = (typeof TAX_ID_TYPES)[number];

/** The 27 member states of the European Union (their VAT numbers are `eu_vat`). */
export const EU_COUNTRIES: readonly string[] =
  'AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IT LT LU LV MT NL PL PT RO SE SI SK'.split(' ');

/** The countries each kind belongs to (`other`: every country). */
export const TAX_ID_COUNTRIES: Readonly<Record<Exclude<TaxIdType, 'other'>, readonly string[]>> = {
  in_gstin: ['IN'],
  eu_vat: EU_COUNTRIES,
  gb_vat: ['GB', 'IM'],
  au_abn: ['AU'],
  ca_gst_hst: ['CA'],
  ch_vat: ['CH', 'LI'],
  no_vat: ['NO'],
  sg_gst: ['SG'],
  ae_trn: ['AE'],
  sa_vat: ['SA'],
  us_ein: ['US'],
};

/** The kinds a customer in `country` can choose from: its own (if any), then `other`. */
export function taxIdTypesFor(country: string): TaxIdType[] {
  const own = (Object.keys(TAX_ID_COUNTRIES) as Array<Exclude<TaxIdType, 'other'>>).filter((k) =>
    TAX_ID_COUNTRIES[k].includes(country),
  );
  return [...own, 'other'];
}

/** VIES formats per prefix (after the prefix, no spaces or punctuation). */
const EU_VAT_FORMATS: Readonly<Record<string, RegExp>> = {
  AT: /^U\d{8}$/,
  BE: /^[01]\d{9}$/,
  BG: /^\d{9,10}$/,
  CY: /^\d{8}[A-Z]$/,
  CZ: /^\d{8,10}$/,
  DE: /^\d{9}$/,
  DK: /^\d{8}$/,
  EE: /^\d{9}$/,
  EL: /^\d{9}$/,
  ES: /^[A-Z0-9]\d{7}[A-Z0-9]$/,
  FI: /^\d{8}$/,
  FR: /^[A-HJ-NP-Z0-9]{2}\d{9}$/,
  HR: /^\d{11}$/,
  HU: /^\d{8}$/,
  IE: /^(\d{7}[A-W][A-I]?|\d[A-Z+*]\d{5}[A-W])$/,
  IT: /^\d{11}$/,
  LT: /^(\d{9}|\d{12})$/,
  LU: /^\d{8}$/,
  LV: /^\d{11}$/,
  MT: /^\d{8}$/,
  NL: /^\d{9}B\d{2}$/,
  PL: /^\d{10}$/,
  PT: /^\d{9}$/,
  RO: /^[1-9]\d{1,9}$/,
  SE: /^\d{12}$/,
  SI: /^\d{8}$/,
  SK: /^\d{10}$/,
};

/** The VAT prefix of an EU country (Greece writes EL). */
export const euVatPrefix = (country: string) => (country === 'GR' ? 'EL' : country);

function abnValid(digits: string): boolean {
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  let sum = 0;
  for (let i = 0; i < 11; i++) {
    const d = Number(digits[i]) - (i === 0 ? 1 : 0);
    sum += d * weights[i]!;
  }
  return sum % 89 === 0;
}

export type TaxIdProblem = 'country' | 'format';

/**
 * Checks and normalises a tax ID of `type` for a customer in `country`: `{ value }` the form stored (capitals,
 * no spaces; prefixes added where the format has one: `DE123456789`, `GB123456789`, `NO123456789MVA`,
 * `CHE123456789MWST`, `12-3456789`), or `{ problem }`: `country` (the kind is not for that country), `format`.
 * A GSTIN's state is checked against the chosen state by the caller (it needs the state).
 */
export function normaliseTaxId(
  type: TaxIdType,
  raw: string,
  country: string,
): { value: string } | { problem: TaxIdProblem } {
  const text = raw.trim();
  if (type === 'other') {
    return text.length >= 1 && text.length <= 50 ? { value: text } : { problem: 'format' };
  }
  if (!TAX_ID_COUNTRIES[type].includes(country)) return { problem: 'country' };
  const compact = text.toUpperCase().replace(/[\s.\-/]/g, '');
  const ok = (value: string) => ({ value });
  const bad = { problem: 'format' as const };
  switch (type) {
    case 'in_gstin':
      return gstinValid(compact) ? ok(compact) : bad;
    case 'eu_vat': {
      const prefix = euVatPrefix(country);
      const body = compact.startsWith(prefix) ? compact.slice(prefix.length) : compact;
      const format = EU_VAT_FORMATS[prefix];
      return format?.test(body) ? ok(`${prefix}${body}`) : bad;
    }
    case 'gb_vat': {
      const body = compact.startsWith('GB') ? compact.slice(2) : compact;
      return /^(\d{9}|\d{12}|GD[0-4]\d{2}|HA[5-9]\d{2})$/.test(body) ? ok(`GB${body}`) : bad;
    }
    case 'au_abn':
      return abnValid(compact) ? ok(compact) : bad;
    case 'ca_gst_hst':
      return /^\d{9}RT\d{4}$/.test(compact) ? ok(compact) : bad;
    case 'ch_vat': {
      const m = /^CHE(\d{9})(MWST|TVA|IVA|TPV)?$/.exec(compact);
      return m ? ok(`CHE${m[1]}${m[2] ?? ''}`) : bad;
    }
    case 'no_vat': {
      const m = /^(?:NO)?(\d{9})(?:MVA)?$/.exec(compact);
      return m ? ok(`NO${m[1]}MVA`) : bad;
    }
    case 'sg_gst':
      return /^[A-Z0-9]{9,10}$/.test(compact) ? ok(compact) : bad;
    case 'ae_trn':
      return /^\d{15}$/.test(compact) ? ok(compact) : bad;
    case 'sa_vat':
      return /^3\d{13}3$/.test(compact) ? ok(compact) : bad;
    case 'us_ein':
      return /^\d{9}$/.test(compact) ? ok(`${compact.slice(0, 2)}-${compact.slice(2)}`) : bad;
  }
}
