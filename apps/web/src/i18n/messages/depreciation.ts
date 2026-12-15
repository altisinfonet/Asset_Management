/**
 * English messages of depreciation (M5-RPT-04, ED-72): the book value card of an asset, the
 * depreciation fields of the asset form and the residual value of a model.
 */
export const depreciationMessages = {
  depreciation: {
    card: {
      heading: 'Book value',
      loading: 'Loading the book value',
      loadFailed: 'The book value could not be loaded.',
      valueToday: 'Book value today',
      fullyDepreciated: 'Fully depreciated',
      cost: 'Purchase cost',
      residual: 'Residual value',
      depreciated: 'Depreciated so far',
      period: 'Depreciation period',
      periodValue_one: '{count} month',
      periodValue_other: '{count} months',
      sourceAsset: '(set on this asset)',
      sourceModel: '(from the model)',
      elapsed: 'Months elapsed',
      elapsedValue: '{elapsed} of {months}',
      fullyOn: 'Fully depreciated on',
      // ED-86: the organisation's financial year (Settings > Organisation)
      thisYear: 'Depreciated this financial year',
      thisYearSince: 'since {date}',
      noPeriod: 'No depreciation period set.',
      noPeriodHint:
        'Set a period on this asset, or a default on its model in Settings, to see its book value.',
      needsPurchase: 'Add a purchase cost and a purchase date to see the book value.',
      straightLine: 'Straight line from the purchase cost to the residual value.',
    },
    form: {
      legend: 'Depreciation',
      months: 'Depreciation period (months)',
      monthsHintModel_one: "Leave it empty to use the model's default of {count} month.",
      monthsHintModel_other: "Leave it empty to use the model's default of {count} months.",
      monthsHintNone: 'Leave it empty if the asset does not depreciate.',
      monthsError: 'Enter a whole number of months from 0 to 1200.',
      residual: 'Residual value ({currency})',
      residualHint: 'What the asset is worth at the end of the period. Empty means 0.',
      residualHintModel: "Leave it empty to use the model's {percent}% of the purchase cost.",
      residualError: 'Enter an amount such as 25.00.',
      residualNoCost: 'Enter a purchase cost first.',
      residualAboveCost: 'Must not be more than the purchase cost.',
    },
    model: {
      residual: 'Residual value (%)',
      residualHint: 'Of the purchase cost, from 0 to 100. Leave it empty for none.',
      residualError: 'Enter a number from 0 to 100 with at most two decimals.',
      column: 'Residual',
      percent: '{percent}%',
    },
  },
} as const;
