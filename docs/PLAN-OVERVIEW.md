# The plan in one page: which feature comes when

A plain-language map of the whole product plan, milestone by milestone, with what is already built. Updated
2026-12-04. The detailed sources stay the same: [02_product_plan.md](02_product_plan.md) (decisions and the full
feature table), [05_backlog.md](05_backlog.md) (every story), [STATUS.md](STATUS.md) (where we are today) and
[FEATURES.md](FEATURES.md) (every feature and its state).

**Legend:** ✅ built and released · 🟢 built, not yet released · 🟡 partly built · ⏳ not started · 👤 needs you

## The big picture

1. **M1** Foundations: sign-in, organisations kept apart, the asset register, the web app. ✅
2. **M2** Day-to-day asset work: locations, people, check-out, labels, import, loaners, repairs. ✅
3. **M3** The phone app. 🟡 (almost done; store builds wait for your accounts)
4. **M4** **Cloud beta**: our hosted service in India for 5-10 invited design partners. 🟡 (started)
5. **M5** Migration from Snipe-IT, software licences, reports, webhooks, complete API. ⏳
6. **M6** **Cloud launch**: billing, public sign-up, the apps in the stores, external security test. ⏳
7. **After launch**: v1.1 (small follow-ups), v2 (the next big release), v3 (later ideas).
8. **Self-hosted edition**: only if customers ask for it. ⏳

Versions: 0.2.x = M2, 0.3.x = M3, 0.4.x = M4, and so on. Released today: **v0.3.6**.

---

## M1 — Foundations ✅ (accepted by you on 2026-11-19)

1. Sign-in with email and password; two-step verification (6-digit code) with recovery codes; invitations; password
   reset; signed-in devices list.
2. Roles and permissions: Administrator, Asset manager, Technician, Auditor, Viewer.
3. Organisations kept completely apart in one database (proven by automatic tests on every change).
4. Asset register: categories with custom fields, manufacturers, models, status labels, vendors, automatic asset tags,
   search, bulk edit, archive and restore, clone.
5. The web app: navigation, command palette (Ctrl K), light and dark theme.
6. Behind the scenes: audit log, email sending, background jobs, encrypted secrets, automatic checks on GitHub.

## M2 — Custody, labels and import ✅ (all built; 5 of your walk-through steps wait for hardware)

1. **Locations** as a tree (site › building › room), moving assets, location editing.
2. **People** (with or without a login), managed **departments**.
3. **Check-out, check-in, transfer** with condition, photos and due dates; **Undo** for 10 seconds.
4. **Lost, found, dispose**; full **history** of every asset.
5. **Files and photos** on assets, virus-scanned; the asset's photo.
6. **Labels**: QR and barcode label sheets (6 sheet types) as PDF; scanning with a **USB scanner**.
7. **Import** from Excel / CSV / Google Admin ChromeOS export, with column matching and a **dry run** before anything
   changes; saved mappings; rupee prices and the currency of a price column.
8. **Accessories and consumables** with low-stock alerts; **models with stock** and **receiving** deliveries by serial.
9. **Loaner pools** (for example a Chromebook cart): quick lend and return by scanning, overdue alerts, a loan desk.
10. **Repair log** with cost and photos.
11. **Notifications** in the app and by email; **saved views**; **CSV export** of any list.
12. **Location-limited roles**: a site administrator sees only their site.

👤 Your part left: real USB scanner, real label printing, a real-file import trial, a second device (steps 17, 19,
28, 37 and the wrap-up of the M2 walk-through).

## M3 — The phone app 🟡

**Built and released (v0.3.1 to v0.3.6):**
1. The app in **Expo Go**: connect by address or the setup QR, sign in with the 6-digit code.
2. **Scan** labels with the camera and see the asset card.
3. **Check out, check in, transfer** with photos; a **retry queue** that sends an action exactly once when the network
   comes back.
4. **Loans** (pools, quick lend by badge and scans, returns), **repairs**, **quick-create** of an unknown scanned asset.
5. **Stocktake** on the phone and the web (count a room, several people at once, variance CSV).
6. **The new look** (your design): Light / Dark, 8 accent colours, five tabs, Home counts and trend, splash screen.
7. **"Please update"** screen for old app versions; the store-readiness check (24 App Store / Play rules).

**Built, not yet released (v0.3.7):**
8. **Camera scanning in the web app** (laptop or tablet camera instead of a USB scanner). 🟢

**Still to do in M3:**
9. **Store test builds** (TestFlight and Play testing). 👤 needs your Apple, Google and Expo accounts and the product
   name.
10. **Device test matrix** on several real phones. 👤 needs the test phones.
11. **Your field test** of the app with real work. 👤

## M4 — Cloud beta (first real users) 🟡

Our own hosted service in India for 5-10 invited design partners. No billing and no public sign-up yet.

**Built, not yet released (v0.4.0):** 🟢
1. **Operator console**: our staff sign-in (always with a code), the list of organisations (counts only, no customer
   data), create an organisation and invite its owner, resend, suspend, reactivate, everything recorded.
2. **Switch organisation** on the web and the phone (now a pop-up on the phone).
3. **First-run set-up guide** for a new organisation (name, currency, team, import, labels) and the beta measures
   (first asset, 100 assets, first labels).
4. **Full data export**: one zip with every record, files and photos; re-importable.
5. **Database security**: a narrow account for sign-ins (passwords out of reach of everything else) and a clean-up
   account (old audit history, deleting a departed organisation, erasing a person on request).
6. Small fixes: plan shows "Beta" everywhere; "Remove" instead of "None" on the phone.

**Still to do in M4:**
7. **Cloud servers in India**, the database with backups and a timed **restore drill**. 👤 needs your cloud account.
8. **Production settings**: HTTPS, the final web address (printed on every label), real email. 👤 needs the domain and
   the email provider.
9. **Monitoring and alerts** to your phone, error tracking, uptime checks. 👤 needs the monitoring accounts.
10. **The phone app points to the Cloud by default.**
11. **Data protection (India DPDP Act)** and the legal documents. 👤 with your lawyer.
12. **Security review** before real customer data, and isolation checks on the real servers.
13. **Upgrade mechanics** (safe database changes between versions).
14. **Design-partner kit** and the support process. 👤 recruit 5-10 partners.
15. **Your acceptance** of the Cloud beta. 👤

## M5 — Migration, licences, reports, webhooks, API ⏳

Shipped to the Cloud beta partners as it is built.

1. **Snipe-IT importer**: connect with a Snipe-IT address and API key and bring everything over (models, categories,
   locations, people, assets, licences, accessories, consumables, history), with a dry run.
2. **Software licences**: licence records, seats given to people or assets, expiry and renewal alerts, CSV import.
3. **Reports**: ten standard reports (inventory, by location, by assignee, age, warranty expiry, licence expiry,
   check-out history, stocktake variance, cost summary, loaners and overdue), a Reports page, CSV and Excel export.
4. **Fuller dashboard** (counts by status / category / location, expiring items, overdue, recent activity, low stock).
5. **Depreciation** (straight-line, "Should").
6. **Webhooks**: send events to other systems, signed, with retries and a delivery log.
7. **Audit log screen** with export and retention.
8. **API keys, rate limits** and a complete, documented REST API.
9. Room for the design partners' top requests.

## M6 — Cloud launch ⏳

1. **Public sign-up**: anyone creates an organisation (one Free organisation per person, decision 30).
2. **Billing**: plans and checkout with Stripe or Razorpay 👤 (your choice), the asset limit per plan, upgrades,
   failed payments, GST.
3. **Plans** (first guess, to confirm with partners): Free (250 assets), Starter $49, Pro $149, Enterprise custom;
   unlimited users on every plan.
4. **Google / Microsoft sign-in** on every plan; **SAML single sign-on** as a paid add-on (Pro), **SCIM** ("Could").
5. **The apps in the App Store and Google Play** (review demo account, store listing 👤), **push notifications**
   ("Should"), and the decision on over-the-air updates 👤.
6. **External penetration test** 👤 (book the vendor), web firewall, hardening, load test.
7. **Quotas** per organisation and a **support console**.
8. **Public docs, pricing page, "Migrate from Snipe-IT" guide** 👤 (marketing site).
9. **Launch review** and your acceptance. 👤

---

## After the launch

### v1.1 (small follow-ups, moved out of the first version on purpose)

1. **Microsoft Intune + Entra ID** device and user sync.
2. **Google Admin (ChromeOS)** device sync (the CSV import exists already).
3. **Slack and Microsoft Teams** notifications.
4. **Undo of a whole import** (the dry run exists already).
5. **End-user acceptance / e-signature** ("Should": the borrower confirms receipt).

### v2 (the next big release)

1. **Requestable assets** with a light **self-service portal**: staff ask for an asset, IT approves.
2. **Reservations / booking** for set dates ("Should").
3. **Kits** (a bundle of assets checked out together) and **components** (parts inside an asset).
4. **Parent-child assets** (a laptop and its dock, a cart and its devices).
5. **Offline mode** on the phone (work without network for scan, stocktake, check-out).
6. **Signature capture** on the phone; e-signature on hand-over.
7. **Discovery agent** for Windows / macOS / Linux and **installed-software inventory**.
8. **Licence compliance** (installed versus owned).
9. **Preventive maintenance** schedules with reminders; inspections and checklists ("Should").
10. **Contracts** with renewal alerts; **TCO** (purchase + repairs + licences); multi-currency / cost centres.
11. **Custom report builder** (no SQL), **scheduled emailed reports**, compliance and audit reports, PDF export.
12. **Configurable dashboard**; Slack / Teams as standard.
13. More MDM connectors (Jamf, Kandji, NinjaOne); more importers (Asset Panda, Lansweeper, Freshservice).
14. Thermal label printers; a label template editor.
15. Custom roles and an IP allow-list; multi-company (up to 5 on Pro).

### v3 (later ideas)

1. **Network / agentless discovery** (SNMP, unmanaged devices), probes, cloud infrastructure discovery.
2. **SaaS discovery** through single sign-on, licence reclamation suggestions, shadow IT.
3. **Work orders**, **purchase orders** (receive straight into assets).
4. **ITSM connectors** (Jira, Freshservice, ServiceNow).
5. **AI**: model name clean-up, plain-language questions ("which laptops are out of warranty?").
6. **BI export** (Power BI and similar), **EU data region**, RFID ("Could").

### Not planned

Linear / GIS assets, a built-in service desk, full CMMS (crews, permits, IoT), budgeting / FinOps.

---

## Self-hosted edition (only if customers ask)

Customers running it on their own server with Docker: install and upgrade scripts, a licence file, signed images,
the operator documentation. Designed already, postponed on 2026-12-02 (decision 29) because schools and small
organisations mostly prefer the hosted service. Nothing built for the Cloud is lost.
