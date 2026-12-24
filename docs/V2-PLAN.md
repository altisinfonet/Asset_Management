# Version 2, milestone by milestone

_Written 2026-12-16. Status: a proposal for the order of work; no v2 stories exist yet. Dates are set after the Cloud
launch (M6), from the measured pace. The features themselves, their priorities and reasons are in
[PRODUCT-V1-V2-V3.md](PRODUCT-V1-V2-V3.md) section 4 (the `V2-…` ids below); the plan's prices per feature in its
section 4.3._

Version 2's theme: **discovery, licences, contracts, automation and an offline phone app**, plus what larger
organisations need. This page groups those features into milestones that each deliver something customers can use on
their own, in an order that respects what each feature needs first.

## How the order was chosen

1. **Small things first:** v1.1 (the features cut from v1 on purpose) comes before v2, as the plan says.
2. **What sells to larger customers early:** custom roles, SSO and SOC 2 open bigger deals, and SOC 2 Type II needs a
   long observation window, so it starts as early as possible.
3. **Foundations before what builds on them:** kits and components before requests and approvals; the event and
   webhook machinery of v1 before rules; the discovery agent before licence compliance.
4. **The biggest and riskiest piece (the discovery agent) gets its own milestone**, with a security review.
5. **The beta customers can change the order:** discovery moves earlier if more than half of the design partners say it
   blocks a purchase (plan decision D9); offline mode is confirmed with them before it is promised.

Legend: **Must / Should / Could** as in the product plan. ✅ already done in v1. 👤 needs something from the founder.
Sizes are rough: S (days), M (one to two weeks), L (several weeks).

---

## M7 — v1.1: the follow-ups (before v2)

Small features moved out of v1 to make room for the phone app; most become v2 Musts.

| Feature | Priority | Size | Notes |
| --- | --- | --- | --- |
| Microsoft Intune + Entra ID device and user sync (V1.1-1) | Should | M | 👤 a Microsoft 365 test tenant |
| Google Admin (ChromeOS) device sync (V1.1-2) | Should | M | 👤 a Google Workspace test domain |
| Slack and Microsoft Teams notifications (V1.1-3) | Should | S | 🟢 built 2026-12-23, unreleased (in 0.8.13; ED-108) |
| Import undo (V1.1-4) | Should | M | the dry run already exists |
| Label template editor (V1.1-5) | Should | M | |
| End-user acceptance, without e-signature (V1.1-6) | Should | S | 🟢 built 2026-12-24, unreleased (in 0.8.13; ED-109); e-signature comes in M9 |
| Passkeys (V1.1-7) | Could | M | |
| Installable web app (PWA) (V1.1-8) | Could | S | |
| SAML single sign-on, if it slipped from M6 (V1.1-10) | Should | L | 👤 the SSO provider (F-18) |

**Done when:** a school can sync its Chromebooks from Google Admin and its laptops from Intune, gets alerts in Teams
or Slack, and can undo a wrong import.

---

## M8 — Ready for larger organisations

| Feature | Priority | Size | Notes |
| --- | --- | --- | --- |
| Custom roles with location and company scoping (V2-L1) | Must | L | builds on the five roles and site limits of v1 |
| SAML and SCIM live (V2-L2) | Must | L | SAML from M6/M7; SCIM adds automatic user set-up and removal; 👤 the SSO provider |
| IP allow-list for sign-in (V2-L3) | Should | S | |
| Multi-company: several companies in one account (V2-L4) | Should | M | the `company_id` column exists since v1 |
| SOC 2 Type I, then the Type II observation window (V2-L5) | Must | L | 👤 a compliance platform and an auditor (F-20); starts here because Type II needs months |

**Done when:** an IT department of 2,000 people can sign in with Okta or Entra, get accounts created and removed
automatically, give a custom "Helpdesk" role limited to two sites, and receive a SOC 2 Type I report.

---

## M9 — Kits, requests, approvals and automation

| Feature | Priority | Size | Notes |
| --- | --- | --- | --- |
| Components (parts inside a device) (V2-F1) | Must | M | |
| Parent-child assets (V2-F2) | Must | M | the column exists since v1 |
| Kits: laptop + charger + bag as one (V2-F3) | Must | M | |
| Onboarding and offboarding kits (V2-F4) | Should | M | |
| Requestable assets and a light self-service portal (V2-G1) | Must | L | confirmed by the founder 2026-12-04 |
| Reservations / booking (V2-G2) | Should | M | |
| End-user acceptance with e-signature (V2-H1) | Must | M | extends M7's acceptance |
| Rules: "when this happens, do that" (V2-I1) | Must | L | reuses v1's events and webhooks |
| Approvals (V2-I2) | Must | M | used by requests and rules |
| Role-restricted status changes (V2-I3) | Must | S | |
| Automatic actions on a status change (V2-I5) | Should | S | |

**Done when:** a new employee requests a laptop kit, the manager approves, IT hands it out, the employee signs on
screen, and a rule opens a repair when the kit comes back damaged.

---

## M10 — Contracts, finance and maintenance

| Feature | Priority | Size | Notes |
| --- | --- | --- | --- |
| Contracts with renewal alerts (V2-E1) | Must | M | |
| Renewal and expiry automation (V2-I4) | Must | S | uses M9's rules |
| Total cost of ownership (V2-E2) | Must | M | |
| Ledger (GL) codes and cost centres (rest of V2-E3) | Must | M | the multi-currency part ✅ done in v1 (0.8.0) |
| Straight-line depreciation (V2-E4) | Must | — | ✅ done in v1 (M5, financial year since 0.8.0) |
| Other depreciation methods (V2-E5) | Should | S | |
| Purchase orders received straight into assets (V2-E6) | Should | L | |
| Vendor contacts and documents (V2-E7) | Should | S | |
| Warranty reports (rest of V2-E8) | Should | S | the alerts ✅ done in v1 (M5) |
| Lease tracking (V2-E9) | Should | M | |
| Disposal workflow with a certificate (V2-E10) | Should | M | |
| Export to accounting (V2-E11) | Could | M | 👤 which accounting tools customers use |
| Hardware refresh planning (V2-E12) | Could | M | |
| Preventive maintenance schedules (V2-D1) | Must | M | "light" maintenance (D11) |
| Inspections and checklists (V2-D2) | Should | M | |
| Simple work orders (V2-D3) | Should | M | |
| Spare parts through consumables (V2-D4) | Should | S | |

**Done when:** a customer tracks its support contracts and leases with reminders, sees each device's full cost by cost
centre, schedules yearly inspections, and closes a work order that uses spare parts from stock.

---

## M11 — The offline field app

| Feature | Priority | Size | Notes |
| --- | --- | --- | --- |
| Offline mode on the phone: a local database, a sync queue, conflict rules (V2-C1) | Must | L | 👤 confirm the need with beta customers first (plan risk 8) |
| Signature capture on the phone (V2-C2) | Must | S | uses M9's e-signature |
| Work orders on the phone (V2-C3) | Should | M | uses M10's work orders |
| GPS capture (V2-C4) | Could | S | |
| NFC tags (V2-C5) | Could | M | |
| Thermal (Bluetooth) label printers (V2-M1) | Should | M | 👤 a test printer |

**Done when:** a technician counts a basement store room with no signal, hands out two devices with signatures,
closes a work order, and everything appears on the web once the phone is back online.

---

## M12 — Discovery and software licence compliance (the v2 headline)

| Feature | Priority | Size | Notes |
| --- | --- | --- | --- |
| Discovery agent for Windows, macOS and Linux (V2-A1) | Must | L+ | the largest engineering and security piece: its own security review and signed installers; 👤 code-signing certificates (Windows, Apple) |
| Installed-software inventory (V2-A2) | Must | L | |
| Network (agentless) scanning (V2-A3) | Could | L | a Must in v3 |
| Licence compliance: installed versus owned (V2-B1) | Must | L | needs A2 |
| Multi-packs and suites (V2-B2) | Should | M | |
| Usage signals, SaaS discovery, reclamation suggestions (V2-B3) | Could | L | grows in v3 |
| Device-management connectors: Jamf, Kandji, NinjaOne, with Intune (V2-K1) | Must | L | 👤 test accounts for each |
| Google Workspace directory sync (V2-K2) | Must | M | extends M7's Google Admin sync |
| End-of-life / end-of-support data (V2-M3) | Could | M | |

**Done when:** an organisation installs the agent on 50 computers, sees their hardware and software appear by
themselves, and gets a report of which programs are installed more often than licensed. **This milestone moves earlier
if the design partners ask for it (D9).**

---

## M13 — Reports, integrations and the developer platform

| Feature | Priority | Size | Notes |
| --- | --- | --- | --- |
| Custom report builder, no SQL (V2-J1) | Must | L | |
| Scheduled and shared reports (V2-J2) | Must | M | |
| Compliance, audit and depreciation reports (V2-J3) | Must | M | |
| Configurable dashboard (V2-J4) | Should | M | |
| PDF export of reports (V2-J5) | Should | S | |
| BI export (V2-J6) | Could | M | |
| Slack and Teams as standard (V2-K3) | Must | S | from M7 |
| More importers: Asset Panda, Lansweeper, Freshservice (V2-K4) | Should | M | 👤 sample exports (formats unverified) |
| Generic HTTP/JSON connector (V2-K5) | Should | M | |
| Zapier / Make / Pipedream apps (V2-K6) | Should | M | 👤 developer accounts on those platforms |
| SDKs and a PowerShell module (V2-K7) | Should | M | the docs site and API reference exist (0.8.3) |
| OAuth2 client credentials for integrations (V2-K8) | — | M | |
| LDAP / Active Directory (V2-K9) | Could | M | only if customers ask |
| MCP server for AI assistants (V2-K10) | Could | S | |
| Model name suggestions (V2-M2) | Should | S | |
| AI help with import matching (V2-M4) | Should | M | |

**Done when:** a finance manager builds a "laptops by cost centre" report without help and receives it every Monday by
email, and a customer connects Asset Tracker to Zapier in ten minutes.

---

## Already moved into v1 (nothing left to build in v2)

- **Six languages** including Arabic, right to left (V2-L6): done in 0.8.0-0.8.2 (plan decision 37).
- **Several currencies** (the currency part of V2-E3): done in 0.8.0.
- **Straight-line depreciation** (V2-E4): done in M5.
- **Warranty alerts** (the alert part of V2-E8): done in M5.

## Only if the Self-hosted edition is built

Kubernetes (Helm) chart, air-gapped install for Enterprise, self-hosted SAML and SCIM through a bundled Keycloak
broker, an optional Vault / cloud key-store adapter (V2-N1 to N4). Not scheduled; the Self-hosted edition is postponed
until customers ask for it.

## v2 is complete when (the plan's exit criteria)

1. The discovery agent is generally available on Windows, macOS and Linux.
2. The phone app works offline (a local database and a sync queue with conflict rules).
3. The licence compliance report is used by 30 % of Pro customers.
4. SAML and SCIM are live.
5. SOC 2 Type I is complete and the Type II observation window is running.

## What the founder needs to provide across v2

- **M7:** Microsoft 365 and Google Workspace test tenants.
- **M8:** the SSO provider (F-18); a SOC 2 compliance platform and auditor (F-20).
- **M10:** which accounting tools customers use.
- **M11:** confirmation from beta customers that offline mode is needed; a Bluetooth label printer for testing.
- **M12:** code-signing certificates for Windows and Apple; Jamf, Kandji and NinjaOne test accounts.
- **M13:** sample exports from Asset Panda, Lansweeper and Freshservice; Zapier/Make developer accounts.
