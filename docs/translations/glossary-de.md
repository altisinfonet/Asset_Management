# German glossary (de)

_Step 2 of [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) (plan decision 37). The terms the German texts of the web
app, the phone app, the e-mails, the notifications and the invoice PDF use. A first draft by machine translation
(0.8.1), shipped as "Deutsch (beta)" until a native speaker has reviewed it. How the files work:
[translations.md](../engineering/translations.md)._

## Style

- **Standard German** for Germany, Austria and Switzerland, with ß spelling (Swiss readers understand it; a separate
  `de-CH` file is not planned).
- **Formal address, "Sie"**, throughout (business software). Imperatives as in Microsoft and SAP German products:
  "Speichern", "Asset ausgeben", "Wählen Sie eine Person aus."
- **Buttons and table headers short**: an infinitive or a noun ("Ausgeben", "Rückgabe bis"); prefer the shorter
  synonym over a long compound there. Sentences may be longer.
- **Nouns capitalised**; compounds written together or with a hyphen when one part is an English word, an
  abbreviation or a placeholder ("API-Schlüssel", "CSV-Datei", "{name}-Tarif" is avoided: "Tarif {name}").
- **Established IT terms stay** (Dashboard, Webhook, API, Link, Login only where the screen says so, E-Mail, Export,
  Import, Pool); otherwise German words.
- "Trackora" is a name and is never translated (ED-100); compounds take a hyphen: Trackora-Konto, Trackora-App,
  Trackora-Team. "GST" stays "GST" (an Indian tax).
- Typography: German quotation marks „…" in sentences; the decimal and date formats are never written in the texts
  (they come from the regional format).
- Legal drafts keep their "DRAFT FOR THE LAWYER" / "ENTWURF FÜR DIE ANWALTSPRÜFUNG" marker.

## Core terms

| English | German | Note |
| --- | --- | --- |
| asset | **Asset** (das, Pl. Assets) | Chosen over "Inventargegenstand" (too long for buttons and headers) and "Betriebsmittel" (a legal term of occupational safety, narrower). "Asset" is the usual word in German IT asset management (ITAM) products and short. |
| asset tag | **Inventarnummer** | the printed or typed identifier of an asset; "Tag" would be read as "day" |
| tag prefix | Nummernpräfix / Präfix | |
| location | **Standort** | |
| site | Standort | |
| person / people | **Person / Personen** | |
| user | **Benutzer** | as Microsoft; "Benutzer" is generic, not gendered in UI use |
| role | Rolle | |
| administrator | **Administrator** | |
| owner (of the organisation) | **Inhaber** | |
| holder (who has the asset now) | **Besitzer** | possession, not ownership |
| operator (of the platform) | **Betreiber** | |
| organisation | **Organisation** | |
| department | Abteilung | |
| check out (verb / button) | **ausgeben / Ausgeben** | |
| check-out (noun) | **Ausgabe** | |
| checked out | ausgegeben | |
| check in (verb / button) | **zurücknehmen / Zurücknehmen** | |
| check-in (noun) | **Rücknahme** | |
| transfer (custody) | **übergeben / Übergabe** | hand straight to another holder |
| due back / due date | Rückgabe bis / Fälligkeitsdatum | |
| overdue | **überfällig** | |
| loan | **Ausleihe** | |
| loaner (device) | **Leihgerät** | |
| loaner pool | **Leihgerätepool** / Pool | |
| loaner desk | Ausleihschalter | |
| borrower | Entleiher | |
| stock | **Bestand** | |
| consumable | **Verbrauchsmaterial** | |
| accessory | Zubehör | |
| model | Modell | |
| category | Kategorie | |
| manufacturer | Hersteller | |
| vendor / supplier | Lieferant | |
| receive (stock) | Wareneingang / einbuchen | |
| status label | **Statusbezeichnung** | short: "Status" |
| state type | Statustyp | |
| ready / deployable | **Bereit / Einsatzbereit** | |
| not deployable | Nicht einsatzbereit | |
| assigned | Zugewiesen | |
| pending | Ausstehend | |
| lost | Verloren | |
| archived | Archiviert | |
| retire / dispose | **ausmustern / entsorgen** | retired = ausgemustert, disposed = entsorgt |
| lifecycle | Lebenszyklus | |
| depreciation | Abschreibung | |
| condition | Zustand | |
| stocktake | **Inventur** | |
| repair | **Reparatur** | |
| licence | **Lizenz** | |
| seat (of a licence) | **Lizenzplatz** / Platz | |
| expiry | Ablauf | |
| label (printed) | **Etikett** | |
| custom field | Benutzerdefiniertes Feld | as Microsoft |
| saved view | Gespeicherte Ansicht | |
| report | Bericht | |
| audit log | **Audit-Protokoll** | |
| notification | Benachrichtigung | |
| import / export | Import / Export; importieren / exportieren | |
| webhook | Webhook | |
| API key | API-Schlüssel | |
| plan | **Tarif** | |
| subscription | Abonnement | |
| invoice | **Rechnung** | |
| credit note | **Gutschrift** | (Rechnungskorrektur in the legal sense; the product uses Gutschrift as most German billing systems do) |
| renewal | **Verlängerung** | |
| refund | Erstattung | |
| payment provider | **Zahlungsanbieter** | |
| billing | Abrechnung | |
| billing details | Rechnungsdaten | |
| tax ID | Steuer-ID / USt-IdNr. (VAT) | |
| trial | Testphase | |
| grace period | Kulanzfrist | |
| account manager | Kundenbetreuer | |
| sign in / sign out | **anmelden / abmelden** | |
| sign up | registrieren | |
| two-step verification | **Zweistufige Verifizierung** | as Microsoft ("zweistufige Überprüfung" is also used) |
| recovery code | Wiederherstellungscode | |
| authenticator app | Authenticator-App | |
| session / signed-in device | Sitzung / angemeldetes Gerät | |
| settings | Einstellungen | |
| dashboard | Dashboard | |
| regional format | **Regionalformat** | |
| language | Sprache | |
| time zone | Zeitzone | |
| financial year | Geschäftsjahr | |
| support request | Supportanfrage | |
| archive (verb) | archivieren | |
| delete | löschen | |
| Try again | Erneut versuchen | |
| We could not load ... | ... konnte nicht geladen werden. | impersonal, as Microsoft |
| custody (who or where an asset is with) | **Verwahrung** | the most doubtful choice; alternative "Ausgabestatus" |
| on loan | Ausgeliehen | |
| lend / bulk return (loaners) | verleihen / Sammelrückgabe | |
| quick check-out (phone) | Schnellausgabe | |
| dry run (imports) | **Testlauf** | |
| mapping / match columns | Zuordnung / Spalten zuordnen | |
| on hand / out of stock | Vorrätig / Nicht vorrätig | |
| use (a consumable) | verbrauchen | |
| home location | Stammstandort | |
| publisher (software) | Softwarehersteller | |
| licensed to | Lizenziert für / Lizenznehmer | |
| pool owner | Verantwortlicher | not "Inhaber" (kept for the organisation's owner) |
| department manager | Leitung | |
| asset register | Bestand | in "stays in the register"; collides with stock = Bestand, "Inventar" is the alternative |
| operator console | Betreiberkonsole | |
| stocktake item / flag / misplaced / variance | Position / kennzeichnen / Falscher Ort / Abweichungen | |
| label sheet | Bogen | |
| utilisation | Auslastung | |
| set-up guide | Einrichtungsassistent | |
| signing secret (webhooks) | Signaturgeheimnis | |
| plan names | Free, Starter, Pro, Enterprise | names, not translated ("die Grenzen von Free") |
| keyboard keys | Strg, Eingabetaste | German Windows key names |
| tabs of the phone | Start, Scannen, Ich | |
| two-step sign-in (phone) | Zweistufige Anmeldung | the phone's English says "sign-in"; the web says "verification" |
| amounts in hints | "z. B. 289.00 (mit Dezimalpunkt)" | the amount fields read a decimal point only (`apps/web/src/lib/money.ts` drops commas): never write "289,00" in a hint |

## For the reviewer

The points where a native speaker's judgement matters most:

1. **Asset** vs. "Inventargegenstand" / "Betriebsmittel": "Asset" is used everywhere; is it right for the target
   customers (IT departments, schools, workshops)?
2. **ausgeben / zurücknehmen** for check out / check in, and **Übergabe** for transfer.
3. **Besitzer** (holder) vs. **Inhaber** (the organisation's owner).
4. **Tarif** for plan (vs. "Plan" or "Paket").
5. **Gutschrift** for credit note: in Germany a "Gutschrift" is also a self-billed invoice (§ 14 Abs. 2 UStG); some
   prefer "Rechnungskorrektur" / "Stornorechnung". The invoice PDF uses "Gutschrift".
6. **Lizenzplatz** for a licence seat.
7. Long compounds on buttons and table headers (the Plan and billing page, imports, the operator console).
8. The legal drafts (account deletion page): translated, still marked as drafts ("Entwurf: Dieser Text wird geprüft
   und kann sich ändern.").
9. **Verwahrung** for custody, **Testlauf** for dry run, **Bestand** for both stock and the asset register.
10. The invoice PDF titles "RECHNUNG (TAX INVOICE)" / "GUTSCHRIFT (CREDIT NOTE)": the Indian GST rules name the
    document "Tax Invoice", so the English title is kept in brackets.
11. Sentences with a place name in the phone's stocktake sheet ("An {place} verschieben"): check them with real
    names (the case of the article).
