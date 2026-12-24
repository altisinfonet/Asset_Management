# The product versions v1, v1.1, v2 and v3 in full

Everything the plan says about the three product versions, in plain words: what each version is for, every feature
in it, how a user would use it, why it is there, and (for v1) what is built today. Updated **2026-12-07**.

Nothing here is new. It is a readable view of the plan and the backlog. If this page and those documents ever
differ, they win:

- [02_product_plan.md](02_product_plan.md): the plan (sections 1-13, decisions 1-30).
- [01_feature_matrix.md](01_feature_matrix.md): what 10 competitors have, by feature number.
- [04_validation_report.md](04_validation_report.md): what the desk checks of 2026-11-17 changed.
- [05_backlog.md](05_backlog.md): the v1 stories, milestone by milestone.
- [STATUS.md](STATUS.md), [FEATURES.md](FEATURES.md), [PLAN-OVERVIEW.md](PLAN-OVERVIEW.md): what is built today.

## How to read this page

**The four versions.** The plan's release table [plan 5.1] has three phases: **v1 / MVP** (built in milestones M1
to M6, ending with the public Cloud launch), **v2** and **v3+**. The plan also names **v1.1**: the features cut from
v1 on purpose, to come soon after the launch [plan 5.4, D22]. The first public release of v1 gets the version number
**1.0** [VERSION.md].

**Priority (MoSCoW), per version.** **Must** ships in that version. **Should** ships if time allows and is the first
to slip. **Could** is a nice extra. **Won't** means not in that version. A feature can be a Should in v1 and a Must in
v2 ("committed deferral") [plan 5.2].

**Status today (v1 only).**

- ✅ built and released (the version number says in which release; released today: **0.3.6**)
- 🟢 built, not yet released (on `main`); since 2026-12-07 everything built for 0.3.7, 0.4.0 and 0.5.1 is released as
  **v0.5.1** (✅)
- 🟡 partly built (the gap is named)
- ⏳ not started (the milestone is named)
- 👤 needs you, the founder (F-numbers are your tasks in [05_backlog.md](05_backlog.md) section 8)

**References in square brackets.**

- `[plan 5.2]` = a section of [02_product_plan.md](02_product_plan.md).
- `[D22]` = plan decision 22 (section 12 of the plan).
- `[matrix 2.3]` = feature row 2.3 of [01_feature_matrix.md](01_feature_matrix.md); "complaint 8" and "gap 13" are
  its sections 3 and 4.
- `[risk 8]` = risk 8 in plan section 11.
- `[val market Q6]` = a finding of the validation reports ([04_validation_report.md](04_validation_report.md) and
  `docs/validation/`).
- `M5-LIC-03` = a backlog story: milestone 5, area LIC (licences), story 3. A story keeps its ID when it moves, so an
  `M6-...` story can sit in M4 (the 2026-12-02 re-plan).

**Competitor codes** [matrix]: **SIT** Snipe-IT, **AP** Asset Panda, **LS** Lansweeper, **FS** Freshservice, **ME**
ManageEngine AssetExplorer, **SN** ServiceNow, **FLX** Flexera One, **MX** IBM Maximo, **SAP**, **INF** Infor / HxGN
EAM. The matrix calls a feature **table-stakes** when at least 3 of the 5 small-business tools (FS, LS, ME, AP, SIT)
have it, **differentiator** when 1 or 2 have it, and **enterprise / niche** when none do. Many low counts reflect thin
research, not real absence [matrix "How to read"].

**Scenarios.** The "how it works" lines for v1 describe what is built or specified in a backlog story. For v2 and v3
they are illustrations of the plan's one-line description, not designs: no v2 or v3 story exists yet.

**Dates.** There are none. The timeline is re-estimated from the measured pace [D19, D22].

---

## 1. Overview

### 1.1 The four versions side by side

|                                                                 | **v1 (first version, released as 1.0)**                                                                                                                                                                                                                                                                                                                     | **v1.1**                                                                                                                                  | **v2**                                                                                                                                                                                                                                                                                                    | **v3**                                                                                                                                                                                                                                           |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Theme**                                                       | "Inventory + scan + import + open API" [plan 5.1]                                                                                                                                                                                                                                                                                                           | No theme of its own: the confirmed cuts from v1 [plan 5.4, D22]                                                                           | "Discovery, licenses, contracts, automation, offline field app" [plan 5.1]                                                                                                                                                                                                                                | "Depth and intelligence" [plan 5.1]                                                                                                                                                                                                              |
| **Who it is for**                                               | Organisations of 50-1,000 people (about 300-10,000 assets) where one small IT or operations team owns laptops and equipment; schools (K-12) are the first reference customers [plan 2.1, D1]                                                                                                                                                                | The same customers; Microsoft and Google shops that want devices to arrive automatically; teams that live in Slack or Teams               | The same customers growing up: multi-site organisations, Pro customers who need SAML/SCIM, software licence compliance, contracts and maintenance [plan 2.3, 5.1]                                                                                                                                         | Larger and more demanding buyers: EU-sensitive buyers, teams with a service desk (ITSM), SaaS-heavy organisations [plan 5.1, 6.14]                                                                                                               |
| **When**                                                        | Milestones M1-M6; the Cloud beta (first real users) at M4, the public Cloud launch at M6 [D29]                                                                                                                                                                                                                                                              | After the Cloud launch (M6) [backlog 11]                                                                                                  | After M6 and v1.1 [plan 5.1]                                                                                                                                                                                                                                                                              | After v2 [plan 5.1]                                                                                                                                                                                                                              |
| **Success criteria** (the plan's exit criteria, in plain words) | 5-10 design partners in the Cloud beta and the keep/kill measures read out; phone app live in both stores; 20 design-partner organisations active by the launch; median sign-up to 100 labelled assets under 1 day; zero cross-organisation findings in the external penetration test; speed budgets met; a restore drill passed before the beta [plan 5.1] | None written yet                                                                                                       | Discovery agent generally available on Windows, macOS and Linux; phone app works offline; licence compliance report used by 30% of Pro customers; SAML/SCIM live; SOC 2 Type I complete and Type II window running; self-hosted extras if that edition exists [plan 5.1]                                  | Agentless, cloud and SaaS discovery; AI questions and name clean-up; an EU region; ITSM connectors; a SOC 2 Type II report in hand [plan 5.1]                                                                                                    |
| **Pricing impact**                                              | The four plans start: Free $0 (250 active assets), Starter $49 (500), Pro $149 (2,500), Enterprise custom; unlimited users; full API on every plan; SAML a paid add-on on Pro (hypotheses, D8) [plan 8.2]                                                                                                                                                   | Slack/Teams on paid plans (Free stays email); device-management connectors counted per plan (Free 1, Starter 2, Pro unlimited) [plan 8.2] | Most new value is placed by plan: discovery agent (Starter up to 100 devices, Pro all), contracts (Starter) and contracts/POs/maintenance (Pro), rules (Starter 3, Pro unlimited), scheduled reports (Starter), report builder, custom roles, IP allow-list (Pro), multi-company (Pro up to 5) [plan 8.2] | BI export (Pro), AI features (Free import mapping, Starter plain-language questions, Pro and Enterprise included), EU region and dedicated cell (Enterprise only) [plan 8.2]; after v3, separately priced modules (SAM Pro, FAM, CMMS) [plan 13] |

### 1.2 How the versions fit together

- **v1 proves the core loop: scan, assign, audit.** An organisation brings its spreadsheet or its Snipe-IT data in,
  prints labels, and from then on knows where every asset is and who has it, from the web and from a phone. It is
  open from day one: a full API and signed webhooks on every plan, including Free [plan 1, P3]. Everything else is
  deliberately left out "to prove the core loop" [plan 5.4].
- **v1.1 brings back the small things cut to make room** for the phone app and the (then planned) Self-hosted
  edition: automatic device sync from Microsoft and Google, Slack/Teams, import undo, a label designer, and a few
  more [D22, backlog 11]. They were chosen because they "lose the least customer value" [plan 5.4].
- **v2 automates and widens.** A discovery agent finds computers and their software, so licence compliance becomes
  possible; the phone works offline; contracts, maintenance schedules, kits, requests with approvals, rules and a
  report builder arrive; SAML/SCIM and SOC 2 make it ready for bigger buyers. Many v2 features are the "committed
  deferrals" of v1: a Should or Could in v1 and a Must in v2 [plan 5.2].
- **v3 adds depth and intelligence.** Discovery without an agent (network, cloud, SaaS), AI that answers questions
  and cleans names, connectors to IT service desks, work orders and purchase orders as Musts, and an EU region.
- **After v3**, adjacent disciplines become separately priced add-on modules, each only when paying customers ask:
  SAM Pro, then FAM, then CMMS; EAM only on an explicit decision to go upmarket; DAM never [plan 13, D21].

Each version reuses what the one before built. Examples from the plan: v2 rules reuse the event and webhook machinery
of v1 [plan 5.4]; v2 multi-company uses the `company_id` column that v1 already has [D6]; v2 compliance needs the v2
agent's software inventory [plan 5.4]; v3 SaaS discovery and reclamation build on v2 licence compliance; the v3 EU
region is a second "cell", which v1 prepared by mapping every organisation to a cell from day one [plan 6.1, D2].

### 1.3 Where v1 stands today (2026-12-07; see the note below for 2026-12-16)

| Milestone                                | What it delivers                                                                     | Status                                                                                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| **M1** Foundations                       | Organisations kept apart, sign-in, the asset register, the web app                   | ✅ accepted 2026-11-19 (0.1.0)                                                                                                        |
| **M2** Custody, labels, import           | Locations, people, check-out/in, labels, spreadsheet import, stock, loaners, repairs | ✅ every feature released (0.2.1-0.2.15); 👤 5 steps of your walk-through wait for a scanner, label stock and real files (F-02, F-09) |
| **M3** Phone app                         | Scan, custody, loans, repairs, stocktake on a phone                                  | 🟡 app built and released (0.3.1-0.3.6), web camera scanning released (0.3.7, in v0.5.1); store builds and device tests remain                   |
| **M4** Cloud beta                        | Our hosted service in India for 5-10 invited design partners                         | 🟡 9 of 25 stories built and released in v0.5.1 (operator console, Switch organisation, set-up guide, data export, the two database roles, upgrade safety, security review); the rest needs the cloud account and domain 👤                                                                                                   |
| **M5** Migration, licences, reports, API | Snipe-IT importer, licences, reports, webhooks, audit screen, complete API           | 🟡 licences released (v0.5.1); Snipe-IT importer (0.5.2) and reports (0.5.3) in progress                                                                                                                                    |
| **M6** Cloud launch                      | Billing, public sign-up, store apps, penetration test                                | ⏳                                                                                                                                    |

Story counts per milestone: M1 63 · M2 63 · M3 22 · M4 25 · M5 27 · M6 21 (plus 17 for the postponed Self-hosted
edition) [PLAN-OVERVIEW 1].

**Update 2026-12-16.** Since this table, v1 grew by plan decision 37 (2026-12-15, an international product): six
languages, prices per currency, billing details for any country, the organisation's country, week and financial year,
several payment providers and our own GST invoices (0.7.0-0.8.2). M5 is complete and most of M6's product work is
built; what remains of M6 is mostly the live Cloud service, monitoring, the external penetration test, SSO and the app
stores. Current details: [STATUS.md](STATUS.md). Moved from v2 into v1: V2-L6 (languages), the multi-currency part of
V2-E3, V2-E4 (straight-line depreciation, already a v1 Should) and the alerts of V2-E8.

---

## 2. v1 — the first version (milestones M1-M6)

### 2.1 Goal

Win the buyer who **"outgrew spreadsheets, outgrew Snipe-IT, or can't afford enterprise"** [plan 1]. The plan's
lead message (proposed after validation) is: **"outgrew spreadsheets or Snipe-IT: scan from a phone, no-ops hosting,
import in minutes, API on every tier"** [plan 1, val market]. "IT and physical assets in one tool" is a supporting
claim only, because buyers rarely asked for it in the desk research [plan 2.1, val market Q1].

The plan competes on three things [plan 1]:

1. **Time to value:** the first useful inventory in under a day; the target is 100 assets imported and labelled in
   under 30 minutes, with no consultant [P1].
2. **Mobile scanning that actually works:** a real phone app, not a web page on a phone [P5].
3. **Openness:** a full REST API and signed webhooks on every plan, including Free [P3].

Since 2026-12-02 **the hosted Cloud service is the product** [D29]: schools and small organisations "mostly do not
want to run servers" [plan 5.1]. The first real users come in the invite-only Cloud beta (M4); the public launch is
M6.

### 2.2 Who it is for

**Buyer** [plan 2.1]: a 50-1,000 person organisation, roughly 300-10,000 tracked assets, where one small IT or
operations team owns both IT assets and physical equipment. Typical buyers: IT managers and sysadmins at schools and
school districts, nonprofits, clinics and small hospital departments, professional-services firms, light
manufacturing and logistics, media/AV-heavy organisations, and tech companies with 100-500 laptops plus office
equipment.

**First reference vertical: schools (K-12)** [D1]. School IT needs Google Admin (ChromeOS) data, a loaner pool
(spare Chromebooks for the day) and a repair log [val market Q6]. That is why these three are v1 Musts. Timing note:
plan on 2028 school budgets, not 2027 [plan 2.3, 5.1].

**Who uses it day to day** (the built-in roles) [plan 5.3, 6.12]: the owner and administrators who set it up; asset
managers who buy, receive and retire; technicians and auditors who scan, hand out and count; viewers and employees
who receive assets. Users are unlimited on every plan, so receiving an asset never costs a seat [P2, D8].

**Not for (initially)** [plan 2.4]: heavy-industry asset management (EAM), large-enterprise software licensing,
organisations that want a full service desk, finance-deep buyers (FinOps, ERP), air-gapped sites, and government
buyers that require GovRAMP/FedRAMP.

The plan has no named personas. It uses the market's recurring complaints as the design brief (next section).

### 2.3 The problems v1 solves

The plan turns the market's complaint themes [matrix section 3] into product principles P1-P11 [plan 3]. After
validation, only pricing opacity (theme 2) and mobile (theme 8, Snipe-IT's beta app) have good evidence; import pain
(theme 5) and weak APIs (theme 7) are "assumed, untested" and checked in the Cloud beta [plan 3, val market].

| Problem (complaint theme)                                                           | Principle                                     | What v1 does about it                                                                                                         |
| ----------------------------------------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Complex, slow to set up; 5-7 month implementations (1); painful import (5, assumed) | **P1** time to first value in hours           | First-run set-up guide, CSV/Excel import with dry run, ready-made templates, the Google Admin template, the Snipe-IT importer |
| High and surprising cost; asset minimums and jumps (2, best supported)              | **P2** predictable pricing                    | Public prices, unlimited users, "no minimum band", "retired/disposed assets don't count"                                      |
| Weak or closed APIs (7, assumed)                                                    | **P3** open by default                        | Full REST API and signed webhooks on every plan; Google/Microsoft sign-in free                                                |
| Dated UI, too many clicks (4)                                                       | **P4** modern, low-click                      | Command palette, bulk actions, fast search, dark mode, accessibility checks, ready for translation                            |
| Mobile gaps; Snipe-IT's official app still beta (8, best supported)                 | **P5** mobile-first scanning                  | Native phone app for field work from day one                                                                                  |
| Rigid customisation (6)                                                             | **P6** configurable without consultants       | Custom fields per category, own status names, departments, locations                                                          |
| Weak reporting (3)                                                                  | **P7** reports non-technical people can build | Ten standard reports and export in v1; the no-SQL builder is v2                                                               |
| Permissions and audit gaps (12)                                                     | **P8** security is not an add-on              | Roles, site limits and an unchangeable audit log on every plan                                                                |
| Slow with large data (10)                                                           | **P9** fast at scale                          | Speed budgets checked automatically: 50,000-asset list p95 under 500 ms, search under 200 ms                                  |
| Scope sprawl                                                                        | **P10** do fewer things, correctly            | Each module has an "in / out" line; integrate with ITSM, ERP and MDM rather than rebuild them                                 |
| Upgrade pain, self-hosting burden, poor support (9, 13)                             | **P11** painless upgrades and support         | Cloud: no upgrades to do; support response per plan                                                                           |

### 2.4 What makes v1 different

From the plan's summary and the matrix [plan 1, 2.2; matrix 4; val competitor]:

| Competitor                                                                   | What it does well                                                                                                                 | Where it falls short (per the research)                                                                                                                     | What v1 offers instead                                                                                                                                                      |
| ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Snipe-IT** (free if self-hosted; hosted $39.99 / $99.99 / $249.99 a month) | Check-out, labels, API, webhooks, SSO/SCIM, many languages                                                                        | Dated UI and many clicks (4); official mobile app still beta (8); self-hosting and upgrade burden (9, 13); no discovery, work orders or contracts; no SOC 2 | A native phone app, no-ops hosting, a one-click Snipe-IT importer, SOC 2 (Type I at launch), support. The premium over hosted Snipe-IT must be earned by exactly these [D8] |
| **Asset Panda** (quote-only)                                                 | Physical assets and maintenance in one, photos, compliance badges; it **does** have a REST API and SAML (corrected by validation) | Cost is the most common complaint (2); mobile incomplete versus desktop (8); hard setup and data migration (1, 5); no software licences                     | Public prices with unlimited users, a complete phone app, import with dry run, licence seats (M5)                                                                           |
| **Lansweeper** (quote-only)                                                  | The best network discovery                                                                                                        | No mobile app or check-out found; custom reports need SQL (3); price rises with asset count and minimum bands (2)                                           | Check-out, loaners and phone scanning in v1; discovery in v2-v3; no minimum band                                                                                            |
| **Freshservice** (per IT agent per month)                                    | ITAM bundled into a service desk; SaaS management                                                                                 | ITAM and discovery only from the Growth plan ($49 per agent); add-ons add up (2); permission and audit-log gaps (12)                                        | Priced by active assets, not by agents; roles and an audit log on every plan; no service desk of our own, connectors instead [D12]                                          |

**The distinctive claim** after validation is **"full REST API + signed webhooks on every tier, including Free"**:
GoCodes charges $1,200 a year for its API, itemit GBP 699, and Sortly keeps it for Enterprise [D8, val competitor].
Price transparency and unlimited users are **not** claimed as differentiators any more: most small-business tools
publish prices and several offer unlimited users [D8].

### 2.5 How v1 is delivered

Six milestone slices, each ending in working, checkable software [D19]. The team is one founder plus Claude as
engineer and designer [D19]. **Cloud first** since 2026-12-02 [D29]:

1. **M1** foundations and the asset register.
2. **M2** custody, labels, import, stock, loaners, repairs.
3. **M3** the Expo phone app.
4. **M4** the **Cloud beta**: our hosted service in one India-region cell (AWS Mumbai unless you pick another
   provider, F-16), invite-only for 5-10 design partners, no billing and no public sign-up.
5. **M5** Snipe-IT importer, licences, reports, webhooks, audit screen, complete API, shipped to the beta.
6. **M6** the **Cloud launch**: billing, public sign-up, store apps, external penetration test, SAML/SCIM add-on.

**Never cut**, whatever happens: the database isolation rules and their tests, the audit log, the penetration test,
and backups with a tested restore [D22]. If a milestone overruns, the items in the cut order slip to v1.1 before the
next milestone starts; SAML/SCIM is the first Should allowed to slip [plan 5.4].

### 2.6 Every v1 feature

Grouped by area. Each feature says what it is, how a user meets it, its v1 priority, why it is in v1, and its status
today with the backlog stories.

#### A. Asset register

**A1. Asset records** — Must · ✅ 0.1.0 (`M1-REG-05`, `M1-WEB-08`)

- **What:** one record per tracked item: tag, serial number, name, model, status, location, purchase details,
  warranty end, custom fields, files.
- **How it works:** an asset manager opens Assets > New, picks the model (which fills the category), types the serial
  and saves; if a colleague edited the same asset in the meantime, the save is refused instead of overwriting.
- **Why v1:** the system of record for everything else; every competitor has it [matrix 1.1, table-stakes 10/10]. The
  model is generic on purpose, so it also covers non-IT equipment (tools, AV gear, furniture) [matrix 1.10, plan 5.2].

**A2. Categories** — Must · ✅ 0.1.0; accessory and consumable categories ✅ 0.2.14 (`M1-REG-01`, `M2-ACC-05`)

- **What:** kinds of items (Laptop, Projector, Toner), each with a tag prefix.
- **How it works:** an administrator creates "Chromebook" with the prefix CHR; new Chromebooks get tags CHR-00001,
  CHR-00002 and so on.
- **Why v1:** table-stakes [matrix 1.2].

**A3. Custom fields** — Must · ✅ 0.1.0 (`M1-REG-04`, `M1-WEB-05`)

- **What:** typed extra fields per category: text, number, date, list, multi-select, checkbox, link. Filterable,
  importable and in the API.
- **How it works:** add "Screen size" (number) and "Grade level" (list) to the Chromebook category; they appear on
  every Chromebook's form and as filters.
- **Why v1:** "rigid customisation" is complaint 6; P6 says no consultants and no per-field cost. The matrix
  under-counts it, but both strong small-business tools (SIT, AP) lead with it [matrix 1.3, plan appendix].

**A4. Makers and models** — Must (entered by hand in v1) · ✅ 0.1.0 (`M1-REG-02`, `M1-WEB-06`)

- **What:** a catalogue of manufacturers and models, with a picture and default fields per model.
- **How it works:** create "Lenovo 300e Gen 4" once; every new unit picks it and shows its picture.
- **Why v1:** differentiator [matrix 1.4]. v2 adds name suggestions (Should), v3 AI clean-up of names [plan 5.2].

**A5. Status labels** — Must · ✅ 0.1.0 (`M1-REG-03`)

- **What:** your own status names ("Spare", "With student", "Broken"), each mapped to a fixed meaning (ready,
  deployed, pending, not deployable, archived, lost).
- **How it works:** rename and colour statuses freely; reports and rules still know that "With student" means
  deployed.
- **Why v1:** lifecycle tracking is table-stakes [matrix 2.1]; configurable states are a differentiator [matrix 2.7].
  v1 has configurable labels on fixed state types; automatic actions on a status change are a v2 Should [plan 5.2].

**A6. Automatic asset tags** — Must · ✅ 0.1.0 (`M1-REG-06`)

- **What:** a tag pattern per organisation; tags are never reused.
- **How it works:** set "CHR-{00000}"; the next asset gets the next free number, also during an import.
- **Why v1:** in the v1 checklist ("asset tag auto-numbering with templates") [plan 5.3].

**A7. Clone, bulk edit, archive and restore** — Must · ✅ 0.1.0 (`M1-REG-09`, `M1-REG-10`)

- **What:** copy an asset; change, archive or restore up to 100 at once; archive is a soft delete with checks and
  undo.
- **How it works:** select 30 laptops in the list, Bulk edit > Department = Science; done in one step, each change in
  the audit log.
- **Why v1:** "saved views / filters, bulk edit" is a v1 Must [plan 5.2]; P4 asks for bulk actions everywhere.

**A8. Fast list, search and command palette** — Must · ✅ 0.1.0 (`M1-REG-07`, `M1-REG-08`, `M1-WEB-04`,
`M1-WEB-07`)

- **What:** a filtered, sortable asset list; search by name, tag or serial; Ctrl+K to jump anywhere.
- **How it works:** press Ctrl+K, type "300e", pick the model or an asset; a scanned tag finds its asset in a fraction
  of a second.
- **Why v1:** P4 (keyboard-first, search under 200 ms) and P9 (a 50,000-asset list under 500 ms at p95), checked
  every night on two organisations of 50,000 assets each [plan 3, `M1-CI-05`].

**A9. Saved views and CSV export** — Must · ✅ 0.2.2; sort by location, holder and due date (Should) ✅ 0.2.5
(`M2-REG-01`, `M2-REG-02`, `M2-REG-03`)

- **What:** save filters, columns and sorting, share them with the organisation; export any list to CSV.
- **How it works:** save "Overdue Chromebooks, Building A", share it; anyone opens it from the sidebar and exports
  it.
- **Why v1:** v1 checklist [plan 5.3]; export is table-stakes [matrix 9.5]; P7 "export everything".

**A10. Purchase details, warranty date and vendors** — Must · ✅ 0.1.0 (`M1-REG-05`, `M1-REG-11`)

- **What:** purchase date, cost (with currency), vendor, order number and warranty end on each asset; a simple list
  of suppliers and repair shops.
- **How it works:** record "Bought from ABC Systems, 12 Jan, Rs 44,000, warranty to 2028"; the vendor is picked from a
  list.
- **Why v1:** purchase cost is table-stakes [matrix 7.6]; vendor records and warranty fields are differentiators
  [matrix 7.4, 7.5]; Asset Panda has no vendor records [plan 4 M7]. Warranty **alerts** come with the licence alerts
  in M5 (see J2). Vendor contacts and documents are a v2 Should.

**A11. Files and photos** — Must · ✅ 0.2.1; deleted files leave storage ✅ 0.2.14 (`M2-FILE-01..05`, `M2-SEC-02`)

- **What:** photos and documents on assets, models, hand-overs and repairs; every upload virus-scanned before anyone
  can download it; thumbnails; location data stripped from photos on request; signed, expiring download links.
- **How it works:** drag an invoice PDF onto an asset; it shows "scanning", then becomes downloadable.
- **Why v1:** differentiator [matrix 1.9]; needed by the repair log, check-in photos and loaner evidence
  [backlog 12 item 7].

**A12. Departments** — Must (your request of 2026-11-24) · ✅ 0.2.4 (`M2-ORG-01`, `M2-ORG-02`)

- **What:** departments as a managed list (create, rename, archive, merge) instead of free text, on people and
  assets.
- **How it works:** Settings > Departments; pick "Science" on a person or in a bulk edit; filter the asset list by
  department.
- **Why v1:** you reported that free text causes mistakes. In the plan this is the "basic department tagging"
  (cost-centre / department field, a v1 Could; full cost centres are v2) [plan 4 M7, 5.2 row 7.3].

**A13. Straight-line depreciation** — Should · ⏳ M5 (`M5-RPT-04`)

- **What:** what an asset is worth today, from its cost and a lifetime per model or asset, with a depreciation report.
- **How it works:** set "36 months" on a laptop model; the asset page and the report show today's book value.
- **Why v1:** table-stakes [matrix 1.7]; a Should in v1 and a Must in v2; other methods are a v2 Should [plan 5.2].

**A14. Parent-child link (data only)** — Could · 🟡 the column exists, no screens (UI is v2)

- **What:** a "this asset belongs to that asset" link, such as a dock to a laptop.
- **How it works in v1:** nothing on screen. The database already has the column so v2 needs no data migration
  [plan 7.3 notes].
- **Why:** prepared now, built in v2 (Must) [plan 5.2].

**A15. Components and lease field** — Could · ⏳ no story

- **What:** parts inside an asset (RAM, disks) tracked by quantity; a lease end on an asset.
- **Status:** no milestone story; components are a v2 Must, lease tracking a v2 Should [plan 5.2].

#### B. Locations and people

**B1. Location tree** — Must · ✅ 0.2.1; editing explains every refusal ✅ 0.2.4 (`M2-LOC-01`, `M2-LOC-04`,
`M2-LOC-05`)

- **What:** site > building > room, up to ten levels, with addresses and asset counts.
- **How it works:** build "North School > Block B > Room 12"; moving Block B to another site moves everything inside.
- **Why v1:** the matrix shows locations as a differentiator only because research was thin; the plan treats them as
  basic [matrix 1.6, plan appendix].

**B2. Where an asset is, and moves** — Must · 🟡 0.2.1, bulk move 0.2.8 (`M2-LOC-02`; a default location per model or
category is not built)

- **What:** set and change an asset's place, one or many at once, with a history note; filter by a place including
  the rooms below.
- **How it works:** select 25 projectors, Move to "Hall", note "summer clean-up".

**B3. People, with or without a login** — Must · ✅ 0.2.1; link and unlink a login ✅ 0.2.5 (Should) (`M2-USR-01`,
`M2-USR-02`, `M2-USR-03`)

- **What:** staff, students and contractors who can hold assets. Most never sign in; a login can be linked to an
  existing person.
- **How it works:** import 600 students as people without logins; each can borrow a Chromebook.
- **Why v1:** unlimited users only works if receiving an asset needs no account [P2, plan 6.12].

**B4. Add and remove access** — Must · ✅ 0.2.7 (`M2-USR-04`)

- **What:** give a person another role for the whole organisation or for one site, or take it away; pending logins
  with resend and revoke.

**B5. Limit a person to a site** — Should · ✅ 0.2.6 (`M2-LOC-03`)

- **What:** a role can cover one location and everything under it; records outside look as if they do not exist.
- **How it works:** the North School technician sees only North School's assets, people and loans.
- **Why v1:** "location scoping" is a v1 Should [plan 5.3]; site-scoped access is a differentiator [matrix 12.4]; it
  answers the permission complaint (12). It is on Starter and above in the price plan [plan 8.2].

#### C. Lifecycle and custody

**C1. Check-out** — Must · ✅ 0.2.1; default return date (Should) ✅ 0.2.5 (`M2-LIFE-01`, `M2-LIFE-02`,
`M2-LIFE-07`, `M2-LIFE-09`)

- **What:** hand an asset to a person, a place or another asset, with a due date, a note and photos. One open
  hand-over per asset; two people can never check out the same asset (50 simultaneous attempts give exactly one
  success).
- **How it works:** from the asset page, the list (many at once) or the person page: Check out > pick "Asha Rao" >
  due Friday > Save.
- **Why v1:** "core to our wedge"; only SIT and AP have it among small-business tools [matrix 2.3, plan 5.2].

**C2. Check-in** — Must · ✅ 0.2.1 (`M2-LIFE-03`)

- **What:** take an asset back with its condition (good, fair, poor, damaged), photos, a new status and place.
- **How it works:** scan the returned laptop, choose "damaged", take a photo, set status "Broken"; a repair can be
  opened from there.

**C3. Transfer** — Must · ✅ 0.2.1 (`M2-LIFE-04`)

- **What:** move an asset from one holder to another in one step.
- **Why v1:** assignment and transfers are table-stakes [matrix 2.4].

**C4. Undo for 10 seconds** — Could · ✅ 0.2.5 (`M2-UX-02`)

- **What:** after a check-out, check-in or transfer, the message offers Undo for 10 seconds.

**C5. Full history (chain of custody)** — Must · 🟡 0.2.1 (`M2-LIFE-06`; file uploads are not yet written into the
history)

- **What:** a timeline per asset and per person: who had it, when, what changed.
- **How it works:** open a laptop's History tab: bought, checked out to Asha, returned damaged, repaired, checked
  out to Ben.
- **Why v1:** table-stakes [matrix 2.2]. It is built from the same events as the audit log, but shown for people, not
  auditors [plan 6.10].

**C6. Dispose, lost and found** — Must · ✅ 0.2.1, screens and bulk dispose 0.2.8 (`M2-LIFE-05`)

- **What:** retire an asset with a reason and a date; mark it lost; mark it found.
- **Why v1:** v1 is "status + reason + date"; a disposal workflow with a certificate is a v2 Should [plan 5.2,
  matrix 2.8]. Retired and disposed assets stop counting towards the price plan [D8].

**C7. Stocktake (physical audit)** — Must · ✅ 0.3.5 (`M3-STK-01`, `M3-STK-02`, `M3-STK-03`)

- **What:** count a place, a saved filter or a category by scanning; found, missing, unexpected, unknown; several
  people at once, never counted twice; finish by marking the missing as lost or moving the misplaced; a variance CSV.
- **How it works:** start "Room 12 count" on the web, two technicians scan with phones ("34 of 55 found"), the
  manager settles the differences and exports them.
- **Why v1:** table-stakes [matrix 2.6]; a Must in the v1 checklist [plan 5.3]. Placed in M3 because phone scanning is
  its main use [backlog 12 item 6].

**C8. End-user acceptance** — Should · ⏳ no story (parked in v1.1 by the backlog)

- **What:** the person receiving an asset confirms they got it.
- **Status:** the plan lists it as a v1 Should [plan 5.3] and a v2 Must with e-signature [plan 5.2]; no milestone has
  a story, so the backlog parks it in v1.1 [backlog 11]. See section 3.

#### D. Labels and scanning

**D1. Scan codes and the label link** — Must · ✅ 0.2.1 (`M2-TAG-01`)

- **What:** every asset gets a private, unguessable code; the QR label holds `<your address>/s/<code>`. Scanning it
  opens the asset for someone allowed to see it; a stranger learns nothing.
- **Why v1:** QR and barcodes are table-stakes [matrix 4.1, 4.2]. The label address must be final before the Cloud beta,
  because it is printed [D29, F-03].

**D2. PDF label sheets** — Must · ✅ 0.2.2 (`M2-TAG-02`, `M2-TAG-03`); print-and-scan calibration ⏳ 👤
(`M2-TAG-04`, F-02)

- **What:** QR and Code128 labels on six fixed sheet layouts, made in the background (500 labels in about 2 seconds),
  starting at any position of a half-used sheet.
- **How it works:** select the 40 new Chromebooks, Print labels > "Avery 30 per sheet" > start at label 7 > Open PDF.
- **Why v1:** label printing is a differentiator [matrix 4.4]. Only fixed templates in v1: the template editor moved
  to v1.1 [D22]; thermal printers are a v2 Should.

**D3. USB scanner and typed tags** — Must · 🟡 0.2.1 (`M2-LIFE-08`; 👤 a test with your real scanner, F-02)

- **What:** a USB or Bluetooth "keyboard" barcode scanner, or typing, finds an asset from anywhere in the web app;
  after a scan the cursor stays in the scan box for the next one.
- **Why v1:** the web app's scanning Must; field scanning is in the phone app [plan 5.2, 6.5].

**D4. Camera scanning in the web app** — Should · ✅ released in 0.5.1 (built as 0.3.7) (`M3-WEB-01`)

- **What:** "Scan with camera" in the scan panel, stocktake counting and the loan desk; reads QR, Code128,
  DataMatrix, Code39 and EAN-13 with a laptop webcam or a tablet or phone browser; a fallback reader for iPhone Safari.
- **How it works:** at the loan desk, hold the badge and then each Chromebook up to the laptop's camera.
- **Why v1:** promoted from Could to Should after validation, as a fallback if app-store review slips and so the beta
  can compare phone-app and web scanning [plan 5.4, val market]. It also records scan timings for that comparison.

**D5. Responsive web app** — Must · ✅ 0.1.0 (`M1-WEB-01`, `M1-WEB-02`)

- **What:** the web app works on desktop, tablet and phone screens.
- **Why v1:** v1 checklist "fully responsive web UI" [plan 5.3]; differentiator [matrix 4.10].

**D6. Installable web app (PWA)** — Could · ⏳ parked in v1.1 [backlog 11]

- **What:** install the web app like an app. Needs a spike of the service-worker library against the static web
  build first [plan 5.4].

#### E. The phone app

The phone app (Expo / React Native, iPhone and Android) is for technicians and field work; administration stays on
the web [D10, plan 6.5]. It is "online-first": if the network drops, an action is kept and sent exactly once later.
Full offline work is v2 [plan 5.4].

**Why a phone app in v1** [D10, plan 6.5]: native camera scanning is more reliable than a browser (iPhone Safari
still lacks the browser barcode reader); it avoids the limits of web apps on iPhones; it opens the door to Bluetooth
printers, NFC/RFID and push; and it answers complaint 8 ("mobile incomplete versus desktop"). A native app is
table-stakes in the matrix [matrix 4.5]. Cost: about one extra team-month (historical sizing).

**E1. App foundation, connection and sign-in** — Must · ✅ 0.3.1 with gaps 🟡 (`M3-MOB-01`, `M3-MOB-03`,
`M3-MOB-04`, `M3-MOB-05`, `M3-AUTH-01`)

- **What:** the app, light and dark; connect to a server by address or by the setup QR in Settings > Organisation;
  sign in with email, password and the 6-digit code; short-lived tokens kept in the phone's secure store; phones
  listed with the browser sessions and can be signed out from the web.
- **Gaps:** an address preset by device management (MDM) and Face ID / fingerprint unlock need a store build.
- **Why v1:** one store app serves every server; MDM can preset the address [D28].

**E2. Camera scanning and the asset card** — Must · ✅ 0.3.2 (`M3-SCAN-01`, `M3-SCAN-02`)

- **What:** reads QR, Code128, DataMatrix (and Code39, EAN-13), with torch, vibration, continuous mode and "enter tag
  manually"; the card shows picture, status, holder, place and the actions your role allows. An unknown or foreign
  label reveals nothing.

**E3. Check-out, check-in and transfer with photos** — Must · ✅ 0.3.3 (`M3-FLOW-01`, `M3-FLOW-02`)

- **What:** the web's rules on the phone, with conflicts explained; take or pick a photo, shrunk on the phone and
  uploaded with progress.
- **Why v1:** photo capture on mobile is a v1 Must [plan 5.2, matrix 4.9].

**E4. Retry queue** — Must · ✅ 0.3.3 (`M3-FLOW-03`)

- **What:** an action that got no answer is kept and sent again exactly once when the network is back.
- **How it works:** check in a laptop in a basement with no signal; the app shows it waiting; upstairs it goes
  through, once.
- **Why v1:** the v1 answer to poor signal; full offline mode is a v2 Must [plan 5.4].

**E5. Loans, repairs and quick-create on the phone** — Must · ✅ 0.3.4 (`M3-FLOW-04`, `M3-FLOW-05`, `M3-FLOW-06`)

- **What:** scan a badge then devices to lend, scan to return, overdue badges; log and close a repair from a scan with
  cost and photos; asset managers create an asset from an unknown scan (category, model, place, name, photo).

**E6. Stocktake on the phone** — Must · ✅ 0.3.5 (`M3-STK-02`) — see C7.

**E7. The app redesigned** — your design · ✅ 0.3.6 (ED-55)

- **What:** five tabs (Home, Assets, a raised Scan button, Loaners, Me), an Assets list, Home counts and a 12-week
  trend, System / Light / Dark and eight accent colours. 👤 your look-and-feel sign-off comes with the field test.

**E8. The app connects to the Cloud by default** — Must · ⏳ M4 (`M4-CLD-02`)

- **What:** beta and store builds point at our service; another server becomes an "Advanced" step [D29, plan 6.5].

Push notifications and the store work are in area R.

#### F. Import and migration

**F1. Spreadsheet import with dry run** — Must · ✅ 0.2.5; Excel "Unicode text" and .tsv ✅ 0.2.10; price-column
currency ✅ 0.2.11 (`M2-IMP-01..05`, `M2-IMP-08`, `M2-IMP-10`)

- **What:** CSV and Excel files in any common encoding and separator, up to 100,000 rows; suggested column matches and
  value matching (statuses, models, places), saved mappings; a compulsory dry run that checks every row with the app's
  own rules and changes nothing; an error report to fix and re-upload; a commit in batches that never overwrites a
  record changed since the dry run and keeps the old values for a later undo; de-duplication on serial and tag;
  "print labels for the new assets" at the end.
- **How it works:** upload "assets 2026.xlsx", accept the suggested matches ("Bought From" is the vendor), run the dry
  run ("3 rows would fail: unknown model"), fix, commit, print labels.
- **Why v1:** P1 and the onboarding gap [matrix gap 4]; import pain is assumed but treated as a flagship feature
  [risk 9]. Undo moved to v1.1 [D22]. AI-suggested matching is a v1 Could (not built; the suggestions today are
  rule-based).

**F2. Ready-made templates** — Must · ✅ 0.2.5 (`M2-IMP-07`)

- **What:** downloadable sheets with examples for assets, people, locations and departments.

**F3. Google Admin ChromeOS template** — Must · 🟡 0.2.5 (`M2-IMP-06`; 👤 still to try with a real export, F-09)

- **What:** one click maps a Google Admin device export (serial, asset ID, user, org unit, status); the org unit
  becomes the department and disabled devices become Retired.
- **Why v1:** schools need Google Admin data [D1, val market Q6]; automatic Google sync is v1.1.

**F4. Messy-file tests and the real-data trial** — Must · 🟡 0.2.8 (`M2-IMP-09`; 👤 your real file, F-09)

- **What:** 19 messy test files pass automatically; the trial with a real file is yours.

**F5. Snipe-IT importer** — Must · ⏳ M5 (`M5-SNIPE-01..05`)

- **What:** enter a Snipe-IT address and API key; bring over fields, statuses, suppliers, companies, categories,
  makers, models, places, people, assets, accessories, consumables, licences, repairs and files, with counts per kind;
  optional history last (about 42 minutes for 5,000 assets at Snipe-IT's 120 requests a minute); resumable after a
  restart; the key stored encrypted and never shown again. ChromeOS devices loaded by the google2snipe tool come too.
- **How it works:** Import > From Snipe-IT > address + key > Test > choose what to bring > preview > progress bar >
  the counts match.
- **Why v1:** "the primary acquisition lever" [plan 10 item 1]; Snipe-IT's API is documented and the importer was
  confirmed feasible [val competitor s1a]. No Snipe-IT code may be reused (it is AGPL) [plan 5.3].

#### G. Stock (accessories, consumables, models)

**G1. Accessories** — Must · ✅ 0.2.2 (`M2-ACC-01`, `M2-ACC-04`)

- **What:** items counted by quantity that are lent and returned: cables, docks, mice; partial returns.

**G2. Consumables and low-stock alerts** — Must · ✅ 0.2.2 (`M2-ACC-02`, `M2-ACC-03`, `M2-ACC-05`)

- **What:** items that get used up (toner, batteries): receive, use, return, count, a stock ledger; a message once
  when an item drops below its minimum.
- **Why v1:** table-stakes [matrix 1.8]; Snipe-IT's split of individual assets and quantities [plan 7.2]. Quantities
  never count towards the price plan [plan 8.1].

**G3. Model stock and receiving** — Must · ✅ 0.2.12 (`M2-REG-04`)

- **What:** units of each model by state, a minimum per model with a "Low model stock" alert, and receiving a delivery
  by typing or scanning serial numbers, then printing its labels.
- **How it works:** a box of 30 Chromebooks arrives: Stock > Models > Receive > scan 30 serials > Print labels.

#### H. Loaners

**H1. Loaner pools and the loan desk** — Must · ✅ 0.2.5; on the phone ✅ 0.3.4 (`M2-LOAN-01`, `M2-LOAN-02`,
`M2-LOAN-04`, `M3-FLOW-04`)

- **What:** a pool of spare devices with a loan length, a maximum per pool and a limit per person; the desk: scan a
  badge, scan devices, done; return many by scanning; "lend the next available device"; a device in repair or broken
  is refused by name; a dashboard per pool (available, on loan, overdue, due today).
- **How it works:** a student forgot her Chromebook: scan her badge, press "Lend next available", hand over CHR-00412,
  due back at 15:30.
- **Why v1:** promoted from Could to **Must** for the K-12 loaner workflow [D1, val market Q6]; built with the existing
  asset and hand-over tables, no new kind of record [plan 5.3, 7.3].

**H2. Overdue and due-soon alerts** — Must · ✅ 0.2.5 (`M2-LOAN-03`)

- **What:** daily reminders to the borrower and the pool's managers, with how to reach overdue borrowers.

#### I. Repairs

**I1. Repair log** — Must · ✅ 0.2.2; on the phone ✅ 0.3.4 (`M2-MNT-01`, `M2-MNT-02`, `M3-FLOW-05`)

- **What:** open, update, complete or cancel a repair with vendor, cost, notes and files; the asset shows "not
  deployable" until it is closed; a Repairs tab with the cost total per asset; an open-repairs list.
- **How it works:** a cracked screen: Log repair > vendor "ABC Systems" > Rs 3,500 > photo; closing it returns the
  laptop to ready.
- **Why v1:** promoted from Should to **Must** for school repair workflows [D1]; districts track repair costs in
  spreadsheets today [val market Q6]. It is the "light maintenance" of v1; schedules and inspections are v2 [D11].

#### J. Software licences

**J1. Licence records and seats** — Must · ✅ 0.5.1 (`M5-LIC-01`, `M5-LIC-02`, `M5-LIC-04`)

- **What:** product, vendor, key (stored encrypted; showing it is recorded), seats, purchase, expiry, notes; give a
  seat to a person or an asset, never more than you own; filters for "expiring" and "over-assigned"; CSV import.
- **How it works:** add "Adobe CC, 25 seats, expires 31 March"; assign seats to the design team.
- **Why v1:** table-stakes [matrix 5.1, 5.2]; Asset Panda has no licences at all [plan 1]. The Free plan allows up to
  25 licences [plan 8.2]. Seats are assigned by hand in v1; "installed versus owned" needs the v2 agent.
- **On the phone (0.5.1):** a scanned asset's card and a person show the licences they hold; Add licence and Free seat
  for those who manage licences. Noted, on request: a read-only licence list on the phone (`M5-LIC-05`) and Show key
  on the phone (`M5-LIC-06`, held back: a key on a phone screen leaks more easily; founder decision 2026-12-07).

**J2. Expiry, renewal and warranty alerts** — Must · ✅ 0.5.1 (`M5-LIC-03`)

- **What:** warnings at 60, 30 and 7 days before a licence expires (adjustable); the same mechanism warns before an
  asset's warranty ends.
- **Why v1:** table-stakes [matrix 5.4]. Note: the plan puts warranty alerts in v2 [plan 5.2 row 7.5]; the backlog
  brings them into M5 (section 8.2 below).

#### K. Reports and dashboard

**K1. Dashboard** — Must (fixed widgets) · 🟡 the fixed dashboard ✅ 0.2.3, console style 0.2.7; the fuller one ⏳ M5
(`M5-RPT-03`)

- **What today:** five tiles (Ready, Assigned, Not deployable, Overdue and more), an "Assets by status" chart, a
  utilisation meter, "needs attention" panels; each tile opens the filtered list.
- **M5 adds:** counts by category and place, expiring items, recent activity, low stock; respects roles and site
  limits.
- **Why v1:** treated as basic although the matrix shows it as a differentiator [matrix 9.3, plan appendix].
  Configurable dashboards are a v2 Should.

**K2. Ten standard reports** — Must · ⏳ M5 (`M5-RPT-01`, `M5-RPT-02`)

- **What:** inventory, by location, by holder, age, warranty expiry, licence expiry, check-out history, stocktake
  differences, cost summary, loaners and overdue; pick, filter, choose columns, export.
- **Why v1:** table-stakes [matrix 9.1]; complaint 3. The no-SQL builder is v2.

**K3. Export to CSV and Excel** — Must · 🟡 CSV ✅ 0.2.2 (`M2-REG-02`); Excel with the reports ⏳ M5

- PDF export is a v2 Should [plan 5.2].

**K4. Compliance and audit reports** — Could · ⏳ no story (a v2 Must) [plan 5.2 row 9.8]

#### L. Notifications

**L1. Notifications by email and in the app** — Must · ✅ 0.2.2 (`M2-NOT-01`, `M2-NOT-02`)

- **What:** the bell, email, your own preferences, administrator rules, a daily digest instead of 50 separate emails.
  A delivery log exists in the API but has no screen yet.
- **How it works:** the toner drops below 5; the stock manager gets one bell message and one line in the morning
  digest.
- **Why v1:** table-stakes [matrix 9.6]; the plan's notification design [plan 6.9].

**L2. Slack and Microsoft Teams** — Should · moved to **v1.1** [D22] (section 3)

Push notifications on the phone are R3.

#### M. Integrations, webhooks and API

**M1. The REST API and its description** — Must · 🟡 the API exists since 0.1.0; completeness ⏳ M5 (`M1-PLAT-02`,
`M1-PLAT-03`, `M5-API-03`, `M5-API-05`)

- **What:** every screen action has a documented REST call (OpenAPI 3.1): clear errors, paging, filters, "someone else
  changed this" protection and safe retries (idempotency keys). An automatic check proves every screen action has an
  API call; conformance tests check every resource follows the same rules.
- **How it works:** a school's script pulls overdue loans every night and emails the heads of year.
- **Why v1:** P3 and the distinctive claim "full API on every tier, including Free" [D8]. Idempotency and "changed
  since" protection were pulled into M1 because the phone's retry queue needs them [backlog 12 item 8].

**M2. API keys and rate limits** — Must · 🟡 keys can be made through the API today; screens, tracking and limits ⏳
M5 (`M5-API-01`, `M5-API-02`)

- **What:** keys limited to chosen actions, with expiry, shown once, revocable, with a last-used date; requests per
  minute by plan: Free 60, Starter 120, Pro 600, Enterprise custom.
- **Why v1:** Free gets real access; Starter matches Snipe-IT hosted Basic (120) [plan 6.11].

**M3. Signed webhooks** — Must · ⏳ M5 (`M5-HOOK-01`, `M5-HOOK-02`, `M5-HOOK-03`)

- **What:** choose which events go where (asset changed, checked out, licence expiring, stocktake done, loan
  overdue); each message is signed; failures are retried for about a day; dangerous addresses are blocked; a delivery
  log with replay; change the signing key safely.
- **How it works:** a help-desk tool receives "asset.checked_out" and adds the laptop to the person's profile.
- **Why v1:** only Snipe-IT evidences webhooks [matrix 11.2, gap 5]; P3. A v2 rules engine reuses this machinery
  [plan 5.4].

**M4. Developer docs and a TypeScript client** — Must · ⏳ M5 (`M5-API-04`)

- **What:** examples for every call, guides, webhook samples, a published docs site, a generated TypeScript client.
  Generated TypeScript/Python libraries are a v1 Could; a PowerShell module is a v2 Should [plan 5.2 row 11.9].

**M5. Device-management sync (Intune, Google Admin)** — Should · moved to **v1.1** [D22, D1] (section 3)

#### N. Security, sign-in and admin

**N1. Organisations kept apart by the database** — Must, never cut · ✅ 0.1.0, extended in M2 and M5
(`M1-TEN-01..09`, `M2-SEC-01`; `M5-API-06` ⏳; on the real servers `M6-SEC-01` ⏳ M4)

- **What:** every customer table carries the organisation and the database itself refuses other organisations' rows;
  tests try to reach organisation B's data from organisation A on every route, directly and through the connection
  pooler, with a check that a leak would be caught.
- **Why v1:** a cross-organisation leak is "existential" [risk 3]; the design decision is D2; the desk spike found two
  traps and the fixes are in [val spike].

**N2. Email and password sign-in, sessions, invitations** — Must · ✅ 0.1.0 (`M1-AUTH-02`, `M1-AUTH-03`,
`M1-AUTH-05`, `M1-AUTH-06`, `M1-AUTH-08`)

- **What:** strong password storage, breached passwords refused, lockout after repeated failures, idle time-out, a
  list of your sessions, invitations by email, a password reset that never reveals whether an account exists.

**N3. Two-step verification** — Must · ✅ 0.1.0; policy shown 0.2.2 (`M1-AUTH-04`, `M2-AUTH-01`)

- **What:** 6-digit codes from an authenticator app plus ten recovery codes; an organisation can require it.
- **Passkeys** (optional in the plan) were deferred to v1.1 [backlog 11, 12 item 4].

**N4. Roles and permissions** — Must · ✅ 0.1.0 (`M1-AUTH-01`, `M1-AUTH-07`)

- **What:** five built-in roles: Administrator, Asset manager, Technician, Auditor, Viewer; user management (invite,
  change role, disable, reset two-step, end sessions).
- **Why v1:** table-stakes [matrix 12.1]; P8. Custom roles are v2 (Pro) [plan 6.12]. "Role-restricted status changes"
  are handled by role permissions in v1 (Should) and get their own rules in v2 [plan 5.2 row 10.7].

**N5. Audit log** — Must · recording ✅ 0.1.0 (`M1-PLAT-04`); screen and export ⏳ M5 (`M5-AUD-01`); retention per
plan ⏳ M5 (`M5-AUD-02`)

- **What:** every change written down in the same transaction: who (person, API key, integration, system), what,
  when, before and after, internet address; nobody can edit or delete it. The M5 screen filters by person, record,
  action and date and exports. Kept 30 days on Free, 1 year Starter, 3 years Pro, custom Enterprise.
- **Why v1:** table-stakes [matrix 12.2]; complaint 12 (Freshservice reviewers report missing audit logs); never cut
  [D22].

**N6. Google and Microsoft sign-in** — Must · ⏳ M6 (`M4-SHA-01`; pulled into the beta if a partner needs it)

- **What:** sign in with a Google or Microsoft account, on the web and the phone, free on every plan.
- **Why v1:** P3 and D7: OIDC login is free everywhere; only SAML/SCIM cost extra.

**N7. SAML single sign-on** — Should (first to slip to v1.1) · ⏳ M6 (`M6-SSO-01`, `M6-SSO-03`; 👤 SSO vendor,
F-18)

- **What:** company sign-in through Entra ID, Google Workspace or Okta via a bought SSO service; step-by-step set-up
  with a test sign-in; "enforce SSO" for the organisation.
- **Price:** a paid add-on on Pro (proposed $199 a month per connection), included in Enterprise [D7].
- **Why:** table-stakes [matrix 11.3]; the vendor charges about $125 a month per connection, so a flat Pro price would
  lose money [val technical 15].

**N8. SCIM directory sync** — Could in M6 · ⏳ (`M6-SSO-02`)

- **What:** people added and removed automatically from the company directory; removed people lose their sessions at
  once. Proposed $299 a month for SAML + SCIM on Pro [D7]. The plan makes SCIM a v2 Must [plan 5.2].

**N9. Encryption and secrets** — Must · ✅ 0.1.0 (`M1-PLAT-08`); cloud key service ⏳ M4 (`M6-INF-05`)

- **What:** secrets (two-step seeds, integration keys, licence keys, webhook secrets) stored encrypted with envelope
  encryption; passwords hashed; API keys stored hashed; HTTPS everywhere [plan 9].

**N10. Sign-in on its own database account** — Must · ✅ 0.5.1 (built as 0.4.0) (`M4-DB-01`)

- **What:** passwords, sessions and tokens are out of reach of every other query; the sign-in account cannot read
  customer data.

**N11. Security review, penetration test, attack scans** — Must · ⏳ (`M4-SHA-04` in M4; `M6-SEC-02`, `M6-SEC-03`
in M6; 👤 F-21, F-29)

- **What:** a structured internal review before real users; an outside firm attacks a test copy, isolation first,
  every serious finding fixed; nightly automatic attack scans and a web firewall at the front door.
- **Why v1:** the external penetration test is never cut [D22] and an exit criterion [plan 5.1].

**N12. Compliance pack and SOC 2 Type I** — Must (Type I is a v1 Should "in progress" in the feature table) · ⏳
(`M6-SEC-04`, in M4; 👤 F-20)

- **What:** trust page, DPA, list of subprocessors, incident plan; a compliance-automation platform from the start;
  SOC 2 Type I when the Cloud is launch-ready (M6), then the Type II observation window [D15, plan 9].
- **Why v1:** only Asset Panda claims compliance badges; Snipe-IT shows none [matrix 12.5].

**N13. Support console with the customer's permission** — Must · ⏳ M6 (`M6-TOPS-04`)

- **What:** our staff can look inside an organisation only with its permission, for a limited time, fully recorded.

#### O. Organisations, onboarding and data

**O1. Operator console** — Must · ✅ 0.5.1 (built as 0.4.0) (`M4-TOPS-01`)

- **What:** our own sign-in at `/operator` (code every time; accounts made only from the command line); the list of
  organisations with counts only (no customer data); create an organisation and invite its owner; resend, suspend,
  reactivate; an operator audit log.
- **How it works:** a design partner signs; you create "Green Valley School", type the IT head's email; she gets the
  invitation.
- **Why v1:** the Cloud beta onboards invited organisations before public sign-up exists [D29].
- **After the launch:** it stays permanently: self-service for the many, hands-on for the few big ones [D31]. The
  operator sets up Enterprise and invoiced customers, creates an organisation by hand for a special case [D30] and handles
  suspensions and deletions; plans set by hand come with billing (Q4).

**O2. First-run set-up guide** — Must · ✅ 0.5.1 (built as 0.4.0) (`M4-TOPS-03`)

- **What:** the invited owner's first sign-in opens five skippable steps: name, currency, invite the team, import,
  print labels. First asset, 100 assets and first label are recorded for the beta measures.
- **Why v1:** P1 time to value; the activation metric "100 assets or first stocktake within 7 days" [plan 10 item 10].

**O3. Switch organisation** — Must · ✅ 0.5.1 (built as 0.4.0) (`M4-TOPS-02`)

- **What:** one email in several organisations switches from the web's user menu or the phone's Me tab; nothing of the
  old organisation stays behind.
- **How it works:** an IT contractor who looks after three schools switches between them without signing out.

**O4. Public sign-up, one Free organisation per person** — Must · ⏳ M6 (`M6-TOPS-01`)

- **What:** anyone creates an organisation, with email verification and bot protection; a verified email may create
  one Free organisation; another needs a paid plan (a special case: we create it in the operator console); invitations
  are never limited; the sign-up funnel is measured.
- **Why v1:** product-led growth [plan 10 item 2]; D30 stops people stacking Free organisations to get around the
  250-asset limit.

**O5. Quotas and noisy neighbours** — Must · ⏳ M6 (`M6-TOPS-03`)

- **What:** limits per plan on jobs, imports, exports and storage; a daily limit on organisations created per email
  and per internet address [plan 6.1, D30].

**O6. Organisation lifecycle** — Must · ⏳ M4 (`M6-TOPS-02`; suspend and reactivate already work in the console)

- **What:** suspend, cancel, a waiting period, then a full scheduled delete; single-organisation restore on request.

**O7. Full data export** — Must · ✅ 0.5.1 (built as 0.4.0) (`M4-SHA-02`)

- **What:** Settings > Data export: one zip with every record (CSV and JSON), the original files, and import files
  that load into a new organisation; a notification and email when ready; deleted after 7 days.
- **Why v1:** differentiator [matrix 12.9]; builds trust ("make migration trivial in both directions") [risk 2]; how
  support answers a data-access request under the DPDP Act.

**O8. Retention, offboarding purge, erasure of a person** — Must · ✅ 0.5.1 (built as 0.4.0) (`M4-DB-02`; run from the command line,
no console button yet)

- **What:** old audit history dropped after 36 months (asset history after 84); a departed organisation deleted
  completely; one person erased on request; everything recorded.
- **Why v1:** India's DPDP Act [risk 31].

**O9. Data protection (India DPDP Act) and legal documents** — Must · ⏳ M4 (`M4-CLD-03`; 👤 F-11, F-31)

- **What:** privacy notice, terms and DPA published and linked; a grievance contact; a rehearsed breach plan; erasure
  and offboarding working end to end; retention periods written down.
- **Why v1:** the Cloud beta holds real personal data in India from M4 [D29, risk 31].

#### P. Cloud operations

**P1. The engine underneath** — Must · ✅ 0.1.0 (`M1-PLAT-01`, `M1-PLAT-05..07`, `M1-PLAT-09`, `M1-OPS-01`)

- **What:** the API server; changes and their events saved together so nothing is lost; background jobs (labels,
  exports, mail); worker and scheduler; email; structured logs with secrets hidden; health checks.

**P2. Automatic checks on every change** — Must · ✅ 0.1.0, extended in M2 (`M1-CI-01..05`, `M2-OPS-01`; full-model
speed check `M5-QA-01` ⏳)

- **What:** lint, types, tests on two database versions (direct and through the pooler), security scanning, image
  build, nightly speed budgets.

**P3. Cloud servers in India** — Must · ⏳ M4 (`M6-INF-01..05`; 👤 F-16, F-19)

- **What:** the cloud network, keys and storage written as code, in Mumbai unless you pick another provider; the
  managed database with point-in-time backups behind the pooler; API, workers and virus scanner in the cloud; the web
  app served worldwide; a delivery pipeline (build, scan, try on a test copy, promote with your approval); real key
  storage, email and file storage.
- **Why v1:** Cloud first [D29]; managed services only, so one person can run it [risk 28].

**P4. Production settings** — Must · ⏳ M4 (`M4-CLD-01`; 👤 final domain F-03, email F-19)

- **What:** HTTPS only, secure cookies, real email, the final web address (printed on every label), the real visitor
  address behind the front door.

**P5. Monitoring, alerts, runbooks, status page** — Must · ⏳ M4 (`M6-MON-01`, `M6-MON-02`; 👤 F-22)

- **What:** dashboards for speed and errors on server, web and phone; problems page your phone; written steps for the
  ten most likely incidents; a public status page (may wait for M6).

**P6. Backups and a timed restore drill** — Must, never cut · ⏳ M4 (`M6-MON-03`)

- **What:** daily copies kept 35 days, a copy in a second region, a real timed restore. Targets: at most 15 minutes
  of data lost, back within 4 hours [plan 9]. A restore of one organisation relies on its export and is slower
  [plan 6.1].

**P7. Safe upgrades** — Must · ⏳ M4 (`M4-REL-03`)

- **What:** database changes are checked so a new version deploys without downtime (expand/contract) [plan 6.13].

**P8. Load test and cost model** — Must · ⏳ M6 (`M6-MON-04`)

- **What:** simulate 500 organisations and 2 million assets; measure cost per 1,000 assets for the 75-80% gross
  margin target [plan 8.2].

**P9. Support process and the design-partner kit** — Must · ⏳ M4 (`M6-GTM-02`, `M4-SHA-05`; 👤 F-10, F-11, F-27)

- **What:** a support inbox and response targets; a partner agreement, a guided first call, a feedback channel,
  weekly check-ins, and the keep/kill measures of D20.

#### Q. Billing and plans

**Q1. Checkout and the customer portal** — Must · ⏳ M6 (`M6-BILL-01`; 👤 Stripe, Razorpay or both, F-17)

- **What:** the four plans in the payment provider, checkout and a customer portal.

**Q2. Plan limits and the active-asset meter** — Must · ⏳ M6 (`M6-BILL-02`, `M6-BILL-04`)

- **What:** counts active assets (retired and disposed never count) and enforces the Free limit clearly; the same
  feature rules tested for paid plans and a future self-hosted licence.

**Q3. Upgrades, failed payments and tax** — Must · ⏳ M6 (`M6-BILL-03`)

- **What:** change plans with fair pro-rating, grace on failed payments, invoices, GST; tests prove "no minimum band"
  and "retired assets don't count".

**Q4. Plans set by hand for invoiced customers** — Must · ⏳ M6 (`M6-BILL-05`, decision 31 of 2026-12-07)

- **What:** in the operator console a **Plan** action per organisation sets the plan, how it is paid (card or invoiced
  by us), limit overrides and add-ons (e.g. more assets, SAML), contract start and end dates with a reminder, and a
  note (invoice or PO number); every change is audited.
- **How it works:** a school district signs a yearly agreement and pays by bank transfer; you set "Enterprise,
  invoiced, 5,000 assets, SAML, 1 Apr 2027 to 31 Mar 2028"; their billing page says the plan is managed by their
  account manager, with no card form; without renewal they fall back to the Free limits after a grace period.
- **Why v1:** bigger customers buy by quote, agreement and invoice, not by card; without this they would have no way
  in after the launch [D31]. The product does not create invoices (the accounting tool or the payment provider does).

#### R. The apps in the stores

**R1. Store test builds and device tests** — Must · ⏳ M3 (`M3-MOB-02`, `M3-QA-01`, `M3-QA-04`; 👤 F-02, F-06,
F-07, F-08, F-30); store-readiness check 🟡 0.3.6 (`M3-QA-02`); "please update" ✅ 0.3.6 (`M3-QA-03` 🟡)

- **What:** installable TestFlight and Play-testing builds made automatically; read rates of QR, Code128 and
  DataMatrix on a cheap Android, a mid-range Android and an older iPhone; your field test (a 50-asset stocktake and a
  loaner round, timed); all 24 store rules tracked.
- **Why v1:** early builds so store signing and review are not discovered at the end [risk 8, 25].

**R2. Store submission and the reviewer demo** — Must · ⏳ M6 (`M6-MOBL-01`, `M6-MOBL-02`; 👤 F-15, F-24)

- **What:** a permanent demo organisation with a reviewer account; listings, screenshots, privacy forms; your
  decisions on Sign in with Apple, account deletion, iPad and public or unlisted distribution.

**R3. Push notifications** — Should, Cloud only · ⏳ M6 (`M6-MOBL-03`)

- **What:** opt-in phone alerts; payloads carry ids and generic text only.

**R4. Over-the-air fixes** — Must · ⏳ M6 (`M6-MOBL-04`; 👤 which Expo plan, F-08)

- **What:** small fixes sent to phones without store review, staged, with a rollback plan; fixes only, as Apple
  requires. Signed updates need the Expo Production plan (about $199 a month plus usage) [plan 6.5].

#### S. Web app, guides and launch

**S1. The web app itself** — Must · ✅ 0.1.0 (`M1-WEB-01`, `M1-WEB-02`, `M1-WEB-10`, `M1-WEB-11`)

- **What:** sidebar, keyboard shortcuts, light, dark and system theme, automatic accessibility checks in both themes,
  all text ready for translation [P4]; since 0.8.0-0.8.2 in six languages (plan decision 37, which supersedes D17). Built as plain files with no special server
  [plan 6.2].

**S2. User guides** — Must · ✅ drafts 0.2.7, more added through 0.4.0 (`M2-DOC-01`)

- **What:** task guides with screenshots for school and office administrators (import, Google Admin, labels, loaner
  day, repairs, site limits, people and logins, receiving stock, the phone app, stocktake, data export).

**S3. Public docs, pricing page, migration guides** — Must · ⏳ M6 (`M6-GTM-01`; 👤 F-23, F-25)

- **What:** docs site, changelog, pricing page ("no minimum band", "retired assets don't count", API on every plan),
  "Migrate from Snipe-IT", the Google Admin import guide; comparison pages fact-checked and legally reviewed.

**S4. Launch review and your acceptances** — Must · M1 ✅ (`M1-UX-01`); M2 ⏳ 👤 (`M2-UX-01`); M3 ⏳ (`M3-QA-04`);
M4 ⏳ (`M4-CLD-04`); M5 ⏳ (`M5-UX-01`); M6 ⏳ (`M6-LAUNCH-01`, `M6-LAUNCH-02`)

- **What:** each milestone ends with your walk-through; the launch ends with a signed go/no-go list and you signing up
  as a new customer, including a real payment and refund.

### 2.7 The Self-hosted edition (was in v1; postponed)

On 2026-11-17 a Self-hosted edition (customers run it on their own Linux server with Docker, closed source, licence
file checked offline) was added to v1 and planned as the first release (M4) [D13]. On 2026-12-02 it was **postponed
and is built only if customers ask** [D29]. Its 17 stories are kept (`M4-BND-*`, `M4-LIC-*`, `M4-REL-*`,
`M4-SHA-03`, `M4-SHA-06`) and the adapters already in the code stay, so nothing is wasted. Its design (plan 6.15),
pricing (about 0.8x the Cloud price; a free Community licence up to 250 assets; plan 8.3, D23, D24) and rules
(monthly releases, N-2 support, read-only after a 30-day grace, export always works; D25, D26) apply when it is built.
Its later extras are v1.1 (push relay) and v2 (section 4). The beta interviews ask whether partners would pay for it
rather than use free Snipe-IT [D20].

### 2.8 What is deliberately not in v1

**Cut to v1.1 on purpose** [plan 5.4, D22, backlog 11]: Intune + Entra ID sync, Google Admin ChromeOS sync,
Slack/Teams, import undo (dry run stays), the label template editor (fixed templates stay), end-user acceptance,
passkeys, the installable web app, a self-hosted push relay, and SAML if it slips. Reason: they offset the cost of the
phone app (+1 team-month) and the Self-hosted edition (+1.5-2 team-months) and were the items that "lose the least
customer value" [plan 5.4].

**Kept out of v1 by design** (Won't in v1, with the plan's reason) [plan 5.4]:

| Not in v1                                                                             | Why                                                                                                                                                                                                      | Goes to                     |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Discovery agent, network scanning                                                     | "The largest single engineering and security surface"; a mediocre agent would hurt positioning, since discovery quality is where incumbents fail (complaint 11); device-management sync and CSV cover v1 | v2 (agent), v3 (network)    |
| Licence compliance (installed vs owned)                                               | Needs reliable installed-software data first                                                                                                                                                             | v2                          |
| Contracts, purchase orders                                                            | Not needed to prove the core loop; Asset Panda lacks them and still sells                                                                                                                                | v2 (POs Must in v3)         |
| Work orders, maintenance schedules                                                    | "Light EAM" in v2, not a half-built maintenance system in v1                                                                                                                                             | v2 (work orders Must in v3) |
| Offline mode                                                                          | Hard to do right (conflicts, sync queue); v1 has the retry queue                                                                                                                                         | v2                          |
| Rules and approvals                                                                   | Need a stable event model; v2 rules reuse v1 webhook machinery                                                                                                                                           | v2                          |
| SCIM, LDAP, multi-company screens, MSP console                                        | Enterprise-ish; the data model is prepared (`company_id`)                                                                                                                                                | v2                          |
| Custom report builder                                                                 | Expensive UX; standard reports and export satisfy early adopters                                                                                                                                         | v2                          |
| AI features                                                                           | No v1 dependency; AI import matching is the only Could                                                                                                                                                   | v2-v3                       |
| Kits, requestable assets, reservations, components, signature capture, GPS, NFC, RFID | Won't or Could in v1 by the feature tables [plan 5.2]                                                                                                                                                    | v2-v3                       |

**Never in any version:** see section 6.

### 2.9 Success criteria and the launch checklist

**The plan's v1 exit criteria** [plan 5.1], in plain words:

1. 5-10 design partners recruited before M4 use the Cloud beta, and the keep/kill measures of D20 are read out.
2. The phone app is live in the App Store and Google Play.
3. 20 design-partner organisations are active by the Cloud launch (M6).
4. The median time from sign-up to 100 labelled assets is under 1 day.
5. The external penetration test finds zero cross-organisation problems.
6. The speed budgets are met at p95.
7. A restore drill of the Cloud database passed before the beta.

**The keep/kill measures read out in the beta** [D20, val 6]: at least 6 of the first 15-20 prospects own both IT
and non-IT assets; at least 3 would pay for Self-hosted rather than use free Snipe-IT; at least 5 K-12 or nonprofit
prospects treat Google sync as required; phone versus web scanning compared (task time, errors); import success on
real messy files (target 100 assets in 30 minutes); willingness to pay compared with Snipe-IT hosted.

**The M6 "done when"** [backlog 7]: a stranger signs up at the public address, verifies the email, lands in the set-up
guide, imports a spreadsheet, pays (or stays on Free with 250 active assets), invites a colleague, signs in on the
store-installed app and scans a label. Behind the scenes: the penetration test reports zero open cross-organisation
findings; the load test and cost model are done; the store apps are approved; the status page and support inbox exist;
the dashboards, alerts, restore drill and isolation run from the beta are re-run.

**The go/no-go list** (`M6-LAUNCH-01`): penetration test closed, restore drill, store approval, billing in live mode,
status page, support ready, DPA and legal pages, open risks accepted in writing.

**Security and operations items of the v1 checklist** [plan 5.3]: encryption at rest and in transit, secrets
envelope-encrypted; point-in-time backups with a tested restore; logs, metrics and traces with the organisation;
a status page; the external penetration test before the launch; public docs, changelog, security page, DPA and
subprocessor list, and a public pricing page.

**Growth measures after launch** [plan 10 item 10]: activation (100 assets or a first stocktake within 7 days), weekly
active administrators, scans per organisation per week, import success rate, Free-to-Starter conversion, customers
lost per price band, net revenue retention.

### 2.10 Pricing and plans at v1

All prices are **hypotheses** to test with the design partners before anything is published [D8, F-23]. Per month,
billed yearly; monthly billing about 20% more [plan 8.2].

|                                                                              | **Free**                          | **Starter**                   | **Pro**                                                                                                   | **Enterprise**                  |
| ---------------------------------------------------------------------------- | --------------------------------- | ----------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Price                                                                        | $0                                | $49                           | $149                                                                                                      | Custom (from about $600)        |
| Active assets included                                                       | 250                               | 500                           | 2,500 (+$40 per extra 1,000, up to 10,000)                                                                | 10,000+                         |
| Users                                                                        | Unlimited                         | Unlimited                     | Unlimited                                                                                                 | Unlimited                       |
| Register, custom fields, locations, check-out, labels, phone app, stocktakes | Yes                               | Yes                           | Yes                                                                                                       | Yes                             |
| Licences and stock                                                           | Yes (up to 25 licences)           | Yes                           | Yes                                                                                                       | Yes                             |
| CSV import and the Snipe-IT importer                                         | Yes                               | Yes                           | Yes                                                                                                       | Yes                             |
| REST API and webhooks (requests a minute)                                    | 60                                | 120                           | 600                                                                                                       | Custom                          |
| Alerts                                                                       | Email                             | Email (Slack/Teams from v1.1) | Same                                                                                                      | Same                            |
| Audit log kept                                                               | 30 days                           | 1 year                        | 3 years                                                                                                   | Custom (+ SIEM streaming later) |
| Sign-in                                                                      | Email, two-step, Google/Microsoft | Same                          | Same; SAML (and SCIM from v2) as a paid add-on: proposed $199 a month per SAML connection, $299 with SCIM | SAML + SCIM included            |
| Roles                                                                        | Built-in                          | Built-in + site limits        | Same (custom roles and IP allow-list in v2)                                                               | Same                            |
| Support                                                                      | Community and docs                | Email, 2 business days        | Email + chat, 1 business day                                                                              | Named contact, SLA, onboarding  |
| SOC 2 report                                                                 | No                                | No                            | On request under NDA                                                                                      | Yes                             |

**Promises** [D8]: "no minimum band" and "retired/disposed assets don't count"; consumables and accessory quantities
never count; no add-ons for core asset tracking; a soft limit with 30 days' grace and a notice before any price step;
a price lock for annual customers [plan 8.1].

**Other rules** [plan 8.2]: one Free organisation per person [D30]; a proposed 30% nonprofit/education discount (or a
district plan after talks with school IT, because K-12 rivals are free or priced by enrolment) [D1]; a 14-day Pro trial
for Free sign-ups; a pricing page with a calculator and a side-by-side with hosted Snipe-IT.

**Why per active asset, not per user** [plan 8.1]: per-user pricing would punish the broad check-out the product is
built for; per-agent pricing (Freshservice) punishes part-time asset staff; per-asset tracks value, and the promises
above answer Lansweeper's "price rises with count" complaint.

**Unit economics** [plan 8.2]: target 75-80% gross margin per Pro customer; cost per 1,000 assets is measured in M6
(`M6-MON-04`); the SAML/SCIM add-on must stay above the vendor's cost [risk 22].

---

## 3. v1.1 — the follow-ups cut from v1 on purpose

**What it is.** The features moved out of v1 to make room for the phone app and the (then planned) Self-hosted
edition [D22], plus a few v1 Shoulds and Coulds without a milestone story that the backlog parks here [backlog 11].
The plan's cut order says they slip first: Slack/Teams and Intune, then the label template editor, then import undo
[plan 5.4].

**When.** After the Cloud launch (M6). No stories, no acceptance criteria and no size yet.

**Why these first after the launch.** They are small, already designed in outline, and most of them become v2 Musts,
so v1.1 delivers them early in a smaller form.

**Success criteria.** None written. The plan's measures that touch v1.1: at least 5 K-12 or nonprofit prospects
treating Google sync as required [D20].

**V1.1-1. Microsoft Intune + Entra ID sync** — v1 Should moved here [D22]; v2 Must (with Jamf, Kandji, NinjaOne)

- **What:** computers and phones from Microsoft's device management (Intune) and people from Microsoft's directory
  (Entra ID) arrive and stay up to date automatically, with field mapping and conflict rules.
- **How it would work:** an administrator connects the organisation's Microsoft tenant once; every enrolled laptop
  appears as an asset with serial, model and user; a laptop wiped in Intune shows the change.
- **Why:** device-management connectors are table-stakes [matrix 3.6]; they are v1's "automation story" instead of a
  discovery agent [D9]. Snipe-IT has many such adapters [plan 4 M4].
- **How it would be built:** a connector framework with stored, encrypted credentials, sync state, mapping, retries,
  back-off, contract tests and a health view per connector; connectors run as background jobs [plan 6.3 item 5,
  risk 12]. The `IntegrationConnection` table is already in the v1 data model [plan 7.1]. Risk 12 says limit the
  first release to one connector.
- **Plans:** device-management connectors: Free 1, Starter 2, Pro and Enterprise unlimited ("limits above 1 apply
  from v2") [plan 8.2].

**V1.1-2. Google Admin (ChromeOS) device sync** — moved here with Intune [D1, D22]; v2 Must (with Google Workspace
directory sync)

- **What:** Chromebooks from Google Admin arrive automatically, instead of the v1 CSV export and template (F3).
- **How it would work:** a school connects its Google Admin account; every managed Chromebook appears with serial,
  asset ID, user, org unit and status, and stays current.
- **Why:** K-12 buyers expect Google Admin sync [D1, val market Q6].
- **Plans:** counted as a device-management connector (as V1.1-1).

**V1.1-3. Slack and Microsoft Teams notifications** — v1 Should moved here [D22]; v2 Must · 🟢 unreleased, in 0.8.13

- **What:** alerts (low stock, overdue loans, expiring licences) posted to a Slack or Teams channel, alongside email
  and the bell.
- **How it would work:** paste a channel's incoming-webhook address in Settings > Notifications and pick the alerts.
- **Why:** a differentiator (Snipe-IT has it) [matrix 9.7].
- **How it would be built:** a new delivery channel on the v1 notification engine (outbox, rules, digests) [plan 6.9].
- **Plans:** paid plans only; Free stays email [plan 8.2].
- **Built 2026-12-23, unreleased (in 0.8.13; ED-108,** [guide 30](guides/30-slack-and-teams-alerts.md)**):** team
  alerts only; overdue loans, blocked files and paused webhooks at once, the rest in one morning summary; the link is
  Slack's incoming webhook or a Teams Workflows webhook.

**V1.1-4. Import undo** — moved here [D22] (dry run stays in v1)

- **What:** roll back a whole spreadsheet import.
- **How it would work:** on the import's results page, "Undo this import" restores every changed record and removes
  the new ones.
- **Why:** P1 and risk 9 (treat import as a flagship: dry run, undo, de-duplication).
- **How it would be built:** the v1 importer already keeps the old values (`M2-IMP-05`). Caveat: finished imports lose
  their rows and file after 30 days (ED-25), and the old values with them [STATUS 5].

**V1.1-5. Label template editor** — moved here [D22]

- **What:** design your own label layout (size, fields, logo) instead of the six fixed sheets.
- **Why:** label design is a differentiator [matrix 4.4]; it was second in the cut order [plan 5.1].

**V1.1-6. End-user acceptance** — v1 Should, parked here [backlog 11]; v2 Must with e-signature · 🟢 unreleased, in 0.8.13

- **What:** the person receiving an asset confirms they got it (a click in an email or on the phone).
- **Why:** a differentiator (SIT, ME) [matrix 2.5]; viral inside the organisation through employee acknowledgements
  [plan 10 item 2]. The `acceptance_state` field is already on the hand-over record in the data model [plan 7.3].
- **Built 2026-12-24, unreleased (in 0.8.13; ED-109,** [guide 31](guides/31-receivers-confirmation.md)**):** an e-mailed
  one-time link without a login, or on the staff member's screen (web and phone); Off, chosen categories or Always;
  "This isn't right" alerts people; no signature; every plan.

**V1.1-7. Passkeys** — optional in the v1 checklist, deferred here [backlog 11, 12 item 4]

- **What:** sign in with the phone's or laptop's built-in key instead of a password. It extends the v1 two-step
  sign-in. Fourth in the second-tier cut order [plan 5.1].

**V1.1-8. Installable web app (PWA)** — Could [plan 5.2, backlog 11]

- **What:** install the web app like an app on a laptop or tablet.
- **How it would be built:** the service-worker library (Serwist) must be tested against the static web build first
  [plan 5.4, val technical 7].

**V1.1-9. Push relay for self-hosted servers** — only if the Self-hosted edition exists [D27]

- **What:** a licence-gated relay run by us so a customer's server can send phone notifications; needs outbound
  internet; none for air-gapped installs. Reason: Expo push tokens belong to our Expo project, so a customer's server
  cannot send pushes directly [plan 6.5].

**V1.1-10. SAML single sign-on, if it slipped from M6** — the first Should allowed to slip [plan 5.4, D19]

- Same feature as N7.

**May join v1.1 if a milestone overruns** (the second-tier cut order, after the confirmed cuts) [plan 5.1]: the
webhook delivery-log screen (retries stay), configurable dashboards. Web camera scanning would slip before any Must
[plan 5.4].

---

## 4. v2 — "Discovery, licenses, contracts, automation, offline field app"

### 4.1 Theme, reasons and success criteria

**What v2 adds.** Automation (a discovery agent that finds computers and their software, rules, approvals, renewal
automation), breadth (licence compliance, contracts, light maintenance, kits, requests, components, finance fields),
a phone app that works offline, a report builder, and enterprise readiness (SAML/SCIM, custom roles, SOC 2, multi-company)
[plan 1, 5.1].

**Why these next** [plan 5.4, 2.2]:

- The **agent** was kept out of v1 because it is the largest engineering and security surface; it is the "committed
  v2 headline" [plan 5.4]. With it, "scan the network and scan the shelf" in one product, a combination the research
  found nowhere [matrix gap 2].
- **Licence compliance** needs the agent's installed-software data [plan 5.4]; software licensing for small business
  is a market gap [matrix gap 3].
- **Offline** is rare in small-business tools [matrix gap 13] and was "hard to do right" for v1 [plan 5.4].
- **Contracts, maintenance and POs** complete the "IT + physical + licences" union with maintenance kept light [plan
  2.2, D11].
- **Rules and approvals** need the stable event model and webhook machinery v1 builds [plan 5.4].
- **SAML/SCIM, custom roles, SOC 2** are what mid-market deals ask for [risk 7].

**When.** After M6 and v1.1; dates are set after the re-estimate from the measured pace [plan 5.1]. **Discovery can
move earlier** only if more than half of the design partners say it blocks a purchase [D9].

**Success criteria (the plan's v2 exit criteria)** [plan 5.1]:

1. The discovery agent is generally available on Windows, macOS and Linux.
2. The phone app is offline-first (a local database and a sync queue with conflict rules).
3. The licence compliance report is used by 30% of Pro customers.
4. SAML and SCIM are live.
5. SOC 2 Type I is complete and the Type II observation window is running.
6. If the Self-hosted edition exists: a Kubernetes (Helm) chart, an air-gapped install (Enterprise) and self-hosted
   SAML/SCIM [D27].

**Stories:** none yet. Must / Should / Could below are for v2 [plan 5.2]. "Plans" quotes plan 8.2; where 8.2 is
silent it says so (packaging rule: "no add-ons for core asset tracking", but the tier of each new feature is not
decided).

### 4.2 Every v2 feature

#### A. Discovery agent and software inventory

**V2-A1. Discovery agent for Windows, macOS and Linux** — Must

- **What:** a small program installed on each computer that reports its hardware, operating system, installed
  software, last signed-in user and when it was last seen.
- **How it would work:** IT pushes the installer to 300 laptops through Intune; within a day every laptop appears in a
  review queue as "discovered", matched to the existing asset by serial number; unmatched ones wait for a decision;
  a laptop not seen for 60 days is flagged.
- **Why:** agent-based discovery and multi-OS coverage are table-stakes [matrix 3.2, 3.3]; discovery quality is where
  competitors fail (Lansweeper weaker on Linux/Mac, ManageEngine's agent still beta) [complaint 11].
- **Depends on v1:** the asset register (matching by serial), the background-job engine, device-management connectors
  (v1.1) for the managed fleet [plan 5.4].
- **How it would be built** [plan 6.4, 6.3 item 6, 7.2]: a single Go program per operating system (Windows service,
  macOS launchd, Linux systemd) with signed installers (MSI, PKG, DEB/RPM), deployable through MDM, Intune, Jamf or
  Group Policy. Enrolment with a short-lived per-organisation token exchanged for a per-device credential; rotate and
  revoke in the app. Outbound HTTPS only (port 443), no inbound ports, proxy support. Collects hardware (make, model,
  serial, CPU, RAM, disks, network addresses), OS version, installed software, last user, last seen, optionally a
  location by IP or Wi-Fi; never file contents, keystrokes or browsing; per-organisation switches for what is
  collected. Reports changes only, about daily at a random time, queues locally and backs off; updates itself with a
  signature check and staged roll-out rings. A separate, separately scalable ingestion service in the cloud validates,
  normalises and reconciles. Discovered data is kept apart from curated assets until matched, "so a bad scan can never
  silently corrupt curated records" (match by serial, UUID or network address with a confidence score). Cross-platform
  parity is a release gate. The agent will be open source [D5].
- **Risks:** security teams distrust agents; cross-platform bugs [risk 4]. Mitigation: narrow, documented collection,
  signed binaries, staged roll-outs, start with MDM data.
- **Plans:** Free no; Starter up to 100 devices; Pro all active assets; Enterprise included [plan 8.2].

**V2-A2. Installed-software inventory** — Must

- **What:** the list of software on each computer, from the agent.
- **How it would work:** open a laptop and see its 84 installed programs; open "Adobe Acrobat" and see the 57
  computers that have it.
- **Why:** table-stakes [matrix 5.5]; it feeds licence compliance (V2-B1).
- **How it would be built:** software products and installations are their own records, linked to licences for
  compliance [plan 7.1 `InstalledSoftware`, `SoftwareProduct`].
- **Plans:** with the agent (V2-A1).

**V2-A3. Network (agentless) scanning** — Could in v2; Must in v3 (see V3-A1)

#### B. Software licence compliance

**V2-B1. Licence compliance: installed versus owned** — Must

- **What:** for each licence, how many copies are installed against how many seats you own: over-licensed (paying for
  unused seats) or under-licensed (a compliance risk).
- **How it would work:** the licence page for "Microsoft Visio, 20 seats" shows "34 installed: 14 over"; the report
  lists every licence in red, amber or green; an alert fires when a product goes over.
- **Why:** table-stakes [matrix 5.3]; the v2 headline "license compliance fed by discovery" [plan 2.2 gap 3]; an exit
  criterion (used by 30% of Pro customers).
- **Depends on v1:** licence records and seats (J1); on v2: the software inventory (V2-A2).
- **Plans:** plan 8.2 does not place it.

**V2-B2. Multi-packs and suites** — Should

- **What:** one purchase that covers several products or several seats in packs (for example an office suite).
- **Why:** differentiator [matrix 5.12]; Snipe-IT has multi-pack [plan 4 M5].

**V2-B3. Usage signals, SaaS discovery, reclamation suggestions, shadow IT** — Could in v2; Should or Must in v3
(see V3-B)

#### C. The offline-first phone app

**V2-C1. Offline mode on the phone** — Must

- **What:** scan, count and check out with no network; changes wait on the phone and sync later, with clear rules
  when two people changed the same thing.
- **How it would work:** a technician audits a basement storeroom with no signal; she downloads "Building B" before
  going down, counts 120 items, checks out three; upstairs the app syncs, and one check-out that a colleague already
  made on the web is flagged for her to resolve.
- **Why:** offline is rare in small-business tools [matrix 4.6, gap 13]; the v1 retry queue only covers a dropped
  answer [plan 5.4]; an exit criterion.
- **Depends on v1:** the phone app, the retry queue, idempotency keys in the API (`M1-PLAT-02`).
- **How it would be built** [plan 6.5]: a working set cached in a local SQLite database on the phone (assets in the
  chosen locations, open stocktakes); queued changes with idempotency keys; server-side conflict rules: the last
  write wins for notes, a conflicting status or assignment change is rejected and flagged; an explicit "unsynced
  items" screen.
- **Before promising it:** validate offline needs with beta customers [risk 8, val 6].
- **Plans:** plan 8.2 does not place it (the phone app is on every plan in v1).

**V2-C2. Signature capture on the phone** — Must

- **What:** the receiver signs on the phone's screen; the signature is kept with the hand-over (and inspections).
- **Why:** differentiator [matrix 4.9]; a v1 Could, v2 Must [plan 5.2]. Pairs with V2-H1.

**V2-C3. Work orders on the phone** — Should

- **What:** see and complete assigned maintenance jobs on the phone. Enterprise/niche in the matrix [matrix 4.8].
  Depends on V2-D3.

**V2-C4. GPS capture** — Could

- **What:** record where a scan happened, opt-in [plan 4 M3, matrix 4.7].

**V2-C5. NFC tags** — Could

- **What:** read an NFC tag instead of a printed code. The phone app "opens the door" to NFC/RFID plug-ins [plan 6.5,
  risk 8].

#### D. Maintenance and inspections ("light EAM", D11)

**V2-D1. Preventive maintenance schedules** — Must

- **What:** repeating maintenance by calendar ("service every 6 months") with reminders.
- **How it would work:** set "projector lamp check every 6 months" on a projector model; each projector gets a due
  date; the AV technician gets a reminder a week ahead and logs it on the phone.
- **Why:** differentiator; only Asset Panda evidences it among small-business tools [matrix 6.2, gap 1].
- **Depends on v1:** the repair log (I1).
- **How it would be built:** a `MaintenanceSchedule` record per asset or model that generates work orders [plan 7.1].
  Meter-based schedules are v3 (Could) [plan 5.2].
- **Plans:** "Contracts / POs / maintenance (v2)": Starter contracts only; Pro and Enterprise yes; Free no [plan 8.2].

**V2-D2. Inspections and checklists** — Should

- **What:** a checklist per category (for example a fire-extinguisher check) filled in on the phone with photos and a
  signature.
- **Why:** differentiator [matrix 6.3]; reuses the phone's photo and signature capture [plan 4 M6].
- **How it would be built:** `InspectionTemplate` and `InspectionResult` [plan 7.1].

**V2-D3. Simple work orders** — Should in v2; Must in v3

- **What:** a job on an asset with an assignee, a due date, a status, a cost and parts.
- **Why:** differentiator [matrix 6.1]; the IT-focused small-business tools have none [matrix gap 1].
- **How it would be built:** `WorkOrder` / `WorkOrderTask`, parts taken from consumables [plan 7.1].

**V2-D4. Spare parts through consumables** — Should

- **What:** a work order or repair uses parts from consumable stock, which then goes down [plan 4 M6, matrix 6.5].

#### E. Contracts, finance and total cost

**V2-E1. Contracts with renewal alerts** — Must

- **What:** support, maintenance, lease and SaaS contracts with dates, cost and renewal terms, linked to assets and
  licences, with alerts before renewal.
- **How it would work:** record the copier lease (36 months, Rs 9,000 a month, notice 90 days); 120 days before the
  end you get an alert and the contract shows the 14 copiers it covers.
- **Why:** differentiator [matrix 7.1]; Asset Panda has none [plan 4 M7]; Freshservice puts contracts in its Pro plan
  [val competitor].
- **How it would be built:** a `Contract` record linked to many assets and licences and one vendor [plan 7.1].
- **Plans:** Starter, Pro and Enterprise; not Free [plan 8.2].

**V2-E2. Total cost of ownership** — Must

- **What:** purchase price plus repairs and maintenance plus licences, per asset, rolled up.
- **Why:** table-stakes [matrix 7.6]; v1 stores the purchase cost and repair costs.

**V2-E3. Multi-currency, ledger (GL) codes and cost centres** — Must · 🟡 **multi-currency part moved into v1** (plan
decision 37): every amount keeps its own currency (since 0.2.11), the organisation's currency of costs, plan prices per
currency and the customer's currency (0.8.0). **Ledger codes and cost centres remain v2.**

- **What:** amounts in several currencies, accounting codes, and cost centres or departments for allocation.
- **Why:** differentiator [matrix 7.3]; basic cost-centre tagging comes before full showback (v3) [plan 4 M7].
- **How it would be built:** money is already stored as minor units plus a currency code, with an organisation base
  currency, from v1 [plan 7.2]; `CostCenter` / `Department` records [plan 7.1].

**V2-E4. Straight-line depreciation** — Must (a v1 Should, `M5-RPT-04`) · ✅ **done in v1** (M5, the book value and the
depreciation report; "depreciated this financial year" with the organisation's financial year since 0.8.0)

**V2-E5. Other depreciation methods** — Should [plan 5.2]

**V2-E6. Purchase orders, received straight into assets** — Should in v2; Must in v3

- **What:** a light purchase order: order, receive, and the received lines become assets.
- **How it would work:** raise a PO for 30 Chromebooks; when the box arrives, scan 30 serials against the PO; the 30
  assets are created with cost, vendor and order number.
- **Why:** differentiator [matrix 7.2]. Builds on v1 receiving by serial (G3).
- **How it would be built:** `PurchaseOrder` / `POLine`; receiving creates assets [plan 7.1].
- **Plans:** Pro and Enterprise [plan 8.2].

**V2-E7. Vendor contacts and documents** — Should [plan 5.2 row 7.4]

**V2-E8. Warranty alerts and warranty reports** — Should [plan 5.2 row 7.5] · 🟡 **alerts done in v1** (M5, as the
backlog planned; see section 8.2); warranty reports remain v2

**V2-E9. Lease tracking** — Should [matrix 2.12]

**V2-E10. Disposal workflow with a certificate** — Should [plan 5.2 row 2.8]

**V2-E11. Export to accounting** — Could; accounting connectors are a v3 Should [plan 5.2 row 7.9]

**V2-E12. Hardware refresh planning** — Could; v3 Should [matrix 2.13]

#### F. Kits, components and parent-child

**V2-F1. Components** — Must

- **What:** parts installed in or removed from an asset (RAM, drives), tracked by quantity.
- **How it would work:** take 8 GB of RAM from stock and install it in laptop L-0142; the laptop's page shows it.
- **Why:** table-stakes [matrix 1.8]; a v1 Could [plan 5.2]. `Component` record [plan 7.1].

**V2-F2. Parent-child assets** — Must

- **What:** an asset that belongs to another: a dock to a laptop, devices to a cart.
- **How it would work:** open the Chromebook cart and see its 30 Chromebooks; move the cart and they move with it.
- **Why:** differentiator [matrix 1.5]; the column exists since v1 [plan 7.3]. The plan says to design the hierarchy so
  deeper trees are possible later [plan 13.2].

**V2-F3. Kits** — Must

- **What:** a bundle checked out together in one step.
- **How it would work:** "New teacher kit" = laptop + dock + headset + Office seat; check out the kit to the new
  teacher and all four move.
- **Why:** differentiator (SIT has kits) [matrix 2.11]. `Kit` / `KitItem` [plan 7.1].

**V2-F4. Onboarding and offboarding kits** — Should

- **What:** a "new hire kit" handed out (and collected) as part of joining or leaving [plan 4 M10, matrix 10.5].
  Builds on kits.

#### G. Requestable assets, self-service portal and reservations

**V2-G1. Requestable assets with a light self-service portal** — Must (you confirmed on 2026-12-04 that it stays in
v2)

- **What:** staff see a short catalogue of what they may ask for and request it; IT approves and hands it over.
- **How it would work:** a teacher opens the portal, asks for "a spare projector for Friday"; the AV manager approves,
  and the request turns into a check-out when collected.
- **Why:** differentiator (SN, SIT) [matrix 2.10]; the self-service portal is a differentiator too [matrix 8.5]. The
  employee role "can view own assets, acknowledge, request items (v2)" [plan 6.12]. Unlimited users matter here:
  requesters never cost a seat [plan 8.1].
- **How it would be built:** `Request` / `Approval` records [plan 7.1]; approvals from V2-I2.
- **Plans:** plan 8.2 does not place it.

**V2-G2. Reservations / booking** — Should in v2; Could in v3

- **What:** book an asset for set dates ahead (a camera for next Tuesday).
- **Why:** differentiator; only Asset Panda has it [matrix 2.9, gap 11]. `Reservation` record [plan 7.1].

#### H. End-user acceptance and e-signature

**V2-H1. End-user acceptance with e-signature** — Must

- **What:** the receiver confirms the hand-over and signs (on the phone or by a link).
- **How it would work:** a student signs on the technician's phone when taking a Chromebook; the signed record is on
  the hand-over and can be printed for the parents' agreement.
- **Why:** differentiator (SIT has acceptance with a digital signature) [matrix 2.5, plan 4 M2]. A v1 Should (parked in
  v1.1); signature capture is V2-C2.

#### I. Workflow automation

**V2-I1. Rules: "when this happens, do that"** — Must

- **What:** event, condition, action rules: "when status becomes Broken, notify the repair team / assign / send a
  webhook".
- **How it would work:** create "When a loaner is overdue by 2 days, email the head of year"; it runs on its own.
- **Why:** differentiator [matrix 10.3]; Snipe-IT offers only notifications and webhooks, "the floor" [plan 4 M10].
- **How it would be built:** form-based rules in v2 (a visual designer is v3) on the v1 event and webhook machinery
  [plan 4 M10, 5.4]; `Rule` / `RuleExecution` [plan 7.1].
- **Plans:** Free no; Starter 3 rules; Pro and Enterprise unlimited [plan 8.2].

**V2-I2. Approvals** — Must

- **What:** approval steps for requests and check-outs [matrix 10.1].

**V2-I3. Role-restricted status changes** — Must

- **What:** only some roles may move an asset to some statuses (only an asset manager may dispose) [matrix 10.7].

**V2-I4. Renewal and expiry automation** — Must

- **What:** beyond alerts: renewal tasks and actions for licences and contracts [matrix 10.9].

**V2-I5. Automatic actions on a status change** — Should [plan 5.2 row 2.1]

#### J. Reporting

**V2-J1. Custom report builder (no SQL)** — Must

- **What:** build your own report by picking a record type, filters, columns and grouping, without SQL.
- **How it would work:** "laptops by department and age band, purchase cost summed", saved and shared.
- **Why:** table-stakes [matrix 9.2]; Lansweeper needs SQL for custom reports [complaint 3]; P7.
- **How it would be built:** `Report` / `ScheduledReport` records [plan 7.1].
- **Plans:** Pro and Enterprise [plan 8.2].

**V2-J2. Scheduled and shared reports** — Must

- **What:** a report emailed every Monday; share links.
- **Plans:** Starter and above [plan 8.2].

**V2-J3. Compliance, audit and depreciation reports** — Must [matrix 9.8]

**V2-J4. Configurable dashboard** — Should [plan 5.2 row 9.3]

**V2-J5. PDF export** — Should [plan 5.2 row 9.5]

**V2-J6. BI export** — Could; v3 Should (V3-F3)

#### K. Integrations

**V2-K1. More device-management connectors: Jamf, Kandji, NinjaOne, with Intune** — Must

- **What:** the v1.1 connector framework extended to other device-management tools.
- **Why:** table-stakes [matrix 3.6]; Snipe-IT syncs from Jamf, Intune, NinjaOne, Kandji and more [plan 4 M4].
- **Plans:** Free 1, Starter 2, Pro and Enterprise unlimited [plan 8.2].

**V2-K2. Google Workspace directory sync (with Google Admin ChromeOS sync)** — Must

- **What:** people from Google Workspace kept in sync. LDAP/Active Directory comes via Entra ID and Google directory
  sync first [plan 4 M11].

**V2-K3. Slack and Teams as standard** — Must (from v1.1)

**V2-K4. More importers: Asset Panda, Lansweeper, Freshservice** — Should

- **What:** documented mappings from each tool's export to our import templates.
- **Why:** migration importers are the main acquisition lever [plan 10 item 1]. Asset Panda's CSV/Excel export is
  confirmed; Lansweeper and Freshservice formats are unverified, so verify before promising.

**V2-K5. Generic HTTP/JSON connector** — Should

- **What:** pull assets from any system with a JSON API, as Snipe-IT's "Custom HTTP adapter" does [matrix 3.8].

**V2-K6. Zapier / Make / Pipedream apps** — Should [matrix 11.7]

**V2-K7. SDKs and a PowerShell module** — Should

- **What:** TypeScript and Python libraries generated from the API description, and a PowerShell module (Snipe-IT
  documents PowerShell) [plan 4 M11]. Open source [D5].

**V2-K8. OAuth2 client credentials for integrations** — no priority given [plan 6.11]

**V2-K9. LDAP / Active Directory** — Could; raw LDAP only if demanded [plan 4 M11]

**V2-K10. MCP server (for AI assistants)** — Could; v3 Should

- **What:** a first-party server so AI assistants can use the API; "cheap if the API is clean"; Snipe-IT has a
  community one [plan 4 M13].

#### L. Admin and security

**V2-L1. Custom roles with location and company scoping** — Must

- **What:** build your own roles from permissions (for example `asset:checkout`, `report:export`), limited to a company
  or a site.
- **Why:** table-stakes [matrix 12.1, 12.4]; complaint 12.
- **How it would be built:** permissions are already `resource:action` bundles with a scope per assignment [plan 6.12].
- **Plans:** Pro and Enterprise [plan 8.2].

**V2-L2. SAML and SCIM live** — Must (exit criterion)

- **Plans:** a paid per-connection add-on on Pro (proposed $199 / $299 a month), included in Enterprise [D7].

**V2-L3. IP allow-list** — Should

- **What:** sign-in only from listed internet addresses; also per API key [plan 6.11, matrix 12.8].
- **Plans:** Pro and Enterprise [plan 8.2].

**V2-L4. Multi-company** — in v2 (the feature table gives the MSP console Could; see section 8.2)

- **What:** one organisation account holding several "companies" (a district with many schools, a group with several
  entities) with consolidated reporting and per-company scoping.
- **How it would work:** the district office sees all 12 schools; each school's staff see only theirs.
- **Why:** secondary segment 1 [plan 2.3]; evidenced only for MX, INF and SIT [matrix 12.3].
- **How it would be built:** `company_id` is already a column on every table, filled with a default company in v1, so
  no big migration [plan 6.1, D6].
- **MSP console** (a parent account managing several customers' organisations): Could, only after 5 MSP interviews or a
  beta signal [D6].
- **Plans:** Pro up to 5 companies; Enterprise unlimited [plan 8.2].

**V2-L5. SOC 2 Type I complete, Type II window running** — Must (exit criterion) [D15]

**V2-L6. Three or four more languages** — ✅ **moved into v1 and done** (founder decision 2026-12-15, plan decision 37):
six languages (English, Hindi, Spanish, French, German, Arabic with right-to-left layouts) in the web app, phone app,
e-mails, invoices and website, as beta drafts until native-speaker review (0.8.0-0.8.2;
[INTERNATIONAL-PLAN.md](INTERNATIONAL-PLAN.md)). D17 (English only in v1) is superseded.

#### M. Labels and register data

**V2-M1. Thermal label printers** — Should [plan 4 M3, 5.2 row 4.4]; the phone app opens the door to Bluetooth label
printers [plan 6.5]

**V2-M2. Model name suggestions** — Should [plan 5.2 row 1.4]

**V2-M3. End-of-life / end-of-support data** — Could; v3 Must [matrix 1.11]

**V2-M4. AI help with import matching** — Should [plan 5.2]; on the Free plan in the AI row of plan 8.2

#### N. Self-hosted extras (only if that edition is built) [D27]

**V2-N1. Kubernetes (Helm) chart** — Must

**V2-N2. Air-gapped install for Enterprise** — Must (an offline image bundle and an offline licence, with signature
bundles inside)

**V2-N3. Self-hosted SAML and SCIM** — Must (SAML through a bundled Keycloak broker, because a bought SSO vendor needs
internet and in-app SAML libraries have recent critical advisories [val technical 14])

**V2-N4. Optional Vault / cloud key-store adapter** — in the v2 extras [D27] (the feature table puts it in v3 as a
Should; section 8.2)

### 4.3 v2 and the price plans

From plan 8.2:

| v2 feature                    | Free     | Starter           | Pro               | Enterprise |
| ----------------------------- | -------- | ----------------- | ----------------- | ---------- |
| Discovery agent               | No       | Up to 100 devices | All active assets | Included   |
| Contracts / POs / maintenance | No       | Contracts         | Yes               | Yes        |
| Rules                         | No       | 3 rules           | Unlimited         | Unlimited  |
| Reports                       | Standard | + scheduled       | + report builder  | Same       |
| Device-management connectors  | 1        | 2                 | Unlimited         | Unlimited  |
| Custom roles, IP allow-list   | No       | No                | Yes               | Yes        |
| Multi-company                 | No       | No                | Up to 5 companies | Unlimited  |
| SAML / SCIM                   | No       | No                | Paid add-on       | Included   |

Not placed by plan 8.2: offline phone app, licence compliance, kits, components, requestable assets and approvals,
maintenance schedules (except as "maintenance" above), e-signature. Open question 7 (section 8.1).

---

## 5. v3 — "Depth and intelligence"

### 5.1 Theme, reasons and success criteria

**What v3 adds.** Finding devices and software without an agent (network, cloud, SaaS), AI that answers questions in
plain language and tidies names, connectors to IT service desks, work orders and purchase orders as Musts, deeper
finance, and an EU data region [plan 1, 5.1].

**Why after v2.** Each item builds on v2: network discovery extends the v2 agent's ingestion and reconciliation; SaaS
discovery, reclamation and usage need v2 licence compliance; work orders and purchase orders grow from their v2
"light" versions; the visual workflow designer replaces v2's form-based rules; AI normalisation needs the agent's
model and software names (our reading of plan 4 and 5.2).

**When.** After v2; no dates (the plan's earlier "year 2 onwards" is historical) [plan 5.1].

**Success criteria (the plan's v3 exit criteria)** [plan 5.1]: agentless, cloud and SaaS discovery; AI query and
normalisation; an EU region; ITSM connectors; a SOC 2 Type II report in hand.

**Stories:** none. Must / Should / Could below are for v3 (the "v3+" column of plan 5.2).

### 5.2 Every v3 feature

#### A. Discovery without an agent

**V3-A1. Network (agentless) discovery, including unmanaged devices** — Must (a v2 Could)

- **What:** find devices on the network without installing anything: printers, switches, servers, and devices nobody
  registered.
- **How it would work:** a school installs one small collector in its server room; overnight it finds 41 printers and
  switches and 6 unknown laptops, which appear in the review queue as "discovered but not in the register".
- **Why:** table-stakes [matrix 3.1]; Lansweeper's strength; active and passive scanning and unmanaged-device
  detection are a differentiator [matrix 3.10].
- **How it would be built** [plan 6.4]: a customer-hosted "collector" container or virtual machine per site doing
  SNMP, WMI/WinRM, SSH and ARP/ping sweeps; scan credentials stay on the collector in an OS-protected store; outbound
  connections only. Results go through the v2 ingestion and reconciliation.
- **Plans:** plan 8.2 does not place it.

**V3-A2. Distributed probes / collectors** — Should

- **What:** several collectors for several sites or networks, reporting to one organisation [matrix 3.9; ME has it].

**V3-A3. Cloud infrastructure discovery** — Should

- **What:** servers and resources in AWS, Azure and Google Cloud accounts.
- **How it would be built:** read-only cross-account roles (AWS), service principals (Azure), service accounts
  (Google Cloud) [plan 6.4].

**V3-A4. Discovery fills in relationships** — v3, no priority [plan 4 M8, matrix 8.7]

#### B. Software and SaaS

**V3-B1. SaaS discovery** — Must (a v2 Could)

- **What:** find the cloud apps people use, from the organisation's sign-in system.
- **How it would work:** connect Google Workspace; the app lists 63 SaaS apps people have granted access to, with the
  users of each, and suggests which ones match a licence record.
- **Why:** a differentiator; only SN, FS and FLX have SaaS management [matrix 5.8, gap 3]; the v3 part of the licence
  story [plan 2.2].
- **How it would be built:** through Entra ID, Google Workspace and Okta integrations listing OAuth grants and app
  assignments, plus optional expense or finance feeds [plan 6.4]; `SaaSApp` / `SaaSGrant` records linked to licences
  [plan 7.1].

**V3-B2. Reclamation suggestions** — Should

- **What:** "these 12 seats have not been used in 90 days; take them back" [matrix 5.7].

**V3-B3. Shadow IT and prohibited software** — Should

- **What:** flag software or SaaS apps that are not approved [matrix 5.9].

**V3-B4. Usage signals** — Should

- **What:** last sign-in per app or licence, "only where cheap, e.g. last-login from the identity provider" [plan 4
  M5, matrix 5.6].

**V3-B5. SaaS and software spend analytics** — Should [matrix 7.11]

**V3-B6. AI-usage discovery** — "maybe v3+" [plan 4 M13, matrix 13.7]

#### C. IT service desks (ITSM) and relationships

**V3-C1. ITSM connectors: Jira Service Management, Freshservice, ServiceNow** — Must (a v2 Could)

- **What:** link assets to tickets in the customer's service desk, both ways.
- **How it would work:** a ticket "laptop won't boot" in Jira shows the laptop's record, warranty and history; opening
  a repair in our app can update the ticket.
- **Why:** we connect to a service desk instead of building one [D12, plan 2.4]. Incident-to-asset linking comes
  through these connectors [plan 4 M8, matrix 8.4, 8.6].

**V3-C2. Create a ticket from an asset event** — v3 through the ITSM connectors, no priority [plan 4 M10, matrix 10.6]

**V3-C3. Relationships and a dependency map** — Should (a v2 Could)

- **What:** typed links between assets ("depends on", "installed in", "connected to") and a graph view; not a full
  ITIL CMDB [plan 4 M8].
- **How it would be built:** an `AssetRelationship` record (typed edge between assets) [plan 7.1].

#### D. AI (assistive only)

**The rules for all AI** [D16, plan 4 M13, risk 13]: third-party model services with zero retention, opt-in per
organisation, no training on customer data, listed as subprocessors; AI suggests and never writes data without
confirmation ("nothing agentic"). The plan's contrast with ServiceNow: AI included in all paid plans with fair use.

**V3-D1. Plain-language questions** — Must (a v2 Could)

- **What:** ask "laptops older than 4 years in Chicago" and get the list.
- **Why:** a differentiator [matrix 13.1]; for small teams with no analysts [plan 4 M13]; Asset Panda claims an AI
  assistant [matrix gap 7].
- **Plans:** Starter (fair use), Pro and Enterprise included [plan 8.2].

**V3-D2. Name clean-up (normalisation)** — Must (a v2 Could)

- **What:** tidy manufacturer and model strings ("HP", "Hewlett-Packard", "HP Inc.") into one catalogue entry
  [matrix 13.9, plan 4 M1].

**V3-D3. Reading contracts, invoices and warranties** — Should

- **What:** pull dates, amounts and terms out of an uploaded document, for confirmation [matrix 13.10].

**V3-D4. AI licence reclamation suggestions** — Should [matrix 13.6]

**V3-D5. Condition notes from inspection photos** — Should [matrix 13.8; AP claims it]

**V3-D6. MCP server** — Should (a v2 Could) [plan 6.11]

#### E. Maintenance and purchasing

**V3-E1. Work orders** — Must (a v2 Should). Same feature as V2-D3, now committed.

**V3-E2. Purchase orders** — Must (a v2 Should). Same feature as V2-E6, now committed.

**V3-E3. Calibration** — Should [matrix 6.7; AP has a calibration module]

**V3-E4. Meter-based maintenance** — Could (service after N hours or uses) [plan 5.2]

#### F. Asset data, planning and finance

**V3-F1. End-of-life / end-of-support dates** — Must

- **What:** each model gets its maker's end-of-sale and end-of-support dates, so you can plan replacements. Depends on
  catalogue data [plan 4 M1, matrix 1.11].

**V3-F2. Vulnerability and end-of-life risk view** — v3, no priority ("once software and EOL data exist") [plan 4
M12, matrix 12.10]

**V3-F3. BI export / read-only SQL** — Should

- **What:** a read-only SQL endpoint or a warehouse export for business-intelligence tools.
- **How it would be built:** the reporting role must obey the same organisation isolation (or use per-organisation
  views); a shared role that skips it "defeats the model" [plan 6.1].
- **Plans:** Pro and Enterprise [plan 8.2].

**V3-F4. Hardware refresh planning** — Should ("light") [plan 4 M2, matrix 2.13]

**V3-F5. Accounting (ERP) connectors** — Should; "start with export + one accounting tool" [plan 4 M7, matrix 7.9]

**V3-F6. Cost-centre showback** — v3, no priority [plan 4 M7, matrix 7.7]

#### G. Workflow and self-service

**V3-G1. Visual workflow designer** — Should (v2 rules are form-based) [matrix 10.2]

**V3-G2. Escalations and scheduled jobs** — Could [matrix 10.4]

**V3-G3. Low-code forms** — Could in the feature table; Won't in the module map (section 8.2) [matrix 10.8]

**V3-G4. Self-service portal (fuller than v2's light one)** — Should [plan 5.2 row 8.5]

**V3-G5. Reservations** — Could (a v2 Should)

#### H. Hosting, security and compliance

**V3-H1. EU data region** — Must

- **What:** an organisation can choose to keep its data in the EU.
- **How it would work:** when an organisation is created, it picks "EU"; all its data lives in Frankfurt or Dublin.
- **Why:** data residency is evidenced for no competitor, so it is a differentiator for EU-sensitive buyers but not a
  v1 blocker [matrix 12.6, plan 6.14]. It can move earlier if early EU sales justify it [D18].
- **How it would be built:** a second "cell" (a full copy of the service: app, database, storage) in the EU; every
  organisation is already mapped to a cell from day one, so no application change [plan 6.1, D2]. The region is chosen
  at creation and cannot be changed without a migration [plan 6.14].
- **Plans:** Enterprise only [plan 8.2].

**V3-H2. Vault / cloud key store; a dedicated cell for a large Cloud customer** — Should [plan 5.2 row 12.7]

**V3-H3. Audit log streaming to a SIEM and tamper evidence** — v3, no priority; SIEM streaming on Enterprise [plan
6.10, 8.2]

**V3-H4. SOC 2 Type II report in hand** — exit criterion [plan 5.1, D15]. ISO 27001, HIPAA, GovRAMP/FedRAMP only if
demand appears (v3+) [plan 9].

#### I. Scanning

**V3-I1. RFID** — Could, through a Bluetooth RFID reader [plan 4 M3, matrix 4.3]

### 5.3 v3 and the price plans

From plan 8.2: BI export on Pro; AI features: Free gets import mapping, Starter adds plain-language questions (fair
use), Pro and Enterprise included (fair use); the EU region, a dedicated cell and security-review support on
Enterprise only; SIEM streaming on Enterprise. Everything else in v3 is not placed by plan 8.2.

### 5.4 After v3: the future modules

After v3, adjacent disciplines can become **paid add-on modules**, switched on per organisation by plan entitlements
(Cloud) or module flags in the licence file (Self-hosted) [plan 13, D21]. This does not break "no add-ons for core
asset tracking": they are separate products [P2]. Everything in plan 13 is industry judgment, not matrix evidence.

| Module                                              | What it is                                              | Already in the plan                                                           | What must be added                                                                                                                                    | When                                        |
| --------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| **SAM Pro** (software asset management)             | Licences, compliance, SaaS spend at depth               | Licence seats (v1), compliance (v2), SaaS discovery (v3)                      | Publisher-specific licence models (Microsoft, Oracle, SAP) and audit defence: a large content and data effort                                         | First add-on after v3                       |
| **FAM** (fixed asset management)                    | The accounting view: depreciation, ledger, disposals    | Purchase cost, warranty, vendors (v1); depreciation, POs, multi-currency (v2) | Several depreciation methods, tax versus book schedules, ledger/ERP sync (QuickBooks, Xero, NetSuite, SAP), period close, a finance-grade audit trail | Second add-on                               |
| **CMMS** (maintenance management)                   | Work orders, schedules, technicians, spare parts        | Repair log (v1), schedules and inspections (v2), work orders (v2-v3)          | Spare-parts inventory beyond consumables, technician scheduling and dispatch, meter-based schedules, full offline mobile                              | Third add-on                                |
| **EAM** (enterprise asset management)               | Maintenance at industrial scale                         | Parent-child (v2), light maintenance, cells                                   | Deep and linear asset hierarchies, IoT sensors, condition-based and predictive maintenance, reliability analytics                                     | Only on an explicit decision to go upmarket |
| **DAM** (digital asset management: media libraries) | A different buyer (marketing) and different competitors | File attachments only                                                         | Media processing, versions, rights, approvals                                                                                                         | Never in this product                       |

**Gate:** build a module only when paying customers ask (for example "at least X% of Pro customers"; X is yours to
set) [plan 13.2]. **Prepare now, cheaply:** strict module boundaries, keep `company_id`, generic module-level
entitlement flags (`module:sam`), and an asset hierarchy that can grow deeper [plan 13.2].

---

## 6. Never planned

Not in v1, v2 or v3 (Won't in every column of plan 5.2, or "Out" in the module map), with the plan's reason.

| Feature                                                                                                                               | Matrix           | Reason                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Linear, spatial and map (GIS) assets (pipelines, roads)                                                                               | 1.12             | Heavy-industry EAM; no small-business tool has it [plan 2.4]                                                                           |
| OT / IoT device discovery                                                                                                             | 3.5              | Lansweeper's territory; out of scope [plan 4 M4]                                                                                       |
| Publisher-specific licence models, vendor-audit defence, cloud licence management                                                     | 5.10, 5.11, 5.13 | Large-enterprise SAM; the "SAM Pro" module may cover the first two after v3 [plan 2.4, 13]                                             |
| Condition-based maintenance, job plans and failure codes, crews and qualifications, graphical scheduling, IoT sensors, safety permits | 6.4, 6.8-6.12    | "Light EAM" only, never predictive [D11]; only via an EAM decision [plan 13]                                                           |
| Predictive maintenance, health scoring, automatic work orders from predictions, AI work-order checks                                  | 13.2-13.5        | Enterprise EAM; out [plan 4 M13]                                                                                                       |
| Investment / lifecycle optimisation models                                                                                            | 13.12            | Out [plan 4 M13]                                                                                                                       |
| Budget management, cloud cost management (FinOps)                                                                                     | 7.8, 7.10        | Finance-deep buyers are not the target [plan 2.4]                                                                                      |
| A built-in service desk, change management                                                                                            | 8.3              | Would double the scope; connect to service desks instead [D12]. Reconsider only if customers repeatedly buy a competitor for ticketing |
| CMDB health and duplicate clean-up, a shared ITAM/ITSM/security data model                                                            | 8.8, 8.9         | Enterprise; basic de-duplication lives in the importer instead [plan 4 M8]                                                             |
| An enterprise integration bus                                                                                                         | 11.8             | Enterprise / niche [plan 5.2]                                                                                                          |
| Security and regulatory compliance tracking, sustainability / carbon reporting                                                        | 12.11, 12.12     | Out [plan 4 M12]                                                                                                                       |
| DAM (a media library)                                                                                                                 | —                | Different buyer and competitors [plan 13]                                                                                              |
| A pure native (Swift / Kotlin) phone app                                                                                              | —                | Would split the team; Expo serves both platforms [plan 6.5]                                                                            |
| GovRAMP / FedRAMP                                                                                                                     | —                | Only if a public-sector strategy is adopted [plan 2.4, 9]                                                                              |
| Per-user or per-agent pricing                                                                                                         | —                | Punishes broad check-out and part-time asset staff [plan 8.1]                                                                          |

---

## 7. Feature finder (A to Z)

Every feature → its version. For v1, the status today and the area code from section 2.6.

- **Acceptance by the receiver** — v1 Should, parked in v1.1 (V1.1-6, built, unreleased in 0.8.13); v2 Must with
  e-signature (V2-H1) · 🟢 without e-signature
- **Accessories** — v1 (G1) · ✅ 0.2.2
- **Accounting (ERP) connectors** — v2 Could (export, V2-E11); v3 Should (V3-F5)
- **Agent (discovery)** — v2 Must (V2-A1)
- **Agentless / network discovery** — v2 Could; v3 Must (V3-A1)
- **AI document reading** — v3 Should (V3-D3)
- **AI import matching** — v1 Could (not built); v2 Should (V2-M4)
- **AI licence reclamation** — v3 Should (V3-D4)
- **AI name clean-up (normalisation)** — v3 Must (V3-D2)
- **AI photo condition notes** — v3 Should (V3-D5)
- **AI plain-language questions** — v2 Could; v3 Must (V3-D1)
- **AI-usage discovery** — "maybe v3+" (V3-B6)
- **Air-gapped install** — v2, self-hosted only (V2-N2)
- **API (REST, complete, documented)** — v1 (M1) · 🟡 exists since 0.1.0; completeness ⏳ M5
- **API keys and rate limits** — v1 (M2) · 🟡 ⏳ M5
- **Approvals** — v2 Must (V2-I2)
- **Archive and restore** — v1 (A7) · ✅ 0.1.0
- **Asset records** — v1 (A1) · ✅ 0.1.0
- **Asset tags (automatic)** — v1 (A6) · ✅ 0.1.0
- **Audit log (recording)** — v1 (N5) · ✅ 0.1.0; **screen and retention per plan** ⏳ M5
- **Audit log SIEM streaming, tamper evidence** — v3 (V3-H3)
- **Backups and restore drill** — v1 (P6) · ⏳ M4
- **BI export** — v2 Could; v3 Should (V3-F3)
- **Billing** — v1 (Q1-Q4) · ⏳ M6
- **Plans set by hand (invoiced customers)** — v1 (Q4) · ⏳ M6
- **Biometric unlock on the phone** — v1 (E1) · 🟡 needs a store build
- **Bulk edit, clone** — v1 (A7) · ✅ 0.1.0
- **Calibration** — v3 Should (V3-E3)
- **Camera scanning (phone)** — v1 (E2) · ✅ 0.3.2
- **Camera scanning (web)** — v1 Should (D4) · ✅ 0.5.1 (built as 0.3.7)
- **Categories** — v1 (A2) · ✅ 0.1.0
- **Check-out, check-in, transfer** — v1 (C1-C3; phone E3) · ✅ 0.2.1, phone 0.3.3
- **Cloud infrastructure discovery** — v3 Should (V3-A3)
- **Cloud servers (India)** — v1 (P3) · ⏳ M4
- **Command palette and search** — v1 (A8) · ✅ 0.1.0
- **Compliance and audit reports** — v1 Could (K4); v2 Must (V2-J3)
- **Components** — v1 Could (A15); v2 Must (V2-F1)
- **Configurable dashboard** — v2 Should (V2-J4)
- **Consumables and low-stock alerts** — v1 (G2) · ✅ 0.2.2
- **Contracts with renewal alerts** — v2 Must (V2-E1)
- **Cost centres, GL codes, multi-currency** — v2 Must (V2-E3); showback v3 (V3-F6)
- **CSV / Excel import with dry run** — v1 (F1) · ✅ 0.2.5
- **CSV export** — v1 (A9, K3) · ✅ 0.2.2; Excel ⏳ M5; PDF v2 Should (V2-J5)
- **Custom fields** — v1 (A3) · ✅ 0.1.0
- **Custom report builder** — v2 Must (V2-J1)
- **Custom roles** — v2 Must (V2-L1)
- **Dashboard (fixed)** — v1 (K1) · 🟡 ✅ 0.2.7, fuller ⏳ M5
- **Data export (full)** — v1 (O7) · ✅ 0.5.1 (built as 0.4.0)
- **Data protection (DPDP) and legal documents** — v1 (O9) · ⏳ M4
- **Departments** — v1 (A12) · ✅ 0.2.4
- **Dependency map / relationships** — v2 Could; v3 Should (V3-C3)
- **Depreciation (straight-line)** — v1 Should (A13) · ⏳ M5; v2 Must; other methods v2 Should (V2-E5)
- **Design-partner kit** — v1 (P9) · ⏳ M4
- **Developer docs, TypeScript client** — v1 (M4) · ⏳ M5
- **Disposal workflow with a certificate** — v2 Should (V2-E10)
- **Dispose, lost and found** — v1 (C6) · ✅ 0.2.1
- **Distributed probes** — v3 Should (V3-A2)
- **Encryption and secrets** — v1 (N9) · ✅ 0.1.0; cloud keys ⏳ M4
- **End-of-life / end-of-support data** — v2 Could; v3 Must (V3-F1)
- **Escalations** — v3 Could (V3-G2)
- **EU data region** — v3 Must (V3-H1)
- **Files and photos** — v1 (A11) · ✅ 0.2.1
- **First-run set-up guide** — v1 (O2) · ✅ 0.5.1 (built as 0.4.0)
- **Generic HTTP / JSON connector** — v2 Should (V2-K5)
- **Google Admin ChromeOS template (CSV)** — v1 (F3) · 🟡 0.2.5
- **Google Admin ChromeOS sync** — v1.1 (V1.1-2); v2 Must
- **Google / Microsoft sign-in** — v1 (N6) · ⏳ M6
- **Google Workspace directory sync** — v2 Must (V2-K2)
- **GPS capture** — v2 Could (V2-C4)
- **Hardware refresh planning** — v2 Could; v3 Should (V3-F4)
- **History (chain of custody)** — v1 (C5) · 🟡 0.2.1
- **Import undo** — v1.1 (V1.1-4)
- **Importers for Asset Panda, Lansweeper, Freshservice** — v2 Should (V2-K4)
- **Inspections and checklists** — v2 Should (V2-D2)
- **Installable web app (PWA)** — v1 Could, parked in v1.1 (V1.1-8)
- **Installed-software inventory** — v2 Must (V2-A2)
- **Intune + Entra ID sync** — v1 Should, moved to v1.1 (V1.1-1); v2 Must
- **IP allow-list** — v2 Should (V2-L3)
- **Isolation between organisations** — v1, never cut (N1) · ✅ 0.1.0
- **ITSM connectors (Jira, Freshservice, ServiceNow)** — v2 Could; v3 Must (V3-C1)
- **Jamf, Kandji, NinjaOne connectors** — v2 Must (V2-K1)
- **Kits; onboarding / offboarding kits** — v2 Must / Should (V2-F3, V2-F4)
- **Kubernetes (Helm) chart** — v2, self-hosted only (V2-N1)
- **Label sheets (PDF)** — v1 (D2) · ✅ 0.2.2
- **Label template editor** — v1.1 (V1.1-5)
- **Languages (3-4 more)** — v2 (V2-L6)
- **LDAP / Active Directory** — v2 Could (V2-K9)
- **Lease tracking** — v1 Could (A15); v2 Should (V2-E9)
- **Licence compliance (installed vs owned)** — v2 Must (V2-B1)
- **Licence records, seats, expiry alerts** — v1 (J1, J2) · ✅ 0.5.1
- **Load test and cost model** — v1 (P8) · ⏳ M6
- **Loaner pool, loan desk, overdue alerts** — v1 (H1, H2) · ✅ 0.2.5, phone 0.3.4
- **Locations (tree), moves** — v1 (B1, B2) · ✅ 0.2.1
- **Low-code forms** — v3 Could, or never (V3-G3; section 8.2)
- **Maintenance schedules (preventive)** — v2 Must (V2-D1); meter-based v3 Could (V3-E4)
- **MCP server** — v2 Could (V2-K10); v3 Should (V3-D6)
- **Model name suggestions** — v2 Should (V2-M2)
- **Model stock and receiving** — v1 (G3) · ✅ 0.2.12
- **Monitoring, alerts, runbooks, status page** — v1 (P5) · ⏳ M4
- **MSP console** — v2 Could, pending demand (V2-L4)
- **Multi-company** — v2 (V2-L4)
- **Multi-packs and suites** — v2 Should (V2-B2)
- **NFC tags** — v2 Could (V2-C5)
- **Notifications (bell, email, digest, rules)** — v1 (L1) · ✅ 0.2.2
- **OAuth2 client credentials** — v2 (V2-K8)
- **Offline mode on the phone** — v2 Must (V2-C1); v1 has the retry queue (E4) · ✅ 0.3.3
- **One Free organisation per person** — v1 (O4) · ⏳ M6
- **Operator console** — v1 (O1) · ✅ 0.5.1 (built as 0.4.0)
- **Organisation lifecycle** — v1 (O6) · ⏳ M4
- **Over-the-air phone fixes** — v1 (R4) · ⏳ M6
- **Parent-child assets** — v1 Could, data only (A14) · 🟡 column exists; v2 Must (V2-F2)
- **Passkeys** — v1.1 (V1.1-7)
- **Penetration test, attack scans, web firewall** — v1 (N11) · ⏳ M6
- **People with or without a login; access** — v1 (B3, B4) · ✅ 0.2.1, 0.2.7
- **Phone app (foundation, sign-in)** — v1 (E1) · ✅ 0.3.1 (🟡 gaps)
- **Phone app connects to the Cloud by default** — v1 (E8) · ⏳ M4
- **Photos on the phone** — v1 (E3) · ✅ 0.3.3
- **Production settings** — v1 (P4) · ⏳ M4
- **Public docs, pricing page, migration guides** — v1 (S3) · ⏳ M6
- **Public sign-up** — v1 (O4) · ⏳ M6
- **Purchase details, warranty date, vendors** — v1 (A10) · ✅ 0.1.0
- **Purchase orders** — v2 Should (V2-E6); v3 Must (V3-E2)
- **Push notifications** — v1 Should (R3) · ⏳ M6; self-hosted relay v1.1 (V1.1-9)
- **Quick-create from an unknown scan** — v1 (E5) · ✅ 0.3.4
- **Quotas** — v1 (O5) · ⏳ M6
- **Reclamation suggestions** — v2 Could; v3 Should (V3-B2)
- **Repair log** — v1 (I1) · ✅ 0.2.2, phone 0.3.4
- **Reports (ten standard)** — v1 (K2) · ⏳ M5
- **Requestable assets and self-service portal** — v2 Must (V2-G1); fuller portal v3 Should (V3-G4)
- **Reservations / booking** — v2 Should (V2-G2); v3 Could
- **Retention, purge, erasure** — v1 (O8) · ✅ 0.5.1 (built as 0.4.0)
- **Retry queue (phone)** — v1 (E4) · ✅ 0.3.3
- **RFID** — v3 Could (V3-I1)
- **Roles and permissions (five built-in)** — v1 (N4) · ✅ 0.1.0
- **Role-restricted status changes** — v1 Should via roles (N4); v2 Must (V2-I3)
- **Rules (when this happens, do that)** — v2 Must (V2-I1)
- **SaaS discovery** — v2 Could; v3 Must (V3-B1)
- **SaaS spend analytics** — v3 Should (V3-B5)
- **Safe upgrades** — v1 (P7) · ⏳ M4
- **SAML single sign-on** — v1 Should (N7) · ⏳ M6 (may slip to v1.1); v2 Must (V2-L2)
- **Saved views** — v1 (A9) · ✅ 0.2.2
- **Scan codes and the label link** — v1 (D1) · ✅ 0.2.1
- **Scheduled and shared reports** — v2 Must (V2-J2)
- **SCIM directory sync** — v1 Could in M6 (N8) · ⏳; v2 Must (V2-L2)
- **SDKs and a PowerShell module** — v1 Could (TS/Python); v2 Should (V2-K7)
- **Security review before real users** — v1 (N11) · ⏳ M4
- **Self-hosted edition** — postponed, on demand (section 2.7); extras v1.1 and v2 (V2-N)
- **Shadow IT / prohibited software** — v2 Could; v3 Should (V3-B3)
- **Sign-in (email, password, two-step)** — v1 (N2, N3) · ✅ 0.1.0
- **Sign-in on its own database account** — v1 (N10) · ✅ 0.5.1 (built as 0.4.0)
- **Signature capture** — v1 Could; v2 Must (V2-C2)
- **Site limits for a person (location scoping)** — v1 Should (B5) · ✅ 0.2.6
- **Slack and Teams** — v1 Should, moved to v1.1 (V1.1-3); v2 Must
- **Snipe-IT importer** — v1 (F5) · ⏳ M5
- **SOC 2** — Type I at the launch (N12) · ⏳; Type II window in v2 (V2-L5); report in hand in v3 (V3-H4)
- **Spare parts through consumables** — v2 Should (V2-D4)
- **Spreadsheet templates** — v1 (F2) · ✅ 0.2.5
- **Status labels** — v1 (A5) · ✅ 0.1.0
- **Stocktake** — v1 (C7, E6) · ✅ 0.3.5
- **Store builds, device tests** — v1 (R1) · ⏳ M3
- **Store submission** — v1 (R2) · ⏳ M6
- **Support console** — v1 (N13) · ⏳ M6
- **Support process** — v1 (P9) · ⏳ M4
- **Switch organisation** — v1 (O3) · ✅ 0.5.1 (built as 0.4.0)
- **TCO (total cost of ownership)** — v2 Must (V2-E2)
- **Thermal label printers** — v2 Should (V2-M1)
- **Two-step verification** — v1 (N3) · ✅ 0.1.0
- **Undo after a hand-over (10 seconds)** — v1 Could (C4) · ✅ 0.2.5
- **USB scanner and typed tags** — v1 (D3) · 🟡 0.2.1
- **Usage signals** — v2 Could; v3 Should (V3-B4)
- **User guides** — v1 (S2) · ✅ drafts 0.2.7
- **Vault / cloud key store** — v2 self-hosted extra (V2-N4) or v3 Should (V3-H2)
- **Vendor contacts and documents** — v2 Should (V2-E7)
- **Visual workflow designer** — v3 Should (V3-G1)
- **Vulnerability / EOL risk view** — v3 (V3-F2)
- **Warranty alerts** — v1 with the licence alerts (J2) · ✅ 0.5.1; warranty reports v2 Should (V2-E8)
- **Web app (shell, themes, accessibility, translation-ready)** — v1 (S1, D5) · ✅ 0.1.0
- **Webhooks (signed)** — v1 (M3) · ⏳ M5
- **Work orders** — v2 Should (V2-D3); v3 Must (V3-E1); on the phone v2 Should (V2-C3)
- **Zapier / Make / Pipedream** — v2 Should (V2-K6)

---

## 8. Open questions and where the sources disagree

### 8.1 Open questions for you (v1.1, v2, v3)

1. **Which connector first in v1.1?** Risk 12 says one connector in the first release; Intune + Entra ID and Google
   Admin are both named for v1.1 [D1, D22].
2. **Pull discovery forward?** Only if more than half of the design partners say it blocks a purchase [D9].
3. **Promise offline mode?** Validate offline needs with beta customers before committing [risk 8, val 6].
4. **MSP console:** a Could until 5 MSP interviews or a beta signal show demand [D6].
5. ~~**Which 3-4 languages first** in v2 [D17].~~ Answered 2026-12-15: six languages in v1 (plan decision 37).
6. **Importer formats:** Lansweeper and Freshservice exports are unverified; check before promising the v2 importers
   [plan 10 item 1].
7. **Plan placement of v2 features 8.2 is silent on:** offline app, licence compliance, kits, components, requests
   and approvals, e-signature. The packaging rule ("no add-ons for core asset tracking") does not say which tier
   [plan 8.2].
8. **SAML/SCIM add-on price:** revisit after the first 10 connections; switch vendor (Keycloak/Ory) if margins break
   [risk 22, D4, D7].
9. **Self-hosted SAML:** a bundled Keycloak broker is proposed; the plan asks for a go/no-go before v2 planning
   [val 7]. Self-hosted SAML/SCIM packaging is not priced (proposed: included in Self-hosted Enterprise, an add-on on
   the Pro band) [plan 8.3].
10. **Build the Self-hosted edition at all?** Only on customer demand; the beta asks whether 3 prospects would pay
    rather than use free Snipe-IT; after a first release, at least 10 paying customers within 6 months or reconsider
    [D20, D29, risk 23].
11. **Launch regions and the EU region:** the beta is in India; confirm launch regions before M6; pull the EU cell
    forward only if early EU sales justify it [D18].
12. **School pricing:** a 30% education discount, or an enrolment-based / flat district plan after talks with 5-8
    district IT staff, because rivals are free or priced by enrolment [D1, plan 8.2].
13. **School fees and student information systems:** validation found K-12 buyers expect fee collection and SIS
    workflows [val market Q6]; no version of the plan includes them.
14. **The beachhead itself:** revisit after the 5-10 beta partners and again after 20; if one vertical dominates,
    ship a vertical template pack, not a separate product [D1].
15. **Is "IT + physical in one tool" real?** The keep/kill measure "at least 6 of 15-20 prospects own both" decides
    how much the v2 maintenance and contracts work matters [D20].
16. **Order inside v2 and v3:** not set by the plan; dates come after the re-estimate [D19].
17. **Add-on gate after v3:** the "X% of Pro customers" threshold for SAM Pro, FAM and CMMS is yours to set
    [plan 13.2].
18. **Open-core and the service desk:** revisit open-core only if community-led growth becomes the main channel [D5];
    reconsider a built-in service desk only if customers keep buying a competitor for ticketing [D12].
19. **Free tier size:** review conversion data 90 days after launch [D14].
20. **Compliance beyond SOC 2:** ISO 27001, HIPAA, GovRAMP only when the pipeline demands it [D15, plan 9].

### 8.2 Where the sources disagree

One line each; this page follows the backlog and STATUS/FEATURES for v1, and the plan for later versions.

1. **Warranty alerts:** the plan says warranty alerts are v2 (Should) [plan 5.2 row 7.5]; the backlog builds them in M5
   with the licence alerts (`M5-LIC-03`).
2. **End-user acceptance:** a v1 Should [plan 5.3] with no milestone story; the backlog parks it in v1.1; a v2 Must
   [plan 5.2].
3. **SAML priority:** the plan makes SAML a Should that may slip to v1.1; story `M6-SSO-01` has no Should tag (so a
   Must by the backlog's rule).
4. **SCIM timing:** the plan's feature table says Won't in v1 and Must in v2 [plan 5.2]; M6 lists the "SAML/SCIM
   add-on" [plan 5.1]; the backlog makes `M6-SSO-02` a Could in M6.
5. **Push notifications:** the plan's sequence puts them in M5 [plan 5.1]; the backlog in M6 (`M6-MOBL-03`).
6. **Passkeys:** "MFA (TOTP/passkeys)" is a v1 Must in the feature table [plan 5.2] and "optional" in the checklist
   [plan 5.3]; the backlog defers passkeys to v1.1.
7. **Depreciation report:** the plan says the depreciation report joins the standard reports in v2 [plan 5.2 row 9.1];
   story `M5-RPT-04` (Should) includes one in M5.
8. **SOC 2 Type I timing:** Type I at the Cloud launch, M6 [D15, plan 9]; the v2 exit criteria still say "SOC 2 Type I
   complete" [plan 5.1].
9. **Multi-company priority:** the feature table marks the multi-company / MSP console row Could in v2 [plan 5.2]; the
   release plan, data model and price table treat multi-company itself as a v2 feature (Pro up to 5 companies)
   [plan 5.1, 7.1, 8.2].
10. **Vault / cloud key adapter:** a v2 self-hosted extra [D27, plan 5.4]; a v3 Should in the feature table [plan 5.2
    row 12.7].
11. **Low-code forms:** Won't in the module map [plan 4 M10]; Could in v3 in the feature table [plan 5.2 row 10.8].
12. **AI name normalisation:** a v3 Could in the registry table [plan 5.2 row 1.4]; a v3 Must in the AI table [plan 5.2
    row 13.9].
13. **Built-in roles:** the plan names Owner, Admin, Asset Manager, Technician/Auditor, Viewer/Employee [plan 5.3]; the
    product has Administrator, Asset manager, Technician, Auditor, Viewer (`M1-AUTH-01`).
14. **Label template editor:** v1.1 by D22 and the backlog; FEATURES' "Not scheduled" list names it without a version.
15. **EAM:** the summary lists "deeper EAM" under v3+ [plan 1]; section 13 allows EAM only on an explicit upmarket
    decision [plan 13, D21].
16. **Region:** D18 says US only at GA; D29 puts the beta in India and leaves the launch regions open.
17. **Dependencies on postponed stories:** `M6-BILL-02` depends on `M4-LIC-02`, and `M4-SHA-04` on `M4-REL-04`, both
    in the postponed Self-hosted edition [PLAN-OVERVIEW, "Where the documents disagree" item 10].
18. **Status pages:** STATUS still says the sign-in database account and the data export are on branches; `main` has
    them (0.4.0). More status-page differences are listed in [PLAN-OVERVIEW.md](PLAN-OVERVIEW.md), "Where the
    documents disagree".
