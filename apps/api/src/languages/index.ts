// Public facade of languages and regional formats (ED-87, kernel: plain functions, no Nest module). The public list
// `GET /v1/languages` is served by the auth module, the operator's switches by the operator console.
export {
  type LanguageState,
  type Regional,
  availableLanguages,
  isLanguage,
  isRegionalFormat,
  languageDto,
  languageList,
  languageStates,
  organisationRegional,
  recipientRegional,
  regionalOf,
} from './languages.js';
