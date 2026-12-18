/**
 * English messages of the operator console's Prices page (0.8.0, plan decision 37, ED-88): the price list per plan,
 * billing period and currency (before tax), the 30-day notice of an increase, and the currency of each paying
 * country.
 */
export const operatorPricesMessages = {
  operatorPrices: {
    nav: 'Prices',
    title: 'Prices',
    description:
      'The price of each plan and billing period in each currency, before tax. New checkouts use a new price at once. A lower price applies to existing subscriptions at their next renewal; a higher one only after a {days}-day notice email, which is sent when you save.',
    addCurrency: 'Add currency',
    loadFailed: 'We could not load the prices.',
    saveFailed: 'We could not save the prices.',
    saved: 'The prices were saved.',
    listTitle: 'Price list',
    listHint:
      'Amounts are before tax: GST is added for customers in India. A customer pays in the currency of their billing country (below).',
    emptyTitle: 'No prices yet',
    emptyDescription: 'Add a currency to sell the plans online.',
    noPrice: 'Not sold',
    underNotice: 'Existing: {amount} until {date}',
    edit: 'Edit the prices in {currency}',
    columns: {
      currency: 'Currency',
      actions: 'Actions',
    },
    slots: {
      starter_monthly: 'Starter, monthly',
      starter_yearly: 'Starter, yearly',
      pro_monthly: 'Pro, monthly',
      pro_yearly: 'Pro, yearly',
    },
    notices: {
      title: 'Price increase notices sent',
      line: '{slot}: {from} to {to} from {date}. {count} subscriptions told ({mailed} emails sent).',
    },
    warnings: {
      missing:
        '{slot} has no price in {currency}: customers who pay in {currency} cannot buy it ("not available in your currency").',
      exceptionUnpriced:
        '{country} pays in {currency}, which has no prices yet: its customers pay in {fallback} until you add {currency} prices.',
      defaultUnpriced:
        '{currency} has no prices yet: the customers whose country pays in {currency} pay in {fallback} until you add them.',
    },
    /** 0.8.6 (B.127): checks of the amounts themselves, never blocking a save. */
    checks: {
      title: 'Check these prices',
      yearlyHigh:
        '{plan} in {currency}: the yearly price is more than 12 monthly payments ({months}), so paying yearly costs more than paying monthly.',
      yearlyLow:
        '{plan} in {currency}: the yearly price is only {months} monthly payments, a discount of more than a third. Is a digit missing?',
      ladderMonthly: 'Pro is not more expensive than Starter in {currency} (monthly).',
      ladderYearly: 'Pro is not more expensive than Starter in {currency} (yearly).',
      higherThanOne: '{slot}: {currency} is about {factor} times higher than {other}.',
      higherThanMany:
        '{slot}: {currency} is about {factor} times higher than the other currencies ({others}).',
      lowerThanMany:
        '{slot}: {currency} is about {factor} times lower than the other currencies ({others}).',
      ratesNote:
        'Currencies are compared with approximate exchange rates written into the app ({date}), so only differences of more than 2 times are shown. These warnings never stop you saving.',
    },
    dialog: {
      addTitle: 'Add a currency',
      editTitle: 'Prices in {currency}',
      description:
        'Amounts before tax, in the currency. Leave a field empty to stop selling that plan and period in this currency. A higher price reaches existing subscriptions only after a {days}-day notice; a lower one at their next renewal.',
      currency: 'Currency',
      currencyHint: 'The three-letter ISO code, for example USD, EUR or GBP.',
      currencyInvalid: 'Three letters, for example USD.',
      currencyExists: '{currency} is already in the list: edit it there.',
      amountHint: 'For example {example}. Empty: not sold.',
      slotIn: '{slot} ({currency})',
      amountInvalid: "An amount above zero, with at most the currency's decimals.",
      nothing: 'Enter at least one price.',
      codeHint: 'Asked again for every price change.',
      save: 'Save prices',
    },
    countries: {
      title: 'Currency of each paying country',
      description:
        'The billing country decides the currency. While a currency has no price at all, its customers pay in {fallback}. Exceptions below change the currency of one country.',
      defaultFor: '{currency}: {countries}',
      defaultOther: '{currency}: every other country',
      euroCountries: 'the {count} euro countries',
      updated: 'Last changed {date} by {who}',
      none: 'No exceptions: every country pays in its default currency.',
      listLabel: 'Exceptions',
      country: 'Country of exception {position}',
      currency: 'Currency of exception {position}',
      paysIn: 'pays in',
      remove: 'Remove exception {position}',
      add: 'Add exception',
      save: 'Save exceptions',
      saved: 'The exceptions were saved.',
      saveFailed: 'We could not save the exceptions.',
      countryInvalid: 'Choose a country.',
      countryPlaceholder: 'Search for a country',
      duplicate: 'This country is listed twice.',
    },
  },
};
