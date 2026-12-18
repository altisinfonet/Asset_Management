/**
 * English messages of the operator console's Payment providers page (ED-85): the provider accounts that receive
 * our customers' payments (keys shown by their last 4 characters only, the connection test, enable and disable)
 * and the routing rules that choose the provider of a new checkout.
 */
export const paymentProvidersMessages = {
  operatorPayments: {
    nav: 'Payment providers',
    title: 'Payment providers',
    description:
      'The accounts that receive payments for plans. Plans, prices, renewals and invoices are ours; a provider only takes the money.',
    add: 'Add provider',
    tableLabel: 'Payment providers',
    loadFailed: 'We could not load the payment providers.',
    emptyTitle: 'No payment provider yet',
    emptyDescription:
      'Add a Razorpay or PayU account to take card and UPI payments. Until one is enabled, customers cannot pay online.',
    kinds: {
      razorpay: 'Razorpay',
      stripe: 'Stripe',
      cashfree: 'Cashfree',
      payu: 'PayU',
      paddle: 'Paddle',
      fake: 'Test provider (no money)',
    },
    modes: { test: 'Test', live: 'Live' },
    statuses: { enabled: 'Enabled', disabled: 'Disabled' },
    methods: { any: 'Card or UPI', card: 'Card only', upi: 'UPI only' },
    secretNames: {
      key_secret: 'Key secret',
      webhook_secret: 'Webhook secret',
      secret_key: 'Secret key',
      salt: 'Salt',
      api_key: 'API key',
    },
    columns: {
      provider: 'Provider',
      mode: 'Mode',
      status: 'Status',
      keyId: 'Key id',
      secrets: 'Secrets',
      lastTest: 'Last test',
      usage: 'In use',
      actions: 'Actions',
    },
    secretNotSet: 'not set',
    /** ED-89: Paddle's products of our plans (prepared by Test connection) and their tax category. */
    paddleProductsReady: 'Products prepared at Paddle',
    paddleProductsMissing: 'Products not prepared yet: run Test connection',
    /** ED-99: Stripe's products (prepared by Test connection), the account's country, Stripe Tax. */
    stripeProductsReady: 'Products prepared at Stripe',
    stripeProductsMissing: 'Products not prepared yet: run Test connection',
    stripeAccount: 'account in {country}',
    stripeTaxOn: 'Stripe Tax on',
    stripeTaxOff: 'Stripe Tax off',
    taxCategories: {
      saas: 'SaaS',
      standard: 'Standard',
      'digital-goods': 'Digital goods',
      'software-programming-services': 'Software programming services',
    },
    /** 0.8.2: the currencies a new checkout may go through a provider in. */
    currenciesList: 'Currencies: {list}',
    currencies: {
      label: 'Currencies accepted',
      hint: 'New checkouts in other currencies are not offered this provider. Renewals already on it continue.',
      hintRazorpay:
        'Other currencies than INR need International payments activated on your Razorpay account, and are paid by card only (UPI AutoPay takes INR only). New checkouts in other currencies are not offered this provider; renewals already on it continue.',
      inrOnly: '{provider} takes recurring payments in INR only.',
      /** ED-89 */
      hintPaddle:
        'Paddle sells to customers outside India in many currencies, never INR (a customer in India pays our GST invoice). New checkouts in other currencies are not offered this provider.',
      /** ED-99 */
      hintStripe:
        'Stripe takes payments from customers outside India in these currencies, never INR (a customer in India pays INR with GST through Razorpay, Cashfree or PayU). New checkouts in other currencies are not offered this provider.',
      notTaken: '{provider} does not take {currency}.',
      other: 'Another currency',
      otherPlaceholder: 'Other, for example AUD',
      otherInvalid: 'Three letters, for example AUD.',
      add: 'Add',
      required: 'Choose at least one currency.',
    },
    secretName: '{name}:',
    secretMasked: '•••• {last4}',
    lastTest: {
      never: 'Not tested yet',
      passed: 'Passed {date}',
      failed: 'Failed {date}',
    },
    usage: {
      subscriptions_one: '{count} subscription',
      subscriptions_other: '{count} subscriptions',
      mandates_one: '{count} saved payment method',
      mandates_other: '{count} saved payment methods',
      pending_one: '{count} pending payment',
      pending_other: '{count} pending payments',
      none: 'Not used yet',
    },
    actions: {
      menuNamed: 'Actions for {name}',
      test: 'Test connection',
      enable: 'Enable',
      disable: 'Disable',
      changeKeys: 'Change keys...',
      rename: 'Name and settings...',
      copyWebhook: 'Copy webhook URL',
      remove: 'Remove...',
    },
    toasts: {
      testPassed: 'Connection to {name} works.',
      testFailed: 'The connection test of {name} failed: {error}',
      enabled: '{name} is enabled: new checkouts may go through it.',
      disabled:
        '{name} is disabled: no new checkout goes through it. Renewals already on it continue.',
      renamed: 'Renamed to {name}.',
      keysChanged: 'The keys of {name} were changed. Test the connection again before enabling it.',
      removed: '{name} was removed.',
      webhookCopied: 'Webhook URL copied.',
      copyFailed: 'The URL could not be copied. Select it and copy it by hand.',
      added: '{name} was added (disabled).',
    },
    enableNeedsTest:
      'Test the connection first: a provider can only be enabled after a passing test.',
    code: {
      label: 'Authenticator code',
      hint: 'The 6-digit code of your authenticator app. Keys always need it again.',
      invalid: 'Enter the 6 digits of your authenticator app.',
      wrong: 'That code is not right. Try the current code of your authenticator app.',
    },
    addDialog: {
      title: 'Add a payment provider',
      stepKind: 'Step 1 of 3: choose the provider',
      stepKeys: 'Step 2 of 3: the keys of the account',
      stepCode: 'Step 3 of 3: confirm with your authenticator code',
      kindLegend: 'Provider',
      comingSoon: 'Coming soon',
      /** 0.8.6: the accounts of this kind already added; adding it again makes a second account. */
      alreadyAdded:
        'Already added: {accounts}. Adding it again creates a second account next to it.',
      alreadyAddedAccount: '{name} ({mode}, {status})',
      fakeHint: 'Development and tests only: takes no money.',
      razorpayHint: 'Cards and UPI in India, with saved payment methods for renewals.',
      cashfreeHint:
        'Cards and UPI AutoPay in India through Cashfree Subscriptions; we raise every renewal charge ourselves.',
      payuHint:
        "Cards and UPI in India on PayU's payment page, with standing instructions for renewals.",
      /** ED-89: Paddle, the Merchant of Record outside India. */
      paddleHint:
        'The Merchant of Record for customers outside India: Paddle sells the plan, renews it, charges the local VAT or sales tax and issues the invoice.',
      /** ED-99: Stripe for customers outside India; we are the seller. */
      stripeHint:
        'For customers outside India: Stripe Checkout and Stripe Billing renew the plan; we stay the seller and issue every invoice (Stripe Tax can add the local tax).',
      stripePublishableKey: 'Publishable key',
      stripePublishableKeyHint:
        'From the Stripe Dashboard, Developers, API keys: the publishable key (public). pk_test_... is test mode, pk_live_... live mode.',
      stripePublishableKeyInvalid: 'A Stripe publishable key starts with pk_test_ or pk_live_.',
      stripeTest: 'Mode: test (no money moves).',
      stripeLive: 'Mode: live (real payments).',
      stripeSecretKey: 'Secret key',
      stripeSecretKeyHint:
        'From the Stripe Dashboard, Developers, API keys: the secret key (sk_...) of the same mode, or a restricted key (rk_...) with write access to Checkout Sessions, Products, Subscriptions and Refunds and read access to Invoices and Charges. Stored encrypted; only its last 4 characters are ever shown again.',
      stripeSigningSecret: 'Signing secret',
      stripeSigningSecretHint:
        'From the Stripe Dashboard, Developers, Webhooks: the signing secret of the endpoint (whsec_...). It signs the webhooks. Stored encrypted.',
      stripeTax: "Stripe Tax: add the tax of the customer's country",
      stripeTaxHint:
        'Off: our price is all the customer pays. On: Stripe adds the local VAT or sales tax where the Stripe account is registered for it, and our invoice shows it. With Stripe we are the seller: registering and filing taxes abroad stays ours (ask the accountant first).',
      stripeDoneDescription:
        "It is disabled until you enable it. In the Stripe Dashboard, Developers, Webhooks, add this URL as an endpoint (events: checkout.session.*, invoice.*, customer.subscription.*, refund.*, charge.refunded), then run Test connection: it also prepares the Starter and Pro products at Stripe. Turn off Stripe's own invoice and receipt emails (Settings, Customer emails; Billing, Subscriptions and emails): our invoice is the only one. Then Enable.",
      paddleToken: 'Client-side token',
      paddleTokenHint:
        'From Paddle, Developer tools, Authentication: the client-side token (public: it only opens checkouts). test_... is the sandbox, live_... production.',
      paddleTokenInvalid: 'A Paddle client-side token starts with test_ or live_.',
      paddleSandbox: "Environment: Paddle's sandbox (no money moves).",
      paddleLive: 'Environment: Paddle production (real payments).',
      paddleApiKeyHint:
        'From Paddle, Developer tools, Authentication: an API key (pdl_sdbx_apikey_... or pdl_live_apikey_...). Stored encrypted; only its last 4 characters are ever shown again.',
      paddleNotificationSecret: 'Notification secret',
      paddleNotificationSecretHint:
        'From Paddle, Developer tools, Notifications: the secret key of the notification destination (pdl_ntfset_...). It signs the webhooks. Stored encrypted.',
      paddleTaxCategory: 'Tax category of the products',
      paddleTaxCategoryHint:
        'The tax category of our Starter and Pro products at Paddle. SaaS fits; it must be enabled on the Paddle account.',
      paddleDoneDescription:
        "It is disabled until you enable it. In Paddle, Developer tools, Notifications, set this URL as the notification destination's URL (with the transaction, subscription and adjustment events), then run Test connection: it also prepares the Starter and Pro products at Paddle. Then Enable.",
      appId: 'App id',
      appIdHint:
        'From the Cashfree Merchant Dashboard, Developers, API Keys (Payment Gateway). A sandbox app id starts with TEST.',
      appIdInvalid: 'A Cashfree app id is 8 to 64 letters and digits.',
      mode: 'Account',
      modeHint: "Test uses Cashfree's sandbox (no money moves); Live takes real payments.",
      payuModeHint:
        "Test uses PayU's test environment (test.payu.in, test keys); Live takes real money (secure.payu.in).",
      label: 'Name in the console',
      labelHint: 'For example "Razorpay India (live)".',
      keyId: 'Key id',
      keyIdHint:
        'From the Razorpay dashboard, Account and Settings, API keys: rzp_test_... or rzp_live_...',
      keyIdInvalid: 'A Razorpay key id starts with rzp_test_ or rzp_live_.',
      payuKeyId: 'Merchant key',
      payuKeyIdHint:
        'From the PayU dashboard, Developer, API keys: the merchant key (letters and digits). The salt is the secret below.',
      payuKeyIdInvalid: 'A PayU merchant key has 4 to 20 letters and digits.',
      keySecret: 'Key secret',
      webhookSecret: 'Webhook secret',
      secretHint: 'Stored encrypted. Only its last 4 characters are ever shown again.',
      secretShort: 'At least 8 characters.',
      method: 'First payment by',
      methodHint:
        'Restrict the first payment to cards or to UPI. With Card or UPI the customer chooses Pay by card or UPI AutoPay before paying.',
      labelRequired: 'Enter a name.',
      next: 'Next',
      back: 'Back',
      save: 'Add provider',
      doneTitle: '{name} was added',
      doneDescription:
        'It is disabled until you enable it. Set this webhook URL, with the webhook secret you entered, on the Razorpay dashboard (Account and Settings, Webhooks), then run Test connection and Enable.',
      doneDescriptionCashfree:
        'It is disabled until you enable it. Add this webhook URL on the Cashfree Merchant Dashboard (Developers, Webhooks, Subscriptions), then run Test connection and Enable.',
      cashfreeWebhookNote:
        'Choose webhook version 2025-01-01 and the subscription events (authorisation, payment success and failure, status changes, refunds). Cashfree signs them with the secret key you entered; there is no separate webhook secret.',
      payuDoneDescription:
        'It is disabled until you enable it. Set this webhook URL for successful and failed payments on the PayU dashboard (Developer, Webhooks; PayU signs them with the salt), then run Test connection and Enable.',
      webhookUrl: 'Webhook URL',
      copy: 'Copy',
      copied: 'Copied',
      testNow: 'Test connection',
      close: 'Done',
    },
    keysDialog: {
      title: 'Change the keys of {name}',
      description:
        'Fill in only what changes; an empty secret keeps the one saved. New keys clear the last connection test.',
      keySecretKeep: 'Key secret (leave empty to keep •••• {last4})',
      webhookSecretKeep: 'Webhook secret (leave empty to keep •••• {last4})',
      saltKeep: 'Salt (leave empty to keep •••• {last4})',
      nothingChanged: 'Change the key id or enter a new secret.',
      next: 'Next',
      save: 'Change keys',
    },
    renameDialog: {
      title: 'Name and settings of {name}',
      label: 'Name in the console',
      save: 'Save',
    },
    removeDialog: {
      title: 'Remove {name}?',
      description:
        'The provider and its secrets are deleted. Its payments keep their history. This cannot be undone.',
      confirm: 'Remove',
      inUse:
        '{name} is still in use: {subscriptions}, {mandates} and {pending}. Disable it instead: it then takes no new checkout, and the renewals already on it continue.',
      disableInstead: 'Disable instead',
    },
    routing: {
      title: 'Where each provider is offered',
      description:
        'At checkout the customer chooses among every enabled provider whose rule matches their currency and country, in this order. The first is preselected; with only one there is nothing to choose. Renewals stay with the provider the customer chose.',
      noRules:
        'No rule yet: every enabled provider is offered, the oldest first. Add rules to choose them by currency or country and to set their order.',
      listLabel: 'Availability rules in order',
      position: 'Rule {position}',
      provider: 'Provider',
      currency: 'Currency',
      country: 'Country',
      anyCurrency: 'Any currency',
      anyCountry: 'Any country',
      countryHint: 'Two letters, for example IN. Empty: any country.',
      countryInvalid: 'Two letters, for example IN, or leave it empty.',
      disabledProvider: 'disabled: skipped',
      moveUp: 'Move rule {position} up',
      moveDown: 'Move rule {position} down',
      remove: 'Remove rule {position}',
      add: 'Add rule',
      save: 'Save rules',
      saved: 'The availability list was saved.',
      unsaved: 'Unsaved changes',
      reset: 'Undo changes',
      noProviders: 'Add a provider first.',
      updated: 'Last changed {date} by {who}',
      saveFailed: 'We could not save the availability list.',
      /** 0.8.0 (ED-88): what one customer would be offered, as the rules are edited. */
      preview: {
        title: 'Preview: what a customer is offered',
        country: 'Paying country',
        currency: 'Currency',
        offered: 'is offered, in this order:',
        preselected: '{provider} (preselected)',
        none: 'No provider: this customer could not pay online.',
      },
      /** 0.7.2: shown as the rules are edited; Save still works. */
      warnings: {
        redundant:
          'Adds nothing: rule {position} above it already offers this provider for every checkout this rule matches.',
        disabled: 'Skipped: {provider} is disabled, so it is not offered until you enable it.',
        thisProvider: 'this provider',
        unpriced:
          'Never used: there are no prices in {currency}, so no checkout is made in {currency}.',
        uncovered:
          'No enabled provider is offered for {currency}, a currency with prices: every new checkout in it would be refused. Add a rule for {currency} or for any currency.',
        /** 0.8.2: "Currencies accepted" */
        notAccepted:
          'Offers nothing: {provider} does not accept {currency}. Add {currency} to its Currencies accepted (Name and settings).',
        noProvider:
          'No enabled provider accepts {currency}, a currency with prices: customers who pay in {currency} have no way to pay online. Add {currency} to the Currencies accepted of a provider that takes it.',
        partlyCovered:
          'Providers are offered for {currency} only in {countries}: customers paying in {currency} elsewhere could not pay. Add a rule for {currency} with any country.',
      },
    },
  },
};
