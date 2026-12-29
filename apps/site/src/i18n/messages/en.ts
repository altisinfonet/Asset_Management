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
        a: 'Yes, for iPhone and Android: scan a label to see the asset, check it out or in, take photos, log a repair and run a stocktake. It is being tested now and comes to the App Store and Google Play with the public launch.',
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
          'An app for iPhone and Android for the work away from the desk. It comes to the App Store and Google Play with the public launch.',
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
      'GST (18 %) is added at checkout. Prices are provisional until the public launch. Enterprise limits, storage and terms are agreed with you.',
    taxNoteLocal:
      'Prices are before tax; a payment with a card issued outside India has no GST. Prices are provisional until the public launch. Enterprise limits, storage and terms are agreed with you.',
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
    lead: "What {product} does today to keep each organisation's data apart and safe, and what is still being prepared for the launch.",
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
          p4: 'Sessions end after 30 minutes without use and after 12 hours at most; you can end your other sessions at any time.',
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
          p4: 'An organisation that leaves can have all of its data deleted.',
        },
      },
      hosting: {
        title: 'Hosting and backups',
        points: {
          p1: 'The cloud service will run in {region}.',
          p2: 'Continuous encrypted database backups kept in a separate storage service, with a tested restore, plus monitoring and alerting, are being set up for the launch.',
          p3: 'An independent penetration test is planned before the public launch.',
        },
      },
    },
    certificationsTitle: 'Certifications',
    certifications:
      'We do not hold security certifications such as ISO 27001 or SOC 2 yet. If your organisation needs a security questionnaire answered, {contactLink}. Found a security problem? Email {email}.',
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
    draftMarker: 'DRAFT FOR THE LAWYER.',
    draftBanner:
      'This is a structure and plain-language draft prepared for review by a lawyer. It is not legal advice and not yet in force; text in [square brackets] is still to be filled in.',
    lastUpdated: 'Last updated: {date}',
    datePlaceholder: '[Date]',
    contents: 'Contents',
  },
  privacy: {
    metaTitle: 'Privacy policy (draft)',
    metaDescription: 'How {company} handles personal data in {product}. Draft for legal review.',
    title: 'Privacy policy',
    lead: 'How {company} handles personal data in {product}.',
    sections: {
      who: {
        heading: 'Who we are',
        paragraphs: {
          p1: '{product} is a service run by {company}, {address} ("we", "us"). This policy explains what personal data we handle when you visit this website, sign up, use {product} on the web or the phone, or contact us.',
          p2: 'For the records an organisation keeps in {product} (its people, devices and their history), the organisation is the Data Fiduciary and we process that data on its behalf and on its instructions, as its Data Processor. For our own accounts, billing and website, we are the Data Fiduciary. [Lawyer: confirm the roles and the wording of the data processing agreement.]',
        },
      },
      data: {
        heading: 'What personal data we handle',
        items: {
          i1: 'Account data: name, email address, password (stored only as a one-way hash), two-step verification settings, the organisations you belong to and your role.',
          i2: 'Records your organisation keeps: people who hold devices (name, email, employee or student number, department, job title, phone, notes), and who had which device, when and where.',
          i3: 'Photos and files your organisation uploads (photos taken at check-out or check-in, attachments). The phone app removes location data from photos before upload.',
          i4: 'Usage and security data: sign-in times, IP addresses, device and browser type, the audit log of changes, and error reports.',
          i5: 'Billing data: the billing contact, invoices and the payment status. Card and UPI details are handled by our payment provider [Razorpay] and never stored by us.',
          i6: 'Support conversations and the support access you grant.',
          i7: 'This website sets no advertising or analytics cookies. [Update if analytics are added.]',
        },
      },
      why: {
        heading: 'Why we use it',
        items: {
          i1: 'To provide {product}: sign-in, the records, labels, notifications and emails you ask for.',
          i2: 'To keep the service secure: detecting abuse, throttling repeated wrong passwords, investigating incidents.',
          i3: 'To bill paid plans and meet tax and accounting obligations.',
          i4: 'To answer support requests, only with the access you grant.',
          i5: 'To tell you about changes to the service and to these terms. [Marketing emails only with consent: lawyer to confirm.]',
          i6: '[Lawyer: the consent notice and the legitimate uses under section 7 of the DPDP Act for each purpose.]',
        },
      },
      children: {
        heading: "Children's data",
        paragraphs: {
          p1: "Schools may record students as the people who borrow devices. The school is the Data Fiduciary for that data and is responsible for any verifiable consent of a parent or guardian that the DPDP Act requires. {product} is not directed at children, and children do not sign in. [Lawyer: confirm the obligations for children's data and any exemption for educational institutions.]",
        },
      },
      sharing: {
        heading: 'Who we share it with',
        paragraphs: {
          p1: 'We do not sell personal data. We use these service providers (sub-processors), each bound by a contract to protect the data:',
        },
        items: {
          i1: '[Cloud hosting provider and region]',
          i2: '[Email delivery provider]',
          i3: '[Razorpay]: payments',
          i4: '[Error tracking and monitoring provider]',
          i5: 'Authorities, when the law requires it.',
        },
      },
      where: {
        heading: 'Where the data is stored',
        paragraphs: {
          p1: 'The service is hosted in {region}. [Lawyer: any transfer outside India and the countries it may go to.]',
        },
      },
      retention: {
        heading: 'How long we keep it',
        items: {
          i1: 'Records stay while your organisation uses the service; the organisation can delete or export them at any time.',
          i2: 'The audit log is kept for the period your organisation chooses, up to its plan (1 to 36 months).',
          i3: 'When you delete your account, it is switched off at once and your personal data is erased after 7 days; the organisation’s records stay with "Erased person" instead of your name.',
          i4: 'When an organisation leaves, all of its data is deleted [within N days]. Backups are overwritten on their normal schedule [N days].',
          i5: 'Billing records are kept as long as tax law requires [N years].',
        },
      },
      security: {
        heading: 'How we protect it',
        paragraphs: {
          p1: "Each organisation's data is separated in the database itself, secrets are encrypted, passwords are hashed with Argon2id, two-step verification is available to everyone, and our support team sees an organisation's data only with an Administrator's time-limited consent. See the Security page for details. If a personal data breach happens, we inform the affected organisations and the Data Protection Board of India as the law requires.",
        },
      },
      rights: {
        heading: 'Your rights',
        items: {
          i1: 'Access: ask what personal data we hold about you and how it is used.',
          i2: 'Correction and erasure: correct, complete, update or erase your data. You can delete your own account at any time (see "Delete your account").',
          i3: 'Withdraw consent where processing is based on consent.',
          i4: 'Grievance redressal: complain to our Grievance Officer, and then to the Data Protection Board of India.',
          i5: 'Nominate a person to exercise your rights in the event of death or incapacity.',
          i6: 'If your organisation keeps your record (for example as a student or employee), ask the organisation first; we help it answer. Otherwise write to {email}.',
        },
      },
      grievance: {
        heading: 'Grievance Officer',
        paragraphs: {
          p1: '[Name], Grievance Officer, {company}, {address}. Email: {email}. We answer within [N days].',
        },
      },
      changes: {
        heading: 'Changes to this policy',
        paragraphs: {
          p1: 'We will announce material changes by email to Administrators and in the app [N days] before they take effect.',
        },
      },
    },
  },
  terms: {
    metaTitle: 'Terms of service (draft)',
    metaDescription: 'The terms for using {product}. Draft for legal review.',
    title: 'Terms of service',
    lead: 'The terms for using {product}.',
    sections: {
      agreement: {
        heading: 'The agreement',
        paragraphs: {
          p1: 'These terms are an agreement between {company} and the organisation that signs up for {product} at {siteUrl} ("you"). The person who signs up confirms that they may accept them for the organisation.',
        },
      },
      accounts: {
        heading: 'Accounts',
        items: {
          i1: 'Each user has their own sign-in; keep passwords and recovery codes safe.',
          i2: 'Administrators decide who has access and with which role, and are responsible for the people they invite.',
          i3: 'One Free organisation per person; more organisations on a paid plan.',
        },
      },
      plans: {
        heading: 'Plans, prices and payment',
        items: {
          i1: 'Plans are limited by active assets; retired, disposed and archived assets do not count. Users are unlimited.',
          i2: 'Paid plans are billed monthly or yearly in advance in Indian rupees, plus GST, through our payment provider, and renew automatically until cancelled.',
          i3: 'When an organisation is over its plan’s limit, it can still see, change and export everything but cannot add more until it upgrades or retires assets.',
          i4: '[Refunds, cancellation and the end of a paid period: lawyer and founder to decide.]',
          i5: 'Enterprise plans are agreed in writing; that agreement wins over these terms where they differ.',
          i6: '[Price changes: N days of notice; a subscription keeps its price until it renews.]',
        },
      },
      use: {
        heading: 'Acceptable use',
        items: {
          i1: 'Do not break the law, infringe others’ rights, or upload malware.',
          i2: 'Do not try to reach another organisation’s data, test our security without written permission, or overload the service; the API has rate limits per plan.',
          i3: 'Do not resell the service without an agreement with us.',
        },
      },
      data: {
        heading: 'Your data',
        items: {
          i1: 'You own the data you put in. We use it only to provide the service, as the Privacy policy says.',
          i2: 'You can export all of your data at any time, also after a paid plan ends [for N days].',
          i3: 'You are responsible for having the right to record the people in your organisation, including any consent for students.',
          i4: '[Data processing agreement: reference and how to sign it.]',
        },
      },
      service: {
        heading: 'The service',
        items: {
          i1: 'We work to keep the service available and secure and announce planned maintenance in advance. [Service level, if any: lawyer and founder to decide.]',
          i2: 'We may improve and change features; we will not remove a core feature of a paid plan during its paid period without notice.',
          i3: 'Our support team accesses your organisation only with an Administrator’s consent, as granted in the app.',
        },
      },
      ending: {
        heading: 'Suspension and ending',
        items: {
          i1: 'You can stop at any time; an Administrator can export the data first.',
          i2: 'We may suspend an organisation for unpaid invoices [after N days] or serious breach of these terms, with notice where possible.',
          i3: 'After an organisation ends, its data is deleted [after N days].',
        },
      },
      ip: {
        heading: 'Intellectual property',
        paragraphs: {
          p1: '{company} owns {product}, its software and its brand. You get the right to use it under these terms while your plan lasts.',
        },
      },
      liability: {
        heading: 'Warranties and liability',
        paragraphs: {
          p1: '[Disclaimer of warranties, cap on liability (for example the fees paid in the last 12 months), exclusions, indemnity: lawyer to write.]',
        },
      },
      law: {
        heading: 'Governing law',
        paragraphs: {
          p1: 'These terms are governed by the laws of India; the courts of [city] have jurisdiction.',
        },
      },
      changes: {
        heading: 'Changes and contact',
        paragraphs: {
          p1: 'We will tell Administrators about material changes [N days] before they take effect. Questions: {email}.',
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
