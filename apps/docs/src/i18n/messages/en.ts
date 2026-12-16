/**
 * The texts of the documentation site's menus, search and labels (the "chrome"), in English: the source of the
 * translations in ../locales/<code>.json (checked by scripts/ci/i18n-check.mjs, set `docs`). The guides and the
 * developer pages themselves are Markdown in docs/guides and docs/developers, not here. Placeholders: `{product}`
 * (docs.config.ts) and the ones a text names.
 */
export const en = {
  common: {
    docs: 'Docs',
    tagline: 'Guides, developer documentation and the API reference of {product}.',
    skipToContent: 'Skip to content',
    website: 'Website',
    signIn: 'Sign in',
    englishOnly:
      'This page is in English. The menus are translated; the guides follow once a reviewed translation exists.',
    readInEnglish: 'Read in English',
  },
  nav: {
    label: 'Documentation',
    home: 'Home',
    overview: 'Overview',
    guides: 'User guides',
    developers: 'Developers',
    api: 'API reference',
    changelog: 'Changelog',
    menu: 'Menu',
    sidebar: 'Pages in this section',
    language: 'Language',
  },
  groups: {
    gettingStarted: 'Getting started',
    assetsCustody: 'Assets and custody',
    labelsScanning: 'Labels and scanning',
    stockLicences: 'Stock and licences',
    loansStocktakes: 'Loans and stocktakes',
    reportsExports: 'Reports and exports',
    imports: 'Imports',
    settingsAdmin: 'Settings and administration',
    plansBilling: 'Plans and billing',
    securitySupport: 'Security and support',
    devStart: 'Start here',
    devBehaviour: 'How the API behaves',
    devReference: 'Reference and tools',
  },
  toc: {
    title: 'On this page',
  },
  pager: {
    label: 'Previous and next page',
    previous: 'Previous',
    next: 'Next',
  },
  search: {
    button: 'Search',
    shortcut: 'Press / or Ctrl K to search',
    dialogTitle: 'Search the documentation',
    placeholder: 'Search guides and developer docs',
    close: 'Close',
    loading: 'Searching...',
    empty: 'No results for "{query}".',
    hint: 'Type at least two letters.',
    unavailable:
      'Search is not available here: it works on the built site (pnpm --filter @assettracker/docs build).',
    results: 'Results',
  },
  code: {
    copy: 'Copy',
    copied: 'Copied',
    copyLabel: 'Copy the code',
  },
  heading: {
    anchor: 'Link to this section',
  },
  theme: {
    label: 'Theme',
    system: 'Use system setting',
    light: 'Light',
    dark: 'Dark',
  },
  home: {
    title: '{product} documentation',
    lead: 'Step-by-step guides for the people who run {product}, and everything a developer needs to connect a script or another system.',
    guidesText:
      'Set up your organisation, import your devices, print labels, lend, repair and count.',
    developersText:
      'API keys, your first call, errors, pagination, retries, webhooks and the rate limits.',
    apiText: 'Every operation of the REST API with its parameters, examples and a curl sample.',
    changelogText: 'What changed in {product}, release by release, in plain words.',
    popular: 'Popular guides',
    open: 'Open',
  },
  guides: {
    title: 'User guides',
    lead: 'Each guide has the same parts: before you start, numbered steps, what to do if something goes wrong, and related guides.',
    number: 'Guide {number}',
  },
  developers: {
    postman: 'Postman collection',
    postmanText:
      'Every operation as a request, in a folder per area. Import it into Postman or Insomnia, then set baseUrl and apiKey.',
    download: 'Download',
  },
  api: {
    title: 'API reference',
    lead: 'Every operation of the {product} REST API: parameters, the permission it needs, an example request and answer, and a curl sample to copy.',
    loading: 'Loading the API reference...',
    noScript:
      'The interactive reference needs JavaScript. The list of every operation works without it.',
    failed:
      'The API reference could not be loaded. Reload the page, or use the list of operations.',
    tryIt:
      'There is no "Try it" button: the API does not accept calls from this site\'s address, so send the curl samples from your computer instead.',
    operations: 'All operations',
    operationsLead: 'Every operation of the API, by area. Each links to its full description.',
    downloadSpec: 'Download the contract (OpenAPI 3.1, JSON)',
    count: 'Operations',
  },
  changelog: {
    developers: 'Changes to the API are in the API changelog.',
  },
  notFound: {
    title: 'Page not found',
    text: 'The page you asked for does not exist or has moved. Search the documentation or start from the home page.',
    home: 'Documentation home',
  },
  footer: {
    copyright: '{product} documentation',
    support: 'Support: {email}',
  },
};
