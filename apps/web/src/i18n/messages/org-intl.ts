/**
 * English messages of the organisation's country and the settings that follow from it, and of the billing details
 * for any country (0.8.0, ED-86): Settings > Organisation and the set-up guide's first step, Settings > Plan and
 * billing > Billing details, the operator console's country columns and filters.
 */
export const orgIntlMessages = {
  orgIntl: {
    country: {
      label: 'Country',
      placeholder: 'Search, for example India or Germany',
      empty: 'No country matches.',
      hint: 'Where the organisation is based. It suggests the first day of the week, the financial year and the currency below. Who pays is set separately, in Billing details.',
    },
    weekStart: {
      label: 'First day of the week',
      hint: 'Weekly reports start their weeks on this day.',
    },
    financialYear: {
      label: 'Financial year starts in',
      hint: 'The year of "Depreciated this financial year" and of the financial-year periods in Reports. For example April in India and the UK, July in Australia, January in most countries.',
      value: '{month} to {endMonth}',
    },
    suggestion: {
      changed:
        'We set the first day of the week and the financial year to the usual ones in {country}. Change them if yours differ; nothing changes until you save.',
      currency: 'The usual currency in {country} is {currency}.',
      useCurrency: 'Use {currency}',
      guideCurrency: 'The next step suggests {currency}, the usual currency in {country}.',
    },
    readOnly: {
      country: 'Country',
      weekStart: 'First day of the week',
      financialYear: 'Financial year',
    },
    billing: {
      payingCountry: 'Country of the payer',
      payingCountryHint:
        "The country of whoever pays for the plan, for example a head office abroad. It can differ from the organisation's country.",
      exportNote:
        'GST is added when you pay with a card or UPI from India. If you pay with a card issued outside India, the invoice is an export of services without GST. Your own sales tax or VAT is not added.',
      postal: {
        pin_code: 'PIN code',
        zip_code: 'ZIP code',
        postcode: 'Postcode',
        eircode: 'Eircode',
        cep: 'CEP',
        postal_code: 'Postal code',
      },
      postalExample: 'For example {example}',
      postalRequired: 'Enter the {label}.',
      postalInvalid: 'This is not a {label} of {country}. For example {example}.',
      region: {
        state: 'State',
        province: 'Province or territory',
        prefecture: 'Prefecture',
        region: 'State, province or region',
      },
      regionPlaceholder: 'Choose',
      regionRequired: 'Choose the {label}.',
      regionHint: 'Leave empty if addresses in this country have none.',
      taxIdType: 'Tax ID type',
      taxIdTypeNone: 'No tax ID',
      taxId: 'Tax ID',
      taxIdHint: 'Optional. Schools and people without one leave it empty.',
      taxIdRequired: 'Enter the tax ID, or choose "No tax ID".',
      taxIdInvalid: 'This is not a valid {type}.',
      types: {
        in_gstin: 'GSTIN (India)',
        eu_vat: 'EU VAT number',
        gb_vat: 'UK VAT number',
        au_abn: 'ABN (Australia)',
        ca_gst_hst: 'GST/HST number (Canada)',
        ch_vat: 'VAT number (Switzerland, Liechtenstein)',
        no_vat: 'VAT number (Norway)',
        sg_gst: 'GST registration number (Singapore)',
        ae_trn: 'TRN (United Arab Emirates)',
        sa_vat: 'VAT number (Saudi Arabia)',
        us_ein: 'EIN (United States)',
        other: 'Other tax ID',
      },
      typeHints: {
        in_gstin: '15 characters; it starts with the state code.',
        eu_vat: 'With or without the country prefix, for example {prefix}123456789.',
        gb_vat: 'GB and 9 digits, for example GB123456789.',
        au_abn: '11 digits, for example 51 824 753 556.',
        ca_gst_hst: 'The 9-digit business number, RT and 4 digits, for example 123456789RT0001.',
        ch_vat: 'CHE and 9 digits, for example CHE-123.456.789 MWST.',
        no_vat: '9 digits, for example 123456789MVA.',
        sg_gst: '9 or 10 letters and digits, for example M90312345A.',
        ae_trn: '15 digits.',
        sa_vat: '15 digits, starting and ending with 3.',
        us_ein: '9 digits, for example 12-3456789.',
        other: 'As it appears on your registration, up to 50 characters.',
      },
    },
    operator: {
      column: 'Country',
      paidFrom: 'Paid from {country}',
      noBilling: 'Billing details not entered',
      notCounted: 'Not counted yet',
      filters: {
        country: 'Country',
        anyCountry: 'Any country',
        paying: 'Paying country',
        anyPaying: 'Any paying country',
        payingNone: 'Not entered',
      },
    },
  },
} as const;
