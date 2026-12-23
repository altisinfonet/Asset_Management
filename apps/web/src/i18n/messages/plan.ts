/**
 * English messages of plans and self-service sign-up (M6-BILL-02, M6-BILL-05, M6-TOPS-01; ED-77,
 * ED-78): Settings > Plan and billing, the plan banner, the limit messages, the public sign-up pages
 * and the operator console's Plan action, waiting sign-ups and funnel.
 */
export const planMessages = {
  plan: {
    title: 'Plan and billing',
    description: 'Your plan, what you use of it, and what it includes.',
    loadFailed: 'We could not load your plan.',
    current: 'Current plan',
    planName: '{name} plan',
    paidBy: {
      card: 'Paid by card',
      invoiced: 'Invoiced by us',
      none: 'Nothing to pay',
      free: 'Free',
    },
    summary: {
      label: 'Your plan',
      contract: 'Contract {start} to {end}',
      contractFrom: 'Contract from {start}',
      contractTo: 'Contract until {end}',
      noPrice: 'No price set for this plan yet',
      freePrice: 'Free, nothing to pay',
    },
    managed: 'Your plan is managed by your account manager.',
    managedHint: 'To change it, contact your account manager. There is nothing to pay here.',
    usage: 'Usage',
    usageLabel: '{used} of {limit}',
    usageUnlimited: '{used} (unlimited)',
    unlimited: 'Unlimited',
    meters: {
      assets: 'Active assets',
      assetsHint: 'Retired, disposed and archived assets never count.',
      users: 'Users',
      licenses: 'Software licences',
      storage: 'Files and photos',
      storageHint: 'Attachments, photos and import files. Exports never count.',
      licensesHint: 'The software licences you keep track of.',
      usersHint: 'Everyone who can sign in, in any role.',
    },
    retention: {
      kept_one: 'Audit log: kept for {count} month on your plan',
      kept_other: 'Audit log: kept for {count} months on your plan',
      pending_one:
        'From {date} your plan keeps the audit log for {count} month; older entries are then deleted. Upgrade to keep them, or export the audit log first.',
      pending_other:
        'From {date} your plan keeps the audit log for {count} months; older entries are then deleted. Upgrade to keep them, or export the audit log first.',
      settings: 'Audit log settings',
    },
    includes: 'What your plan includes',
    contract: 'Contract',
    contractStart: 'Starts {date}',
    contractEnd: 'Ends {date}',
    graceEnds: 'Grace until {date}',
    apiRate: 'API: {count} requests a minute',
    apiRateUnlimited: 'API: no rate limit',
    upgrade: 'Change plan',
    upgradeDescription: 'Move to a bigger plan when you need more active assets or features.',
    /** 0.8.2 (founder 2026-12-16): which currency the prices are in, and why. */
    currency: {
      billingCountry:
        'Prices in {currency} because your billing country is {country}. Change it in Billing details.',
      defaultCountry:
        'Prices in {currency}: no billing details yet, so {country} is assumed. Enter yours in Billing details.',
      fallback: 'Prices in {currency}: prices in {wanted} are not available yet.',
      noPaymentOption:
        'There is no way to pay in {currency} online yet. Contact us to change your plan.',
    },
    offer: {
      priceSoon: 'Price coming soon',
      priceFree: 'Free',
      priceOnRequest: 'Price on request',
      includesLabel: 'Included in {name}',
      assets: 'Up to {count} active assets',
      assetsAgreement: '{count} active assets or more, by agreement',
      assetsUnlimited: 'No limit on active assets',
      licenses: 'Up to {count} software licences',
      licensesUnlimited: 'Unlimited software licences',
      users: 'Up to {count} users',
      usersUnlimited: 'Unlimited users',
      siteRoles: 'Limit a person to a site',
      chatAlerts: 'Alerts in Slack and Microsoft Teams',
      samlIncluded: 'SAML single sign-on included (coming soon)',
      samlAddon: 'SAML single sign-on as an add-on (coming soon)',
      api: 'API: {count} requests a minute',
      apiAgreement: 'API rate by agreement',
      customLimits: 'Custom limits',
      invoiced: 'Invoiced, with contract terms',
      upgradeTo: 'Upgrade to {name}',
      moveTo: 'Move to {name}',
      moveByContact: 'To move to {name}, contact us.',
      overAssets: 'You have {used} active assets; {plan} allows {limit}.',
      overUsers: 'You have {used} users; {plan} allows {limit}.',
      overLicenses: 'You have {used} software licences; {plan} allows {limit}.',
      // ED-85: our catalogue's prices, before GST
      pricesNotSet: 'Prices are not set yet',
      /** 0.8.0 (ED-88): the plan has no price in the customer's currency. */
      notInCurrency: 'Not available in your currency ({currency})',
      plusGst: '+ GST',
      gstNote: 'Prices are before GST; {rate} GST is added.',
      /** 0.8.2: INR prices for a payer outside India (GST rule of 2026-12-15, AUDIT B.103). */
      gstRefundAbroad:
        'If you pay with a card issued outside India, the GST is refunded right after the payment.',
      /** 0.8.2: prices in another currency than INR. */
      taxNote: 'Prices are before tax.',
      taxNoteAbroad:
        'A payment in {currency} is made with a card issued outside India, without GST. To pay with an Indian card or UPI, choose India in Billing details and pay in rupees + GST.',
      /** ED-89: Paddle, the Merchant of Record, adds the local tax and invoices. */
      taxNotePaddle:
        'Paddle, our reseller for customers outside India, adds your local VAT or sales tax at checkout and issues the invoice.',
      /** ED-99: Stripe (we are the seller) for customers outside India. */
      taxNoteStripe:
        'A payment in {currency} is made with a card issued outside India, without GST; our invoice for it is in Invoices. Where your country taxes it, the tax is added at checkout and shown on the invoice.',
      perMonth: '{amount} a month',
      perYear: '{amount} a year',
      perMonthEquivalent: 'That is {amount} a month',
      storage: '{size} of files and photos',
      storageAgreement: 'Files and photos by agreement ({size} to start)',
      storageUnlimited: 'No limit on files and photos',
      auditRetention_one: 'Audit log kept for {count} month',
      auditRetention_other: 'Audit log kept for {count} months',
      switchInterval: 'Pay {interval} instead',
    },
    interval: {
      label: 'Billing period',
      monthly: 'Monthly',
      yearly: 'Yearly',
      monthlyLower: 'monthly',
      yearlyLower: 'yearly',
    },
    changeNote:
      'Changing plan starts a new subscription today; the unused days of the current one are not refunded.',
    /** ED-89: a subscription billed by Paddle changes plan at Paddle (prorated). */
    changeNotePaddle:
      'Changing plan changes your Paddle subscription at once; Paddle charges or credits the difference with the next renewal.',
    /** ED-99: a subscription renewed by Stripe changes plan at Stripe. */
    changeNoteStripe:
      'Changing plan within the same billing period changes your subscription at once; the difference is on the next payment. Changing between monthly and yearly starts a new subscription.',
    // 0.7.1: a recurring payment carries one method, chosen before the payment page opens
    method: {
      legend: 'How do you want to pay?',
      card: 'Pay by card',
      cardHint: 'Your card details are saved for the renewals.',
      upi: 'UPI AutoPay',
      upiHint: 'You approve the renewals in your UPI app.',
      phoneNeeded: 'To pay by card, add a mobile number in Billing details on this page.',
      phone: 'Mobile number',
      phoneHint:
        'Your bank sends the notice before each renewal to this number. Include the country code, for example +91.',
      phoneInvalid:
        'Enter a mobile number to pay by card: digits, optionally with + and the country code.',
      phoneHintRequired:
        'Needed for every payment: the payment provider sends its notices, and the notice before each renewal, to this number. Include the country code, for example +91 98765 43210.',
      phoneInvalidRequired:
        'Enter your mobile number: digits, optionally with + and the country code, for example +919876543210.',
      phoneNeededAlways:
        'The payment provider needs your mobile number for every payment: add it in Billing details on this page first.',
    },
    /** 0.8.0 (ED-88): the customer chooses the payment provider where several are offered. */
    provider: {
      legend: 'Pay with',
      suggested: 'Suggested',
      cardOrUpi: 'Card or UPI AutoPay',
      cardOnly: 'Card',
      upiOnly: 'UPI AutoPay',
      ownPage: 'The methods are shown on its payment page',
      needsPhone: 'Needs your mobile number',
    },
    checkout: {
      loadFailed:
        'The payment page could not be loaded. Check your connection, or allow checkout.razorpay.com, sdk.cashfree.com, cdn.paddle.com and buy.paddle.com, and try again.',
      dismissed: 'The payment page was closed. Nothing was paid and your plan has not changed.',
      /** ED-89: Paddle's overlay completed, the API has not seen the transaction completed yet. */
      paddlePending:
        'Paddle took your payment. Your plan changes as soon as Paddle confirms it, usually within a minute.',
      cashfree: {
        title: 'Complete the payment at Cashfree',
        body: "Cashfree's payment page opened in a new tab. Pay {amount} there and approve the saved payment method for the renewals (card or UPI AutoPay), then come back here.",
        reopen: 'Open the payment page again',
        paid: 'I have paid',
        cancel: 'Cancel',
      },
      // ED-85 phase 2: back from PayU's payment page
      returnPending:
        'Your bank has not confirmed the payment yet. Your plan changes as soon as it does; you do not need to pay again.',
      returnFailed:
        'The payment did not go through, so your plan has not changed. You can try again.',
      returnUnconfirmed: 'The payment could not be confirmed.',
    },
    /** 0.8.3 (ED-88 amendment): the customer's location from the evidence of a payment. */
    location: {
      refusedTitle: 'Payment refunded',
      refusedCard:
        'Your card was issued in India, so this plan is billed in India in rupees with GST. We refunded the payment in full. Set India as the billing country in Billing details and pay again.',
      refusedLocated:
        'Your billing details or your connection place you in India, so this plan is billed in India in rupees with GST. We refunded the payment in full. Set India as the billing country in Billing details and pay again.',
      renewalCard:
        'Your saved card was issued in India, so this plan does not renew in {currency}: in India it is billed in rupees with GST. Set India as the billing country in Billing details and choose your plan again, or approve the renewal with a card issued outside India.',
    },
    subscription: {
      title: 'Card subscription',
      summary: '{plan} plan, paid {interval}',
      state: {
        paid: 'Paid',
        payment_failed: 'Payment failed',
        cancelled: 'Cancelled',
        approval_required: 'Approval needed',
      },
      renewsOn: 'Renews on {date}',
      // ED-85: our renewals on the saved payment method
      renewsOnAmount: 'Renews on {date} ({amount} incl. GST)',
      /** 0.8.2: a renewal in another currency than INR (no GST). */
      renewsOnAmountNoTax: 'Renews on {date} ({amount})',
      paidWith: 'Paid with {method}',
      renewalInProgress: 'Renewal in progress (your bank or UPI app notifies you before the debit)',
      approveTitle: 'Approve your renewal',
      approveText:
        'Your renewal of {amount} on {date} needs your approval: payments above {limit}, such as a yearly plan, are never taken automatically. Approve and pay it before that date to keep your plan.',
      approveTextNoDate: 'Your renewal needs your approval: approve and pay it to keep your plan.',
      approve: 'Approve and pay',
      payNow: 'Pay now',
      renewed: 'Thank you: your plan is renewed.',
      renewFailed: 'We could not take the payment.',
      endsOn: 'Ends on {date}',
      cancelRequested:
        'The subscription is cancelled. Your plan stays until the end of the paid period; then the Free limits apply.',
      /** ED-89: a subscription billed by Paddle, the Merchant of Record. */
      paddle:
        'Billed by Paddle, our reseller outside India: Paddle renews the plan and issues the invoices with your local tax.',
      /** ED-99: Stripe renews the plan; the invoices are ours. */
      stripe:
        'Renewed through Stripe with the card you paid with. Our invoice for each payment is in Invoices.',
      updatePayment: 'Update payment method',
      failed:
        'The last payment failed. The plan keeps working until {date}; then the Free limits apply.',
      failedNoDate:
        'The last payment failed. Pay now to keep your plan; otherwise the Free limits apply.',
      cancel: 'Cancel subscription',
      cancelTitle: 'Cancel the card subscription?',
      cancelDescription:
        'Your {plan} plan stays until the end of the paid period ({date}). Nothing more is charged (a renewal payment already under way is stopped, or refunded in full if your bank still debits it); after that date the Free limits apply.',
      cancelDescriptionNoDate:
        'Your {plan} plan stays until the end of the paid period. Nothing more is charged (a renewal payment already under way is stopped, or refunded in full if your bank still debits it); after that the Free limits apply.',
      renewalDebitStopped:
        'The renewal payment that was already requested has been stopped: nothing will be debited.',
      renewalDebitRefund:
        'The renewal payment was already under way and could not be stopped. If your bank debits it, we refund it in full with a credit note; your plan still ends at the end of the paid period.',
      renewalDebitRefunded:
        'The renewal payment taken after you cancelled was refunded in full; the credit note is in your invoices.',
      cancelConfirm: 'Cancel subscription',
      cancelled: 'The subscription is cancelled. Your plan stays until the end of the paid period.',
    },
    invoices: {
      title: 'Invoices',
      description: 'Your invoices and credit notes, newest first. Download each as a PDF.',
      show: 'Show invoices',
      hide: 'Hide invoices',
      loading: 'Loading the invoices',
      loadFailed: 'We could not load the invoices.',
      empty: 'There are no invoices yet.',
      tableLabel: 'Invoices',
      columns: {
        number: 'Invoice',
        date: 'Date',
        taxable: 'Taxable',
        tax: 'GST',
        total: 'Total',
        invoice: 'PDF',
      },
      creditNote: 'Credit note',
      /** ED-89: an invoice of the Merchant of Record. */
      byPaddle: 'Issued by Paddle',
      cgst: 'CGST {amount}',
      sgst: 'SGST {amount}',
      igst: 'IGST {amount}',
      noTax: 'No GST (export)',
      /** ED-89: the tax Paddle charged on its own invoice. */
      paddleTax: 'Local tax {amount}',
      /** ED-99: the tax of the customer's country Stripe Tax added on top of our invoice. */
      foreignTax: '{label}: {amount} (added by Stripe Tax)',
      pdf: 'PDF',
      pdfLabel: 'Download {number} as a PDF',
      downloadFailed: 'The PDF could not be downloaded. Try again.',
    },
    // ED-85: the billing details printed on our GST tax invoices
    billing: {
      title: 'Billing details',
      description:
        'Who pays for the plan, printed on your invoices. A change applies to the next invoice; issued ones keep their details.',
      loadFailed: 'We could not load the billing details.',
      legalName: 'Legal name',
      address1: 'Address',
      address2: 'Address line 2',
      city: 'City',
      country: 'Country',
      state: 'State (place of supply)',
      statePlaceholder: 'Choose the state',
      stateHint:
        'Decides the GST: CGST + SGST in the state we invoice from, IGST in any other state.',
      gstin: 'GSTIN',
      gstinHint: '15 characters; it starts with the state code.',
      email: 'Invoice email',
      emailHint: 'Invoices and billing emails go here (else to the person who paid).',
      phone: 'Mobile number',
      phoneHint:
        "The payer's mobile number with + and the country code. Needed to save a card for the renewals.",
      phoneHintIndia:
        "The payer's mobile number with the country code, for example +919000090000. Needed to save a card for the renewals.",
      save: 'Save billing details',
      saved: 'Billing details saved.',
      required: 'Required.',
      stateRequired: 'Choose the state (the place of supply).',
      gstinInvalid: '15 characters: the 2-digit state code, then letters and digits.',
      gstinState: 'The GSTIN starts with another state code than the state chosen.',
      phoneInvalid: 'Digits only, optionally with + and the country code (8 to 15 digits).',
      emailInvalid: 'Enter an email address.',
      saveFailed: 'We could not save the billing details.',
    },
    yourPlan: 'Your plan',
    contactUs: 'Contact us',
    enterpriseHint: 'Enterprise is arranged with us: a quote and an invoice.',
    placeholder:
      'Placeholder checkout: no payment is taken. The real Razorpay payment page comes when it is connected.',
    checkoutUnavailable: 'Online payment is not available yet. Contact us to change your plan.',
    changed: 'You are now on the {name} plan.',
    changeFailed: 'We could not change your plan.',
    warnings: {
      assets_near_limit: 'You are using {used} of {limit} active assets on the {plan} plan.',
      assets_at_limit: 'Your plan allows {limit} active assets. Retire assets or upgrade.',
      // ED-79: a card plan over its asset limit while the soft limit runs
      assets_over_limit:
        'Your organisation is over the {limit} active assets of the {plan} plan. You can add up to {ceiling} until {date}; then retire assets or upgrade.',
      users_near_limit: 'You are using {used} of {limit} users on the {plan} plan.',
      users_at_limit: 'Your plan allows {limit} users. Remove users or upgrade.',
      licenses_near_limit: 'You are using {used} of {limit} software licences on the {plan} plan.',
      licenses_at_limit: 'Your plan allows {limit} software licences. Archive licences or upgrade.',
      // ED-81: the plan's storage for files, and a smaller plan's shorter audit log (after a notice)
      storage_near_limit: 'You are using {used} of the {limit} of files on the {plan} plan.',
      storage_near_limit_short:
        'Your organisation is close to the {limit} of files its {plan} plan includes.',
      storage_at_limit: 'Your plan includes {limit} of files. Delete files or upgrade.',
      // ED-81 (2026-12-10): over the plan's storage for a while (a smaller plan, a lapse); nothing is deleted
      storage_over_limit:
        "Over your plan's file storage since {date}: {used} of the {limit} the {plan} plan includes. Nothing is deleted, but new files cannot be uploaded. Delete files or upgrade.",
      storage_over_limit_short:
        "Your organisation has been over its plan's file storage since {date}. New files cannot be uploaded. Ask an Administrator to delete files or upgrade.",
      // ED-94 (M6-TOPS-05): 12 months over the plan, the oldest files are removed down to the limit from a day
      storage_cleanup:
        "Over your plan's file storage since {date}: {used} of the {limit} the {plan} plan includes. From {cleanup} the oldest files are removed until the organisation is within the limit; a data export is made first. Delete files or upgrade before then.",
      storage_cleanup_short:
        "Your organisation has been over its plan's file storage since {date}. From {cleanup} its oldest files are removed. Ask an Administrator to delete files or upgrade.",
      audit_retention_reducing_one:
        'From {date} your {plan} plan keeps the audit log for {count} month; older entries are then deleted.',
      audit_retention_reducing_other:
        'From {date} your {plan} plan keeps the audit log for {count} months; older entries are then deleted.',
      // for people who are not administrators: the plan answers without the counts (ED-77)
      assets_near_limit_short:
        'Your organisation is close to the {limit} active assets its {plan} plan allows.',
      users_near_limit_short:
        'Your organisation is close to the {limit} users its {plan} plan allows.',
      licenses_near_limit_short:
        'Your organisation is close to the {limit} software licences its {plan} plan allows.',
      contract_ending: 'Your contract ends on {date}. Contact your account manager to renew it.',
      in_grace:
        'Your contract has ended. Your plan keeps working until {date}, then the Free limits apply.',
      lapsed: 'Your contract has ended. The Free limits apply until it is renewed.',
      // ED-79: a plan paid by card whose payment stopped (a failed renewal, or the subscription ended)
      in_grace_payment_failed:
        'The last payment for your plan failed. Your plan keeps working until {date}, then the Free limits apply.',
      in_grace_card:
        'Your card subscription has ended. Your plan keeps working until {date}, then the Free limits apply.',
      lapsed_card:
        'Your card subscription has ended. The Free limits apply until you choose a plan again.',
    },
    banner: {
      seePlan: 'See your plan',
      dataExport: 'Data export',
      planAndBilling: 'Plan and billing',
    },
    refused: {
      assets: 'Your plan allows {limit} active assets. Retire assets or upgrade.',
      users: 'Your plan allows {limit} users. Remove users or upgrade.',
      licenses: 'Your plan allows {limit} software licences. Archive licences or upgrade.',
      storage: 'Your plan includes {size} of files. Delete files or upgrade.',
      generic: 'Your plan allows no more of this. Upgrade to add more.',
      feature: 'This is not included in your plan.',
      seePlans: 'See the plans',
    },
    locked: {
      pro: 'Available on Pro',
      starter: 'Available on Starter and higher',
    },
  },
  signup: {
    title: 'Sign up',
    description:
      'Create your account. After you confirm your email, you create your organisation or join one that invited you.',
    noAccount: "Don't have an account?",
    link: 'Sign up',
    haveAccount: 'Already have an account?',
    signIn: 'Sign in',
    name: 'Your name',
    email: 'Work email',
    password: 'Password',
    website: 'Website',
    submit: 'Sign up',
    loading: 'Loading the sign-up form',
    closedTitle: 'Sign-up is closed',
    closed: 'Sign-up is closed. Ask us to create your organisation.',
    loadFailed: 'We could not load the sign-up form. Try again in a moment.',
    /** 0.8.5 (lawyer brief F-6): a required checkbox; {terms} and {privacy} are the links. */
    acceptTerms: 'I agree to the {terms} and the {privacy}',
    acceptTermsRequired: 'Agree to the Terms of Service and the Privacy policy to sign up.',
    /** The link's step asks for the password chosen at sign-up before it is used (2026-12-09). */
    linkPassword: {
      title: 'Enter your password',
      description:
        'Your email {email} is confirmed. To keep your account safe, enter the password you chose when you signed up.',
      label: 'Password',
      submit: 'Continue',
      incorrect: 'That is not the password you chose. Try again, or set a new one.',
      tooMany: 'Too many wrong passwords. Set a new one, or try again later.',
      forgot: 'Forgot the password you chose? Set a new one',
      newTitle: 'Set a new password',
      newDescription:
        'Choose a new password for {email}. It replaces the one chosen at sign-up, and you sign in with it from now on.',
      newLabel: 'New password',
      newSubmit: 'Set password',
      back: 'Back',
    },
    /** Signing in with the email and password of a sign-up not finished yet (ED-78, 2026-12-09). */
    signedIn: {
      confirmTitle: 'Confirm your email',
      confirm:
        'Your sign-up is not finished. Open the link we sent to {email} to confirm your email, then create your organisation.',
      notArrived: 'Nothing arrived? Check your spam folder, or send a new link.',
      resend: 'Send again',
      resent: 'We sent a new link. The earlier link no longer works.',
      otherEmail: 'Use a different email',
      finishBy: 'You can finish it until {date}.',
      timedOut: 'Signing in to finish your sign-up timed out. Sign in again.',
    },
    errors: {
      nameRequired: 'Enter your name.',
      emailRequired: 'Enter your email address.',
      emailInvalid: 'Enter a valid email address, like name@example.com.',
      organisationRequired: 'Enter the name of your organisation.',
      tooMany: 'Too many sign-ups from here today. Try again tomorrow, or ask us for help.',
      tooManyOrganisations:
        'Too many organisations were created today by this email or from here. Try again tomorrow.',
    },
    sent: {
      title: 'Check your email',
      description:
        'We sent a link to {email}. Open it to confirm your email and continue. The link works for 48 hours.',
      notArrived: 'Nothing arrived? Check your spam folder, or send it again.',
      resend: 'Send again',
      resent: 'We sent the link again.',
    },
    // ED-85 phase 2: back from PayU's payment page during a paid sign-up or a new organisation
    paymentReturn: {
      title: 'Finishing your payment',
      working: 'Confirming your payment and creating your organisation',
      pending:
        'Your bank has not confirmed the payment yet. Open the link in your sign-up email again in a few minutes to finish; you do not need to pay again.',
      failed: 'The payment did not go through, so nothing was created. You can try again.',
      again: 'Try again',
      lost: 'We could not find the sign-up this payment belongs to. Open the link in your sign-up email again to finish; if the payment went through, you will not be asked to pay twice.',
      createFailed:
        'The payment went through, but the organisation could not be created yet. Try again in a moment, or contact us.',
    },
    verify: {
      title: 'Confirming your email',
      working: 'Checking your link',
      invalidTitle: 'This link is not valid',
      invalid: 'The link is not valid or was already used. Sign in, or sign up again.',
      expiredTitle: 'This link has expired',
      expired: 'Sign-up links work for 48 hours, and for 7 days once opened. Sign up again.',
      again: 'Sign up again',
      failed: 'We could not finish this step. Try again in a moment.',
    },
    step: {
      title: 'Create your organisation',
      confirmed: 'Your email {email} is confirmed.',
      finishBy: 'This link works until {date}.',
      invitedTitle: 'You have been invited',
      invitedHint: 'Join the organisation that invited you instead of creating a new one.',
      invitedAs: 'Invited as {role}',
      join: 'Join',
      joinLabel: 'Join {organisation}',
      orCreate: 'Or create your own organisation',
      organisation: 'Organisation name',
      organisationHint: 'Your school, company or team. You can change it later.',
      plan: 'It starts on the Free plan: up to 250 active assets and unlimited users.',
      submit: 'Create organisation',
      joinGone: 'That invitation is not open any more.',
      // 0.8.6 (AUDIT B.129): signed in, the person's acceptance is of older Terms (or none): asked again
      termsAgain:
        'Before you create or join another organisation, agree to our current Terms of Service and Privacy policy.',
      // 0.8.7 (AUDIT B.131): a sign-up's own step whose sign-up holds no acceptance of the Terms in force
      termsSignup:
        'Before you create your organisation or join one, agree to our current Terms of Service and Privacy policy.',
      acceptTermsRequired:
        'Agree to the Terms of Service and the Privacy policy to create or join an organisation.',
    },
    second: {
      title: 'You already have a Free organisation',
      description:
        'Each person can create one Free organisation. To create {organisation}, choose a paid plan for it.',
      invitations: 'Joining organisations that invited you is never limited.',
      paid: 'Choose a paid plan',
      choose: 'Create on {name}',
      payNote:
        'Choosing a plan opens the payment page. The organisation is created once the payment goes through.',
      notPaid: 'The payment page was closed. Nothing was paid and nothing was created.',
      back: 'Change the name',
    },
    menu: {
      item: 'Create an organisation',
      title: 'Create an organisation',
      description:
        'A new organisation for {email}. Your password stays the same; you switch to it once it is created.',
      loading: 'Loading',
      switching: 'Switching to {name}...',
    },
  },
  /** 0.7.2: Payments... and Refund... of the operator console's organisation row. */
  operatorRefunds: {
    title: 'Payments of {name}',
    description:
      'The paid payments (newest 20) and what was refunded. A refund goes back through the provider that took the payment.',
    refundTitle: 'Refund a payment of {name}',
    refundDescription:
      'The money goes back through the payment provider that took it, and the customer gets a GST credit note by email.',
    loadFailed: 'We could not load the payments.',
    none: 'No paid payments yet.',
    paymentLine: '{amount}: {plan} plan, {interval}',
    kinds: { first: 'First payment', renewal: 'Renewal' },
    refundedSoFar: '{refunded} refunded, {left} left',
    refundItem: 'Refund...',
    refundNamed: 'Refund the payment of {amount}',
    refundedInFull: 'Refunded in full',
    /** 0.8.3: a payment refused for the customer's location (refunded in full, no invoice) and its evidence. */
    refused: 'Refused: location',
    location: 'Location: billing {billing}, IP {ip}, card {card}. Decided: {decided} ({basis}).',
    locationMismatch: 'The evidence disagrees.',
    locationUnknown: 'unknown',
    cardAbroad: 'outside India',
    decided: { india: 'India', abroad: 'outside India' },
    statuses: {
      requested: 'Not confirmed',
      pending: 'Pending',
      processed: 'Refunded',
      failed: 'Failed',
    },
    planHint:
      'A refund does not change the plan: it stays until the end of the paid period. To end it, cancel the subscription or set the plan with Plan...',
    through: 'Paid through {provider}',
    left: 'Can still be refunded: {left}',
    howMuch: 'How much',
    full: 'All that is left ({amount})',
    partial: 'Part of it',
    amount: 'Amount ({currency}, GST included)',
    amountHint: 'At most {left}. The credit note splits the GST in the same proportion.',
    amountInvalid: 'Enter an amount above zero and up to {left}.',
    reason: 'Reason',
    reasonHint: 'Shown in the operator audit log and on the credit note.',
    reasonRequired: 'Write why you refund (at least 3 characters).',
    codeHint: 'The 6-digit code of your authenticator app. A refund always needs it again.',
    notice:
      'This cannot be undone. If the provider does not answer, do not refund again: check its dashboard; the refund here follows its notice.',
    back: 'Back to payments',
    submit: 'Refund',
    submitAmount: 'Refund {amount}',
    refunded: 'Refunded {amount}. Credit note {number} was emailed to the customer.',
    refundedPending:
      'Refund of {amount} sent; the provider confirms it shortly. Credit note {number} was emailed to the customer.',
  },
  operatorPlan: {
    column: 'Plan',
    // under "Invoiced by us" in the operator's table, kept short (founder 2026-12-14: the table fits a laptop screen)
    contractEnds: 'Ends {date}',
    lapsedBadge: 'Lapsed',
    title: 'Plan of {name}',
    description:
      'Set the plan by hand for an invoiced customer, or correct one. Every change is in the operator audit log.',
    loadFailed: 'We could not load the plan settings.',
    plan: 'Plan',
    payment: 'How it is paid',
    payments: {
      card: 'Card (self-service)',
      invoiced: 'Invoiced by us',
      none: 'None (nothing to pay)',
    },
    plans: {
      free: 'Free',
      starter: 'Starter',
      pro: 'Pro',
      enterprise: 'Enterprise',
    },
    assetLimit: 'Active-asset limit',
    assetLimitHint: "Leave blank for the plan's own limit.",
    userLimit: 'User limit',
    userLimitHint: 'Leave blank for unlimited users.',
    saml: 'SAML single sign-on add-on',
    samlHint:
      'Only on Pro (Enterprise includes it). Not built yet: the add-on is recorded for the contract.',
    contractStart: 'Contract start',
    contractEnd: 'Contract end',
    contractHint: 'We remind the operators 30 and 7 days before the end.',
    graceDays: 'Grace days after the end',
    graceHint: 'Leave blank for the default (14 days). Then the Free limits apply.',
    note: 'Note',
    noteHint: 'Invoice or purchase order number.',
    signupEmail: 'Created by sign-up with {email}',
    effective: 'Now in force: {plan}, {limit}',
    effectiveUnlimited: 'no asset limit',
    effectiveLimit: 'up to {count} active assets',
    effectiveLapsed: 'The contract has lapsed: the Free limits apply.',
    // ED-81: storage and audit retention agreed for this organisation
    storageLimit: 'Storage for files (GB)',
    storageLimitHint: "Leave blank for the plan's own ({size}).",
    retentionMonths: 'Longest audit retention (months)',
    retentionMonthsHint_one: "Leave blank for the plan's own ({count} month).",
    retentionMonthsHint_other: "Leave blank for the plan's own ({count} months).",
    usage_one: 'Files: {used} of {limit}. Audit log kept up to {count} month.',
    usage_other: 'Files: {used} of {limit}. Audit log kept up to {count} months.',
    usageUnlimited_one: 'Files: {used} (no limit). Audit log kept up to {count} month.',
    usageUnlimited_other: 'Files: {used} (no limit). Audit log kept up to {count} months.',
    usagePending_one: 'A shorter audit retention ({count} month) applies from {date}.',
    usagePending_other: 'A shorter audit retention ({count} months) applies from {date}.',
    gbInvalid: 'Enter a number of GB (up to {max}), or leave it blank.',
    monthsInvalid: 'Enter 1 to 120 months, or leave it blank.',
    subscription: {
      title: 'Subscription',
      hint: "Read only. To refund a payment, use Payments... in the organisation's Actions menu.",
      provider: 'Payment provider',
      paidThrough: 'Paid through {label} ({provider})',
      id: 'Subscription',
      status: 'Status',
      statuses: {
        incomplete: 'Not paid yet',
        active: 'Active',
        pending_approval: 'Waiting for the customer to approve the renewal',
        past_due: 'Renewal failed, trying again',
        grace: 'In grace',
        cancelled: 'Cancelled',
        lapsed: 'Lapsed (Free limits)',
        replaced: 'Replaced by a new plan',
        abandoned: 'Abandoned',
      },
      plan: 'Plan',
      interval: {
        monthly: 'monthly',
        yearly: 'yearly',
      },
      periodEnd: 'Current period ends',
      nextCharge: 'Next renewal asked',
      paymentMethod: 'Saved payment method',
      noPaymentMethod: 'None saved',
      graceEndsAt: 'Grace ends',
      cancelAtPeriodEnd: 'Cancel at period end',
      paymentFailedAt: 'Payment failed',
      verifiedAt: 'Payment verified',
      yes: 'Yes',
      no: 'No',
      none: '-',
    },
    save: 'Save plan',
    saved: 'Plan of {name} saved.',
    numberInvalid: 'Enter a whole number, or leave it blank.',
    signups: {
      nav: 'Sign-ups',
      title: 'Sign-ups',
      description:
        'The sign-up funnel, and card payments whose organisation was never created. To give someone another organisation, use Create organisation on the Organisations page.',
      unfinished: {
        title: 'Paid but unfinished sign-ups',
        description:
          'Card payments for a sign-up whose organisation was never created. After {days} days they are cancelled and refunded through Razorpay; a refund that needs you is listed first.',
        descriptionManual:
          'Card payments for a sign-up whose organisation was never created. After {days} days they are cancelled; refund them on the Razorpay dashboard, then mark them done.',
        tableLabel: 'Paid but unfinished sign-ups',
        loadFailed: 'We could not load the paid but unfinished sign-ups.',
        empty: 'None. Every paid sign-up created its organisation.',
        columns: {
          subscription: 'Subscription',
          paid: 'Paid',
          state: 'State',
          actions: 'Actions',
        },
        source: {
          signup: 'Sign-up',
          in_app: 'Create an organisation (in the app)',
        },
        state: {
          waiting: 'Waiting until {date}',
          cancelling: 'Being cancelled',
          refund_to_do: 'Refund to do',
          done: 'Cancelled and refunded',
        },
        what: '{plan}, {interval} · {source}',
        resolve: 'Mark refunded',
        resolveNamed: 'Mark refunded: {subscription}',
        resolved: '{subscription} marked as refunded.',
      },
      funnelTitle: 'Sign-up funnel, last {days} days',
      /** 0.8.3: payments whose location evidence disagreed (the founder checks them). */
      locationMismatches:
        'Location mismatches in the last {days} days: {total}, of which refused: {refused}',
      funnelFailed: 'We could not load the funnel.',
      funnel: {
        signup_started: 'Sign-ups started',
        email_verified: 'Emails verified',
        organisation_created: 'Organisations created',
        checkout_completed: 'Paid checkouts',
        first_asset: 'First asset',
        hundred_assets: '100 assets',
        first_label_printed: 'First labels printed',
      },
    },
  },
} as const;
