import { deleteAccountText } from '../../content/delete-account';

/**
 * The English texts of the public website: the source of its translations (`../locales/<code>.json`, nested exactly
 * like this object; docs/engineering/translations.md). Same conventions as the web app's catalogue: keys addressed
 * with dotted paths (`t('home.hero.title')`), `{name}` placeholders, `key_one` / `key_other` plural forms picked by
 * `count`. A list is an object whose keys keep their order (`p1`, `p2`...), because a catalogue holds only texts.
 *
 * Placeholders every text may use (filled from site.config.ts): `{product}` the product name (never translated),
 * `{email}` the support mailbox, `{company}` the company, `{address}` its address, `{region}` the hosting country,
 * `{siteUrl}` the site's address. The product name is never written out here (no-hardcoded-brand.test.ts).
 */
export const en = {
  common: {
    tagline:
      'Know where every device is: a simple asset register with phone scanning for schools, nonprofits and businesses.',
    skipToContent: 'Skip to content',
    startFree: 'Start free',
    signIn: 'Sign in',
    contactUs: 'Contact us',
    openGuides: 'Open the guides',
  },
  header: {
    navLabel: 'Main',
    menuNavLabel: 'Main (menu)',
    menu: 'Menu',
    features: 'Features',
    pricing: 'Pricing',
    security: 'Security',
    help: 'Help',
    docs: 'Docs',
    contact: 'Contact',
  },
  theme: {
    label: 'Colour theme',
    system: 'System',
    light: 'Light',
    dark: 'Dark',
  },
  language: {
    label: 'Language',
    beta: 'This page is a machine translation that is still being reviewed.',
    readInEnglish: 'Read it in English',
  },
  footer: {
    product: 'Product',
    company: 'Company',
    legal: 'Legal',
    features: 'Features',
    pricing: 'Pricing',
    security: 'Security and privacy',
    help: 'Help and guides',
    contact: 'Contact',
    privacy: 'Privacy policy',
    terms: 'Terms of service',
    deleteAccount: 'Delete your account',
    copyright: '© {year} {company}. All rights reserved.',
    cin: 'CIN {cin}',
  },
  notFound: {
    title: 'Page not found',
    text: 'The page you asked for does not exist or has moved.',
    home: 'Go to the home page',
  },
  home: {
    eyebrow: 'For schools, nonprofits and businesses',
    title: 'Know where every device is.',
    lead: '{product} is a simple asset register for the laptops, tablets and equipment you lend, move and count. Stick a QR label on each one and scan it with your phone to check it out, take it back, log a repair or run a stocktake.',
    freeNote: 'Free for up to {assets} active assets, with unlimited users.',
    card: {
      status: 'Ready to lend',
      name: 'Science tablet 1',
      place: 'Lab 2, North building',
      lastCheckIn: 'Last check-in',
      lastCheckInValue: 'Today, 09:40',
      repairs: 'Repairs',
      repairsValue: 'None open',
      checkOut: 'Check out',
      logRepair: 'Log repair',
      scanned: 'Label scanned',
    },
    featuresTitle: "Everything you need to track your assets, nothing you don't",
    featuresLead: 'One place for your devices, the people who hold them and what happened to them.',
    howTitle: 'How it works',
    steps: {
      import: {
        title: 'Bring your list in',
        text: 'Import your spreadsheet, a Google Admin export or a Snipe-IT database. A dry run shows every problem before anything is saved.',
      },
      label: {
        title: 'Label everything',
        text: 'Print QR labels on the sheets you already have, stick them on and check that a scan finds each device.',
      },
      scan: {
        title: 'Scan to lend, return and count',
        text: 'Scan a label with the phone or a USB scanner to check a device out, take it back, log a repair or run a stocktake.',
      },
    },
    plansTitle: 'Plans that count only active assets',
    plansLead:
      'Unlimited users and the API on every plan. Retired, disposed and archived assets never count.',
    perMonth: 'a month',
    assetsUpTo: 'Up to {assets} active assets',
    assetsOrMore: '{assets}+ active assets',
    comparePlans: 'Compare the plans',
    ctaTitle: 'Start with your first room today',
    ctaText:
      'Create your organisation on the Free plan in a few minutes. Upgrade when you outgrow it.',
    seeAllFeatures: 'See all features',
  },
  faq: {
    title: 'Questions',
    items: {
      who: {
        q: 'Who is {product} for?',
        a: 'Schools, nonprofits and businesses that lend, move and count devices and equipment: IT staff and office administrators, with no technical knowledge needed.',
      },
      retired: {
        q: 'Do retired devices count towards my plan?',
        a: 'No. Plans count active assets only: retired, disposed and archived assets never count, and every plan has unlimited users.',
      },
      phone: {
        q: 'Is there a phone app?',
        a: 'Yes, for iPhone and Android: scan a label to see the asset, check it out or in, take photos, log a repair and run a stocktake. It is coming soon to the App Store and Google Play.',
      },
      import: {
        q: 'Can I bring my existing list?',
        a: 'Yes. Import a CSV or Excel file with a dry run that shows every problem before anything is saved, a Google Admin (ChromeOS) export, or everything from a running Snipe-IT.',
      },
      export: {
        q: 'Can I get my data out?',
        a: 'At any time: an Administrator downloads all of the organisation’s data as one zip file, and every list exports to CSV.',
      },
      api: {
        q: 'Is the API on every plan?',
        a: 'Yes. The REST API and webhooks are on every plan, including Free; only the number of requests a minute grows with the plan.',
      },
      gst: {
        q: 'Do the prices include tax?',
        a: 'No. Prices are shown before tax. GST (18 %) is added when you pay with a card or UPI from India; a payment with a card issued outside India is an export of services without GST. Paying yearly costs about ten months of the monthly price.',
      },
    },
  },
  features: {
    metaTitle: 'Features',
    metaDescription:
      'What {product} does: asset register, check-out by scanning, labels, phone app, stocktake, loaners, repairs, licences, notifications, reports, import, API and webhooks, audit log, roles.',
    eyebrow: 'Features',
    title: 'What {product} does',
    lead: 'Everything on this page is built today. Something missing that you need? Tell us.',
    areasLabel: 'Feature areas',
    readGuides: 'Read the guides',
    areas: {
      register: {
        title: 'Asset register',
        short:
          'Every device and item with its tag, serial, model, location, holder, photos and history.',
        points: {
          p1: 'Assets with tags, serials, models, categories and your own custom fields (text, numbers, dates, lists).',
          p2: 'Locations as a tree (site, building, room), people with or without a login, departments.',
          p3: 'A full history on every asset: who had it, where it was, what changed.',
          p4: 'Accessories and consumables by quantity, model stock with a minimum and a low-stock alert.',
          p5: 'Files and photos on assets, scanned for viruses before anyone can download them.',
          p6: 'Saved views, filters, sorting and CSV export of any list; a search across everything (Ctrl+K).',
        },
      },
      custody: {
        title: 'Check-out and check-in by scanning',
        short:
          'Scan a label to lend, return or move a device, with an optional photo of its condition.',
        points: {
          p1: 'Check out to a person or a location, check in, transfer, mark lost and found, dispose.',
          p2: 'Scan with a USB barcode scanner or the camera on the web, or with the camera in the phone app.',
          p3: 'Photos at check-out and check-in, from the web or the phone.',
          p4: 'Due dates, with overdue items flagged on the dashboard.',
          p5: 'Double check-out is impossible, even when two people try at the same moment.',
        },
      },
      labels: {
        title: 'Labels and QR codes',
        short: 'Print QR (and barcode) labels on common Avery sheets or a label printer.',
        points: {
          p1: 'Templates for US Letter and A4 sheets (Avery 5160, 5163, L7160, L7159 layouts) and single-label printers.',
          p2: 'Start on a partly used sheet; print for a selection, a filter or one asset.',
          p3: 'A scan of the label opens the asset straight away.',
        },
      },
      phone: {
        title: 'Phone app',
        short:
          'An app for iPhone and Android for the work away from the desk. Coming soon to the App Store and Google Play.',
        points: {
          p1: 'Scan a label to see the asset, then check it out, check it in or transfer it, with a photo of its condition.',
          p2: 'Run the loaner desk: scan the borrower’s badge and the devices one after another, or check many in at once.',
          p3: 'Count a room or a place in a stocktake, log and close repairs, and add an asset from an unknown code.',
          p4: 'No signal? The action is kept on the phone and sent when the connection returns.',
          p5: 'Push alerts on your phone, for the kinds you choose.',
        },
      },
      stocktake: {
        title: 'Stocktake',
        short:
          'Count a room or a whole site with the phone and settle what is missing or misplaced.',
        points: {
          p1: 'Count a room, a category or a saved filter, on the phone or the web.',
          p2: 'See what is expected, found, missing and unexpected as you scan.',
          p3: 'Finish by marking missing items lost or moving misplaced ones; export the variance.',
        },
      },
      loaners: {
        title: 'Loaner pools',
        short: 'Run a loaner desk for laptops and tablets: lend and take back by scanning.',
        points: {
          p1: 'Pools of loaner devices with a desk screen for quick lending and returns.',
          p2: 'A dashboard of what is out and overdue, with reminders.',
          p3: 'A device under repair cannot be lent by mistake.',
        },
      },
      repairs: {
        title: 'Repairs',
        short: 'Log a repair, follow it and close it; the device history keeps the record.',
        points: {
          p1: 'Log a repair with what happened, the vendor and the cost; close it when the device comes back.',
          p2: 'The device is set to not deployable while it is away and restored when the repair is complete.',
          p3: 'Repairs appear on the asset history and in the reports.',
        },
      },
      licences: {
        title: 'Software licences',
        short: 'Record licences and seats, with expiry alerts and the key kept encrypted.',
        points: {
          p1: 'Licences with seats for people and devices that never exceed the licence.',
          p2: 'The licence key is stored encrypted, shown only to Administrators and Asset managers, and every view is audited.',
          p3: 'Expiry and warranty alerts; import licences and seats from a spreadsheet.',
        },
      },
      notifications: {
        title: 'Notifications and alerts',
        short:
          'Hear about what needs attention, in the app, by e-mail, on the phone or in your team’s channel.',
        points: {
          p1: 'A bell in the app with an unread count and your list of notifications.',
          p2: 'E-mails at once or in one daily summary; each person chooses, kind by kind.',
          p3: 'Push alerts on the phone, which never show the asset or the person on the lock screen.',
          p4: 'Loan reminders before the due date and when a loan is overdue; alerts for low stock, licences and warranties.',
          p5: 'Slack and Microsoft Teams channels (Starter and up): urgent alerts at once, the others in one morning summary, with no person’s name.',
        },
      },
      reports: {
        title: 'Reports and dashboard',
        short: 'Standard reports, a dashboard and book value, exported to CSV or Excel.',
        points: {
          p1: 'Eleven standard reports with filters, chosen columns and sorting; export to CSV or XLSX.',
          p2: 'A dashboard with counts, status and utilisation charts and what needs attention.',
          p3: 'Depreciation and book value.',
        },
      },
      import: {
        title: 'Import from spreadsheets and Snipe-IT',
        short: 'Bring your list in from CSV or Excel, Google Admin or a running Snipe-IT.',
        points: {
          p1: 'CSV and Excel import with templates, column matching, a dry run and an error report.',
          p2: 'Google Admin (ChromeOS) exports with the columns matched for you.',
          p3: 'The Snipe-IT importer moves everything from a running Snipe-IT, history and files optional, and can run again without duplicates.',
          p4: 'Export all your data as one zip at any time.',
        },
      },
      api: {
        title: 'API and webhooks',
        short: 'A documented REST API and signed webhooks on every plan.',
        points: {
          p1: 'A REST API with API keys and chosen permissions, on every plan.',
          p2: 'Webhooks with signatures, a delivery log, replay and secret rotation.',
          p3: 'Developer documentation and a Postman collection.',
        },
      },
      audit: {
        title: 'Audit log',
        short: 'Who changed what and when, with the before and after of every change.',
        points: {
          p1: 'Every change recorded with who, when and the before and after.',
          p2: 'Search and export the log; choose how long entries are kept (up to your plan).',
        },
      },
      roles: {
        title: 'Roles and location scoping',
        short: 'Five built-in roles, and people limited to their own site.',
        points: {
          p1: 'Administrator, Asset manager, Technician, Auditor and Viewer.',
          p2: 'Give a role for one site only: that person sees and changes only that site (Starter and up).',
          p3: 'Two-step verification, with an organisation policy to require it.',
          p4: 'Grant our support team time-limited, read-only access when you ask for help, and see what they did.',
        },
      },
    },
  },
  pricing: {
    metaTitle: 'Pricing',
    metaDescription:
      'Free, Starter, Pro and Enterprise plans by active assets, with unlimited users and the API on every plan. Prices before tax, in your currency.',
    eyebrow: 'Pricing',
    title: 'Simple plans by active assets',
    lead: 'Start free and move up when you have more devices. Prices are shown in your currency, before tax.',
    plansHeading: 'Plans',
    gstNote:
      "GST (18 %) is added at checkout. Prices may change; a higher price applies to an existing subscription only after 30 days' notice. Enterprise limits, storage and terms are agreed with you.",
    taxNoteLocal:
      "Prices are before tax; a payment with a card issued outside India has no GST. Prices may change; a higher price applies to an existing subscription only after 30 days' notice. Enterprise limits, storage and terms are agreed with you.",
    includedHeading: 'On every plan',
    points: {
      active: {
        title: 'Only active assets count',
        text: 'Retired, disposed and archived assets never count towards your plan.',
      },
      users: {
        title: 'Unlimited users on every plan',
        text: 'Everyone who lends, returns or counts can have their own sign-in.',
      },
      api: {
        title: 'The API on every plan',
        text: 'The REST API and webhooks are included from Free; only the request rate grows.',
      },
      basics: {
        title: 'No minimum and no add-ons for the basics',
        text: 'Every plan has the whole product: register, labels, phone app, stocktake, loans, repairs, reports and import.',
      },
    },
    table: {
      period: 'Billing period',
      monthly: 'Monthly',
      yearly: 'Yearly',
      yearlyNote: 'Yearly: about two months free.',
      switchNote: 'Switch to yearly for about two months free.',
      perMonth: 'a month',
      perYear: 'a year',
      forever: 'forever',
      choose: 'Choose {plan}',
    },
  },
  /** The live prices (0.8.1): the visitor's currency and the tax added on top. */
  prices: {
    currency: 'Currency',
    plusGst: '+ GST',
    notAvailable: 'Not available in this currency',
    noteGst: 'Prices before GST; GST (18 %) is added at checkout.',
    noteLocal: 'Prices before tax; a payment with a card issued outside India has no GST.',
  },
  plans: {
    free: { name: 'Free', summary: 'For a small school or team getting started.' },
    starter: { name: 'Starter', summary: 'For a school or office with a few hundred devices.' },
    pro: { name: 'Pro', summary: 'For several sites and larger fleets.' },
    enterprise: {
      name: 'Enterprise',
      summary: 'For districts, groups and anyone who needs an agreement.',
    },
    lines: {
      assetsUpTo: 'Up to {assets} active assets',
      assetsByAgreement: '{assets} active assets or more, by agreement',
      users: 'Unlimited users',
      modules:
        'Every module: register, check-out, labels, phone app, stocktake, loans, repairs, reports',
      import: 'CSV and Excel import, Snipe-IT importer',
      api: 'REST API and webhooks',
      licencesUnlimited: 'Unlimited software licences',
      licencesUpTo: 'Up to {licences} software licences',
      scoping: 'Limit a person to a site (location scoping)',
      chatAlerts: 'Slack and Microsoft Teams alerts',
      samlAddon: 'SAML single sign-on as a paid add-on (coming soon)',
      samlIncluded: 'SAML single sign-on included (coming soon)',
      storageByAgreement: 'Files and photos by agreement ({gb} GB to start)',
      storage: '{gb} GB of files and photos',
      auditByAgreement: 'Audit log kept for {months} months, or as agreed',
      audit_one: 'Audit log kept for {count} month',
      audit_other: 'Audit log kept for {count} months',
      apiRateByAgreement: 'API rate by agreement',
      apiRate: 'API: {rate} requests a minute',
      namedContact: 'Named contact and onboarding',
    },
  },
  security: {
    metaTitle: 'Security and privacy',
    metaDescription:
      "How {product} keeps each organisation's data apart and safe: tenant isolation in the database, encrypted secrets, two-step verification, an audit log and your data export.",
    eyebrow: 'Security and privacy',
    title: 'Your devices list is safe with us',
    lead: "What {product} does to keep each organisation's data apart and safe.",
    planned: 'Being prepared',
    topics: {
      isolation: {
        title: 'Each organisation is kept apart',
        points: {
          p1: "Every organisation's data is separated in the database itself (row-level security), not only in the application code.",
          p2: 'Automated tests prove the separation on every change, both directly and through the connection pooler.',
          p3: 'Passwords, sessions and two-step verification secrets live behind their own database role: the role that serves your data cannot read them.',
        },
      },
      signin: {
        title: 'Sign-in',
        points: {
          p1: 'Passwords are stored with Argon2id; known breached passwords and simple patterns are refused.',
          p2: 'Repeated wrong passwords are slowed down and lock the account for a while.',
          p3: 'Two-step verification with an authenticator app and one-time recovery codes; an organisation can require it for administrators or everyone.',
          p4: 'On the web, sessions end after 30 minutes without use and after 12 hours at most; you can end your other sessions at any time.',
        },
      },
      encryption: {
        title: 'Encryption',
        points: {
          p1: 'Secrets such as two-step verification seeds, software licence keys and import connection tokens are encrypted with envelope encryption before they are stored.',
          p2: 'Licence keys are shown only to Administrators and Asset managers, and every view is recorded.',
          p3: 'Every connection to the service uses HTTPS.',
        },
      },
      files: {
        title: 'Files and photos',
        points: {
          p1: 'Every upload is scanned for viruses before anyone can download it; an infected file is blocked.',
          p2: 'Location and camera data (EXIF) is removed from uploaded photos by default (an organisation can keep the originals), and the phone app removes it before upload.',
        },
      },
      audit: {
        title: 'Audit log',
        points: {
          p1: 'Every change is recorded with who made it, when, and the before and after.',
          p2: 'Administrators can search and export the log and choose how long it is kept, up to their plan.',
        },
      },
      support: {
        title: 'Support access only with your consent',
        points: {
          p1: 'Our support team cannot see your data unless an Administrator grants access, for 1 hour, 24 hours or 7 days.',
          p2: 'Access is read-only unless you allow changes; you are emailed when a session starts, can see what was done, and can revoke it at once.',
        },
      },
      yourData: {
        title: 'Your data stays yours',
        points: {
          p1: "An Administrator can download all of the organisation's data as one zip file at any time.",
          p2: 'Each person can delete their own account; their personal data is erased after 7 days, and the records stay without their name.',
          p3: 'A personal-data request under the India DPDP Act can be answered with the export and the erasure of one person.',
          p4: 'When an organisation leaves, all of its data is deleted 30 days later; until then it can still get a copy.',
        },
      },
      hosting: {
        title: 'Hosting and backups',
        points: {
          p1: 'The cloud service runs in {region}.',
          p2: 'The database is backed up continuously, encrypted, to a separate storage service.',
        },
      },
    },
    report: {
      title: 'Report a security issue',
      text: 'If you think you have found a weakness in {product}, email {securityEmail}. Tell us what you found and how to reproduce it.',
      rules:
        'Please do not open, change or delete data that is not yours, do not disrupt the service, and give us reasonable time to fix the problem before you tell others. Under our terms, testing the security of the service needs our written permission. We do not take action against people who report in good faith and follow this page.',
    },
    certificationsTitle: 'Certifications',
    certifications:
      'We do not hold security certifications such as ISO 27001 or SOC 2 yet. If your organisation needs a security questionnaire answered, {contactLink}.',
    certificationsContactLink: 'contact us',
  },
  help: {
    metaTitle: 'Help and guides',
    metaDescription:
      'Step-by-step guides for {product}: import, labels, loaner days, repairs, stocktake, reports, the API and more.',
    eyebrow: 'Help',
    title: 'Guides',
    lead: 'Step-by-step guides for the people who set up and run {product} in a school, a nonprofit or a business. No technical knowledge is assumed.',
    englishOnly: 'The guides are in English for now; their translations follow.',
    guideNumber: 'Guide {number}',
    footer:
      'Signed in? {appHelpLink} links to these guides and lets you write to us. Something unclear? {contactLink}.',
    appHelpLink: 'Help and support in the app',
    contactLink: 'Tell us',
    breadcrumb: 'Breadcrumb',
    moreGuides: 'More guides',
    previous: 'Previous: {title}',
    next: 'Next: {title}',
    movedTitle: 'The guides have moved',
    movedText:
      'The guides are now on the {product} documentation site, with the developer documentation and the API reference.',
    movedLink: 'Open the guides',
  },
  contact: {
    metaTitle: 'Contact',
    metaDescription: 'Write to the {product} team: questions, demos, Enterprise plans and support.',
    eyebrow: 'Contact',
    title: 'Talk to us',
    lead: 'Questions before you start, a demo for your team, an Enterprise plan or help with your account: we read every message.',
    emailTitle: 'Email',
    emailText: 'For questions, demos, Enterprise plans and billing.',
    customerTitle: 'Already a customer?',
    customerText:
      'Sign in and open Help and support in the app to reach us. An Administrator can also grant our team time-limited access (Settings, Support access) so we can look at a problem with you.',
    customerLink: 'Open Help and support in the app',
    guidesTitle: 'Guides',
    guidesText: 'Step-by-step help for importing, labels, loaner days, stocktakes and more.',
  },
  legal: {
    lastUpdated: 'Last updated: {date}',
    updatedDate: '29 December 2026',
    privacyUpdatedDate: '30 December 2026',
    contents: 'Contents',
    bindingNote:
      'This translation is provided for your convenience. If it differs from the English text, the English text applies.',
  },
  privacy: {
    metaTitle: 'Privacy policy',
    metaDescription:
      'How {company} collects, uses, shares and protects personal data in {product}.',
    title: 'Privacy policy',
    lead: 'How {company} collects, uses, shares and protects personal data in {product}.',
    sections: {
      who: {
        heading: 'Who we are',
        paragraphs: {
          p1: '{product} is a service of {company} (CIN {cin}), {address} ("{product}", "we", "us"). This policy explains what personal data we handle when you visit our websites, sign up, use {product} on the web, the phone app or the API, or contact us, and what your rights are.',
          p2: "For our own accounts, sign-up, billing, websites, support and the security of the service, we decide why and how personal data is used: we are the Data Fiduciary under India's Digital Personal Data Protection Act, 2023 (DPDP Act) and the controller under the GDPR and UK GDPR.",
          p3: 'For the records an organisation keeps in {product} (its people, such as employees or students, the devices they hold, photos, history and audit log), the organisation decides why and how that data is used. The organisation is the Data Fiduciary (controller) and we process the data only on its behalf and on its documented instructions, as its Data Processor (processor). If your organisation records you, please send questions and requests about those records to your organisation first; we help it answer.',
        },
      },
      data: {
        heading: 'What personal data we handle',
        items: {
          i1: 'Account data: name, email address, password (stored only as a one-way Argon2id hash, never readable by us), language and regional settings, two-step verification settings, the organisations you belong to and your role. If you choose "Sign in with Google" or "Sign in with Microsoft", the account identifier, name and email address that provider tells us.',
          i2: 'Records your organisation keeps: the people who hold devices (for example name, email, employee or student number, department, job title, phone number and notes), which device they had, when and where, loans, repairs and stocktakes.',
          i3: 'Photos and files your organisation uploads, such as photos taken at check-out or check-in and attachments. The phone app removes location data from photos before they are uploaded.',
          i4: 'Usage and security data: sign-in times, IP addresses and the country derived from them, device and browser type, the audit log of changes, and technical logs and error reports.',
          i5: 'Billing data: the billing contact and address, tax identifiers such as a GSTIN, invoices, the payment status, and the card network, last four digits and issuing country our payment provider reports. Full card, bank and UPI details are entered directly with the payment provider and are never stored by us.',
          i6: 'Support data: your Contact support messages and our replies, and the support access an Administrator grants.',
          i7: "Cookies: our public websites set no cookies and use no advertising or analytics trackers. The {product} app sets only the cookies needed to keep you signed in securely and stores your display preferences in your browser. Payment providers' own scripts load only on the checkout page.",
        },
      },
      why: {
        heading: 'Why we use it, and on what basis',
        items: {
          i1: 'To provide {product} as you and your organisation ask: sign-in, the records, labels, notifications and emails. Basis: your consent given when you sign up or accept an invitation (DPDP Act), and the performance of our contract (GDPR).',
          i2: 'To keep the service and your data secure: detecting abuse, blocking repeated wrong passwords, scanning uploads for malware and investigating incidents. Basis: legitimate uses permitted by law and our legitimate interest in a secure service.',
          i3: 'To bill paid plans and meet our tax, accounting and other legal obligations. Basis: legal obligation and the performance of our contract.',
          i4: 'To answer support requests, using only the access an Administrator grants. Basis: your request and our contract.',
          i5: 'To tell Administrators about important changes to the service, their plan, these policies or our terms. We do not send marketing emails unless you have opted in, and you can opt out at any time.',
          i6: 'We do not sell personal data, use it for advertising, or make decisions about people based solely on automated processing.',
          i7: 'Where we rely on your consent, you can withdraw it at any time by writing to {email} or by deleting your account. Withdrawal does not affect processing done before it, and some features cannot work without the data they need.',
        },
      },
      children: {
        heading: "Children's data",
        paragraphs: {
          p1: '{product} is a tool for organisations and their staff. Sign-in accounts are meant for adults, and we do not knowingly create accounts for children (under 18 in India).',
          p2: "Schools may record students as the people who borrow devices. The school is the Data Fiduciary for that data and is responsible for any verifiable consent of a parent or guardian that the law requires. We process students' data only to provide the service to the school: we never track or monitor the behaviour of children, profile them, or show them advertising.",
        },
      },
      sharing: {
        heading: 'Who we share it with',
        paragraphs: {
          p1: 'We share personal data only with the service providers we need to run {product} (sub-processors), each bound by a written contract to protect it and to use it only for us:',
        },
        items: {
          i1: 'Cloud hosting: our servers and the database, in {region}.',
          i2: 'Cloudflare: file and backup storage (Cloudflare R2), and the domain name service (DNS) for our domains. The DNS service only points your device to our servers; it does not receive the content of your requests to our websites.',
          i3: 'Brevo (France): sending the emails of the service.',
          i4: 'Payment providers, for paid plans only: Razorpay, Cashfree or PayU in India; outside India, Paddle, which sells the plan to you as our reseller and Merchant of Record, or Stripe. They receive what they need to take the payment.',
          i5: 'Only if you choose them: Google or Microsoft for "Sign in with Google" or "Sign in with Microsoft"; Expo, Apple and Google to deliver push notifications to the phone app; and the services your organisation connects itself, such as its webhooks, Slack or Microsoft Teams channels.',
          i6: 'Authorities, courts or regulators when the law requires it, and professional advisers bound by confidentiality.',
          i7: 'A buyer or successor if {company} or {product} is sold or merged, under this policy, after notice to you.',
          i8: 'We tell Administrators before we add a new sub-processor. Write to {email} for the current list.',
        },
      },
      where: {
        heading: 'Where the data is stored and transferred',
        paragraphs: {
          p1: 'Our servers and the database are in {region}. Files, photos and encrypted backups are stored with Cloudflare R2, and some of our providers (such as our email provider and payment providers outside India) process data in other countries, including the European Union and the United States.',
          p2: "We transfer personal data outside India only as the DPDP Act allows, and never to a country the Government of India has restricted. For people in the European Economic Area, the United Kingdom or Switzerland, we use the European Commission's Standard Contractual Clauses or the UK equivalent where the law requires them.",
        },
      },
      retention: {
        heading: 'How long we keep it',
        items: {
          i1: 'Organisation records stay while the organisation uses {product}. Its Administrators can correct, delete or export them at any time.',
          i2: 'The audit log is kept for the period the organisation chooses, up to what its plan allows (1 to 36 months).',
          i3: 'When you delete your account, it is switched off at once and your personal data is erased 7 days later. The organisation\'s records stay, showing "Erased person" instead of your name.',
          i4: 'When an organisation is cancelled, its data is kept for 30 days (so that it can still get a copy) and then deleted, unless the law requires us to keep it longer. Data export files are deleted after 7 days. Encrypted backups are overwritten within 35 days.',
          i5: 'Invoices and billing records are kept for 8 years, as Indian tax and company law requires.',
          i6: 'Technical and security logs are kept only as long as needed to protect the service and as the law requires, and then deleted.',
        },
      },
      security: {
        heading: 'How we protect it',
        paragraphs: {
          p1: "Each organisation's data is separated in the database itself, connections are encrypted, secrets are encrypted at rest, passwords are hashed with Argon2id, uploads are scanned for malware, and two-step verification is available to everyone. Our support team can see an organisation's data only while an Administrator has granted time-limited support access, and every such access is recorded. See our Security page for details.",
          p2: 'If a personal data breach affects you, we will inform the affected organisations and people without undue delay, and the Data Protection Board of India and other authorities as the law requires.',
        },
      },
      rights: {
        heading: 'Your rights',
        items: {
          i1: 'Access: a summary of the personal data we hold about you, how we use it and who we have shared it with.',
          i2: 'Correction and erasure: to correct, complete, update or erase your data. You can delete your own account at any time (see {deleteLink}).',
          i3: 'To withdraw consent where we rely on it.',
          i4: 'To nominate another person to exercise your rights if you die or cannot act yourself.',
          i5: 'If you are in the European Economic Area, the United Kingdom or Switzerland, also: to object to or restrict processing, to data portability, and to complain to your local data protection authority.',
          i6: 'To use your rights, write to {email} from the email address of your account. We may ask you to confirm your identity, and we answer within 30 days. If your organisation keeps your record, please ask your organisation first.',
        },
      },
      grievance: {
        heading: 'Grievance Officer',
        paragraphs: {
          p1: 'Neil Basu, Co-Founder and Grievance Officer, {company}, {address}. Email: {email} (subject "Grievance").',
          p2: 'We acknowledge every grievance and resolve it as quickly as possible, and in any case within the time the law allows (at most 90 days). If you are not satisfied with our answer, you may complain to the Data Protection Board of India, or, in the European Economic Area or the United Kingdom, to your data protection authority.',
        },
      },
      changes: {
        heading: 'Changes to this policy',
        paragraphs: {
          p1: 'We will email Administrators and show a notice in the app at least 30 days before a material change takes effect. The date at the top shows the latest version.',
          p2: 'Country lookups of IP addresses use IP Geolocation by DB-IP (https://db-ip.com).',
        },
      },
    },
  },
  terms: {
    metaTitle: 'Terms of service',
    metaDescription: 'The terms for using {product}, including plans, payment and refunds.',
    title: 'Terms of service',
    lead: 'The terms for using {product}, including plans, payment and refunds.',
    sections: {
      agreement: {
        heading: 'The agreement',
        paragraphs: {
          p1: 'These terms are an agreement between {company} (CIN {cin}), {address} ("we", "us"), and the organisation that signs up for {product} at {siteUrl} or accepts these terms in the app ("you"). The person who accepts them confirms that they are authorised to do so for the organisation.',
          p2: 'Our Privacy policy and, for the data your organisation keeps in {product}, our data processing terms form part of this agreement. {product} is a service for organisations and their staff, not for personal or household use.',
        },
      },
      accounts: {
        heading: 'Accounts',
        items: {
          i1: 'Each user has their own sign-in. Keep passwords and recovery codes safe and tell us at once at {email} if you think an account has been misused.',
          i2: "Administrators decide who has access and with which role, and are responsible for the people they invite and for what is done with their organisation's accounts.",
          i3: 'One Free organisation per person; more organisations need a paid plan.',
        },
      },
      plans: {
        heading: 'Plans, prices and payment',
        items: {
          i1: 'Plans are limited by active assets, software licences, storage and API requests, as shown on our pricing page. Retired, disposed and archived assets do not count. Users are unlimited.',
          i2: 'Paid plans are paid monthly or yearly in advance, in the currency shown at checkout, and renew automatically until cancelled.',
          i3: "In India, we sell to you directly, in Indian rupees plus GST, through Razorpay, Cashfree or PayU. Renewals follow the Reserve Bank of India's rules: your bank or provider notifies you before each debit, and renewals above ₹15,000 need your approval each time.",
          i4: "Outside India, our reseller Paddle.com is the Merchant of Record for most orders: you buy the plan from Paddle, which adds and pays the local taxes and issues the invoice, and Paddle's buyer terms also apply to the purchase. Some orders may be taken directly by us through Stripe.",
          i5: 'Price changes: a lower price applies from your next renewal. A higher price applies to an existing subscription only for renewals that start at least 30 days after we have emailed you about it, so you can cancel first.',
          i6: "If a payment fails, it is retried and your plan keeps working for 7 days. After that the Free plan's limits apply until you pay. We never delete data because of non-payment.",
          i7: 'Over a limit, you can still see, change, check in, retire and export everything, but cannot add more until you upgrade or retire assets. Paid card plans may go up to 20 % over their asset limit for 30 days, with a warning.',
          i8: 'Changing plan: the new plan is paid and starts at once; unused days of the old plan are not refunded or credited, except that a subscription through Paddle is adjusted pro rata.',
          i9: 'Enterprise plans are agreed in writing; that agreement wins over these terms where they differ.',
        },
      },
      refunds: {
        heading: 'Cancellation and refunds',
        items: {
          i1: "An Administrator can cancel a paid plan at any time in Settings > Plan and billing. Cancelling stops the next renewal; the plan keeps working until the end of the period already paid, and then the Free plan's limits apply. Your data stays.",
          i2: '14-day refund on your first payment: if you are not satisfied, an Administrator can ask for a full refund of the first payment of a new paid subscription within 14 days of that payment, by writing to {email} from the address of their account.',
          i3: 'Renewal payments and plan changes are not refunded, except where a refund is listed below or required by law.',
          i4: 'We refund in full, without being asked: the same payment made twice; a payment for a checkout that had already expired; a paid sign-up whose organisation was not created within 7 days; a renewal that was debited although you had cancelled before the debit; and a payment we cannot accept for your location (we then ask you to pay in the right currency).',
          i5: 'Refunds go back to the original payment method; how long they take to reach you depends on your bank or provider (usually 5 to 10 business days). A refund does not by itself change your plan. For orders through Paddle, Paddle processes the refund.',
          i6: 'Nothing in these terms limits any right to a refund that the law of your country gives you.',
        },
      },
      use: {
        heading: 'Acceptable use',
        items: {
          i1: 'Do not use {product} to break the law, to infringe the rights of others, or to store or send malware or unlawful content.',
          i2: "Do not try to reach another organisation's data, test our security without our written permission, get around plan limits or rate limits, or overload the service.",
          i3: 'Do not copy, resell or provide {product} to others without a written agreement with us, or reverse engineer it except where the law allows.',
          i4: 'Report security problems to {email}. We do not take action against people who report in good faith and follow our Security page.',
        },
      },
      data: {
        heading: 'Your data',
        items: {
          i1: 'You own the data you put into {product}. You allow us to host, copy, process and display it only to provide, secure and support the service for you, as our Privacy policy describes.',
          i2: "An Administrator can export all of your organisation's data at any time, on any plan, also after a paid plan ends.",
          i3: 'You are responsible for the data you put in and for having the right to record the people in your organisation, including any notice to them and any consent of parents or guardians the law requires for students.',
          i4: 'For the personal data your organisation keeps in {product}, we act as your Data Processor (processor) and follow your instructions; our data processing terms, including the Standard Contractual Clauses where needed, are available at {email}.',
          i5: 'We do not delete your files because you are over your storage limit. If we ever introduce such a rule, we will first change these terms with notice.',
        },
      },
      service: {
        heading: 'The service',
        items: {
          i1: 'We work to keep {product} available, secure and backed up, and we announce planned maintenance in advance. Unless an Enterprise agreement says otherwise, we do not promise a specific uptime.',
          i2: "We improve {product} and may change features. We will not remove a core feature of a paid plan during a period you have paid for, and we give at least 6 months' notice before an API change that breaks existing use.",
          i3: 'Our support team accesses your organisation only while an Administrator has granted support access in the app, for the time and with the rights the Administrator chose.',
        },
      },
      ending: {
        heading: 'Suspension and ending',
        items: {
          i1: 'You can stop using {product} at any time. To close your organisation completely, an Administrator can export the data and ask us at {email}.',
          i2: 'We may suspend an organisation, after notice where possible, if it seriously or repeatedly breaks these terms, if it puts the security of the service or other customers at risk, if an Enterprise invoice stays unpaid after notice, or if the law requires it. Suspension deletes nothing and we lift it once the reason is resolved.',
          i3: 'When an organisation is cancelled, we email its Administrators, keep its data for 30 days so that they can get a copy, and then delete it, except invoices and the records the law requires us to keep.',
          i4: 'The sections on fees owed, your data, intellectual property, liability and governing law continue after this agreement ends.',
        },
      },
      ip: {
        heading: 'Intellectual property',
        paragraphs: {
          p1: "{company} owns {product}, its software, documentation and brand. While your organisation uses {product} under these terms, you and your users may use it for your organisation's internal purposes. If you send us ideas or feedback, we may use them without any obligation to you.",
        },
      },
      liability: {
        heading: 'Warranties and liability',
        items: {
          i1: 'We provide {product} with reasonable skill and care. Apart from that and what the law does not allow us to exclude, {product} is provided "as is", without other warranties, express or implied, such as fitness for a particular purpose.',
          i2: 'Neither party is liable for indirect or consequential loss, such as loss of profit, revenue, goodwill or anticipated savings.',
          i3: 'Our total liability under this agreement in any 12 months is limited to the fees you paid us for {product} in the 12 months before the event that caused it, or ₹5,000 (or the same value in your currency) if that is higher.',
          i4: 'These limits do not apply to liability that the law does not allow to be limited, such as for fraud.',
          i5: 'You will compensate us for claims by others caused by the data or content you put into {product} or by your use of it in breach of these terms or the law.',
        },
      },
      law: {
        heading: 'Governing law and disputes',
        paragraphs: {
          p1: 'These terms are governed by the laws of India. Before going to court, we both try in good faith to settle a dispute by writing to each other for 30 days. The courts of Kolkata, West Bengal, have exclusive jurisdiction, except that either party may ask any court for urgent relief.',
        },
      },
      general: {
        heading: 'General',
        items: {
          i1: 'Neither party is responsible for delays or failures caused by events beyond its reasonable control, such as natural disasters, wide-scale network failures or acts of government.',
          i2: 'You may not transfer this agreement without our consent; we may transfer it to a successor of our business with notice to you.',
          i3: 'If a part of these terms is found invalid, the rest stays in force. Not enforcing a right at once does not waive it.',
          i4: 'These terms, with the documents they name, are the whole agreement about {product}. Translations are for convenience; if they differ, the English text applies.',
        },
      },
      changes: {
        heading: 'Changes and contact',
        paragraphs: {
          p1: 'We will email Administrators at least 30 days before a material change to these terms takes effect; if you do not agree, you can cancel before then. Using {product} after the change takes effect means you accept it.',
          p2: 'Questions about these terms: {email}, or {company}, {address}.',
        },
      },
    },
  },
  deleteAccount: {
    ...deleteAccountText,
    signIn: 'Sign in to delete your account',
  },
};

export type SiteMessages = typeof en;
