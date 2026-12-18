# French glossary (fr)

_Step 2 of [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) (plan decision 37), 0.8.1. A first draft written with the
translation of the web, the phone, the e-mails and the invoices; it is shipped as **beta** until a native French
speaker has reviewed it. The reviewer checks these choices first: a change here is a search-and-replace across
`apps/web/src/i18n/locales/fr.json`, `apps/mobile/src/i18n/messages/fr.ts`, `apps/mobile/locales/fr.json` and the
three `apps/api/src/*/locales/fr.json` files._

## Conventions

- **Standard French of France**, written so that it reads naturally in Belgium, Switzerland, Canada and Africa: no
  regionalisms, no anglicisms where a common French word exists (`courriel` is avoided as Canadian-only; `e-mail` is
  used as in Microsoft's and Google's French interfaces).
- **Vous** everywhere, never tu. Instructions in the imperative (`Choisissez`, `Saisissez`); buttons are a verb in
  the infinitive (`Enregistrer`, `Annuler`, `Attribuer`), as in Microsoft and Google French UIs.
- **Sentence case** for titles, buttons and menu items (`Paramètres de l'organisation`, not `Paramètres De
  L'Organisation`).
- **Typography**: a non-breaking space (U+00A0) before `:` `;` `?` `!` and inside guillemets `« … »`; the
  apostrophe is the straight `'` (as in the English source, so search works); no space before `.` or `,`.
- **Placeholders** stay exactly as in English (`{name}`, `{count}`); dates, numbers and amounts arrive already
  formatted in the reader's regional format and are never written in a text.
- **Plurals** per CLDR: `_one` (covers 0 and 1: « 0 équipement »), `_many` (round millions: « 1 000 000
  d'équipements »), `_other`.
- **Never translated**: Axemtra, GST (Indian tax texts keep « GST » and « GSTIN »), UPI, Razorpay, Cashfree,
  Stripe, Paddle, Snipe-IT, QR, CSV, XLSX, PDF, API, URL, webhook, SSO, SAML, plan names chosen by the operator.
- The product name Axemtra (ED-100) starts with a vowel, so « de » elides: « d'Axemtra » (never « de Axemtra »),
  « l'équipe Axemtra », « l'application Axemtra ».
- Legal drafts keep their draft marker (translated: « Brouillon »), and warnings and legal texts are never shortened.

## Terms

| English | French | Note |
| --- | --- | --- |
| asset | **équipement** (m.) | Chosen over `actif`: `actif` is also the adjective "active" (« actifs actifs ») and the accounting term (balance sheet), and the product tracks physical things (laptops, tools, vehicles). `équipement` is understood everywhere in the francophone world. |
| active assets (the billed meter) | équipements actifs | |
| asset tag | numéro d'inventaire | The identifier printed on the label. |
| label (printed) | étiquette | |
| serial number | numéro de série | |
| location | emplacement | |
| home location | emplacement d'origine | |
| person / people | personne / personnes | The people who hold assets (not necessarily users). |
| user (who signs in) | utilisateur | |
| department | service | As in French companies (« service informatique »). |
| category | catégorie | |
| model | modèle | |
| manufacturer | fabricant | |
| vendor / supplier | fournisseur | |
| status label | statut | |
| custom field | champ personnalisé | |
| check out (verb / noun) | attribuer / attribution | |
| check in (verb / noun) | restituer / restitution | |
| transfer | transférer / transfert | |
| custody | attribution (« historique des attributions ») | Who holds the asset. |
| held by | détenu par | |
| assigned (status "Deployed") | attribué | |
| ready (status "Deployable") | disponible | Not « prêt », which is also "loan". |
| not deployable | indisponible | |
| pending | en attente | |
| lost | perdu | |
| retire / retired | mettre hors service / hors service | |
| dispose / disposed | mettre au rebut / mis au rebut | |
| archive | archiver | |
| loan | prêt | |
| loaner (device) | équipement de prêt | |
| loaners (menu) | Prêts | Short, as the phone's tab. |
| device (in the loan screens) | appareil | |
| lend / extend a loan | prêter / prolonger | |
| loaner pool | réserve de prêt | « Parc » is avoided: it already means the whole fleet. |
| loaner desk | guichet de prêt | |
| borrower | emprunteur | |
| due back / expected return | retour prévu | |
| overdue | en retard | |
| stocktake | inventaire | The physical count; « comptage » for one count. |
| stock (consumables) | stock | |
| stock item | article en stock | |
| receive (stock) | réceptionner | |
| repair | réparation | Statuses: Signalée, Ouverte, En cours, Terminée, Annulée; close: clôturer. |
| condition (good, fair, poor, damaged) | état (bon, correct, mauvais, endommagé) | |
| job title | fonction | Not « poste », the licence seat. |
| upload | téléverser (web) / envoyer (phone) | |
| endpoint (webhook) / delivery | point de terminaison / envoi | |
| dry run | simulation | |
| checkout (the payment page) | paiement | Not « attribution ». |
| payment mode Live / Test | Production / Test | |
| licence (software) | licence | French spelling, also where English code says "license". |
| seat (of a licence) | poste | |
| depreciation | amortissement | |
| organisation | organisation | |
| administrator | administrateur | |
| owner (of the organisation) | propriétaire | |
| member | membre | |
| role | rôle | |
| operator (the platform's staff) | opérateur | « console de l'opérateur ». |
| plan (pricing tier) | formule | « Formule et facturation ». |
| subscription | abonnement | |
| trial | essai | |
| billing | facturation | |
| billing period | période de facturation | monthly: mensuel; yearly: annuel |
| invoice | facture | |
| credit note | avoir | |
| refund | remboursement | |
| renewal | renouvellement | |
| payment provider | prestataire de paiement | |
| payment method | moyen de paiement | |
| tax ID | numéro d'identification fiscale | VAT: TVA; GST stays GST. |
| billing details | coordonnées de facturation | |
| dashboard | tableau de bord | |
| settings | paramètres | |
| report | rapport | |
| audit log | journal d'audit | |
| import / export | importer / exporter (importation / exportation) | |
| saved view | vue enregistrée | |
| notification | notification | |
| sign in / sign out | se connecter / se déconnecter (connexion / déconnexion) | |
| sign up | s'inscrire / inscription | |
| password | mot de passe | |
| two-step verification (two-factor) | vérification en deux étapes | Google's French term; the web says "two-step". |
| authenticator app / recovery code | application d'authentification / code de récupération | |
| passkey | clé d'accès | Apple's and Google's French term. |
| sign-in link | lien de connexion | |
| API key | clé API | |
| support request | demande d'assistance | |
| language / regional format | langue / format régional | |
| time zone | fuseau horaire | |
| financial year | exercice | « exercice comptable » where context needs it. |
| scan | scanner | |
| photo / file / attachment | photo / fichier / pièce jointe | |
| retry queue (phone) | file d'attente | |
| beta | bêta | |

## For the reviewer

Please check first: `équipement` for asset, `attribuer` / `restituer` for check out / check in, `réserve de prêt`
for loaner pool, `formule` for plan, `poste` for licence seat, and the tone of the e-mails (sign-in, invitation,
billing) and of the invoice PDF (`Facture`, `Avoir`, legal mentions).
