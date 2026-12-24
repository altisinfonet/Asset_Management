# Sales demo organisation with a reset button: design

Status: approved by the founder (2026-12-24); approach A and the mail rule chosen by the founder. Builds on the App Review demo organisation (M6-MOBL-01, ED-95).

## Intent

The founder shows Axemtra to prospective customers by sharing their screen in a meeting. They need an organisation on
the live service (app.axemtra.com) that is already full of realistic fake data, the same data the local Acme
organisation has. After a demo, one button puts it back the way it was.

Only the founder uses it (founder, 2026-12-24). Customers do not get their own logins to it.

## Goals

- **One organisation:** "Axemtra Sales Demo", on the live service. It is created with one command in the Coolify
  Terminal and filled with the same generator as the local demo data (`seedTenantData`: locations, people, 200 assets
  with custody, repairs, stock, a loaner pool and loans, licences, an open stocktake). The fake dates are relative to the
  moment of the reset, so "due tomorrow" and "overdue" always look current.
- **The founder signs in as its Owner**, so every screen can be shown: settings, users and roles, the plan and billing
  pages, receiver's confirmation, integrations.
- **A reset button:** **Reset demo data** in the operator console (app.axemtra.com/operator), on the Organisations
  screen. It shows only for this organisation and asks for confirmation first. A reset finishes in seconds and leaves
  the same data every time.
- **No automatic reset.** The founder can prepare something before a meeting and it stays until they press the button.

## Non-goals

- Logins for customers to try it themselves; a public "try the demo" link.
- More than one sales demo organisation.
- Changing the App Review demo organisation: its reviewer login, its nightly reset and its rules stay as they are.

## Anti-goals: these would make it a failure even if it works

- A reset touches any other organisation. It is refused unless the organisation carries the sales demo mark.
- A demo click costs real money or reaches a real outside party:
  - a real payment or plan change;
  - an e-mail to a real person;
  - a real Slack or Teams message.
- Somebody other than an operator can reset it.
- The demo login is weaker than a normal login while it holds the Owner role on the public internet.

## Constraints

- Follow the App Review reset: `apps/api/src/app-review/reset.ts`.
  - **Delete:** as the retention role, under the organisation's own RLS context, in one statement.
  - **Write again:** as the runtime role, in the organisation's tenant transaction.
  - **Sign-in rows:** handled with the sign-in pool.
- **The mark:** `app.tenant.settings.sales_demo = true`. Only the CLI sets it, and no endpoint writes it. This is the
  same pattern as `app_review`.
- **The operator endpoint** lives behind the existing operator guard, which needs an operator session with two-step
  sign-in. Every reset writes an operator audit row.
- **Shared rules:** Pro plan, like the other demo organisations (ED-77), given through the normal plan table. The
  migration is expand-only if one is needed at all; the mark lives in the existing settings JSON. No new npm package.
  Texts in the 7 languages (en, hi, es, fr, de, ar, bn), with Latin digits in Bengali.

## Approaches considered

- **A. A separate sales demo organisation, reset from the operator console (chosen by the founder, 2026-12-24).** It
  shows the whole product, never clashes with the App Store reviewers, and needs one press in a screen the founder
  already uses. It costs a medium-sized piece of work: the reset code made general for two kinds of demo.
- **B. Reuse the App Review organisation and only add the button.** Rejected:
  - its login has the limited "Asset manager" role, so settings, users and billing cannot be shown;
  - it resets every night;
  - an App Store reviewer could be using it during a meeting.
- **C. Reset by typing a command in the Coolify Terminal, with no button.** Rejected: the founder asked for a button,
  and opening Coolify before each demo is friction.

## The design

1. **CLI command `demo:sales-tenant [--slug sales-demo] [--email <email>] [--reset] [--new-password]`.** This mirrors
   `demo:review-tenant`.
   - **It creates** "Axemtra Sales Demo": Pro, marked `sales_demo`, with ONE login holding the Owner role.
   - **The password** is printed once on the terminal. The login can turn on two-step sign-in, and the founder should
     do that straight away.
   - **`--reset`** does the same as the button.
   - **`--new-password`** sets and prints a fresh password.
   - **Refusals:** a slug that already belongs to an unmarked organisation is refused. The command also refuses to
     mark an organisation that is already marked `app_review`, and the reverse.
2. **The reset keeps:**
   - the organisation, its company, roles and status labels;
   - the Owner's login, with its role, notification choices, phones, sessions and two-step sign-in;
   - label templates, the plan, plan usage, onboarding and daily-job ledgers, the mail queue and support access.

   **It deletes** everything else in schema `app`, then writes the demo data again. This is the App Review list,
   except that the second factor is kept.
   **Builder check, my call:** the reset ALSO restores the kept settings to the demo defaults: the organisation's
   name, settings, language, currency, branding and company, roles (custom roles are removed), status labels,
   notification rules and label templates. Only the Owner's login is carried over. Reason: "put it back the way it was"
   means everything. Also, the seed looks status labels up by name, so a renamed label would otherwise break every
   later reset. The wipe and the refill must either both succeed or both be undone, so that a failed refill never
   leaves the demo empty.
3. **Operator API: `POST /operator/organisations/{id}/demo-reset`.** **Builder check, my call:** the internet-facing
   API has no retention role (ED-62), and it should stay that way. So the endpoint only queues a reset job for the
   scheduler, which has that role, and answers `202`. The console shows "Resetting…", then "Done" with the time, or
   "Failed" with the reason. The audit row and the counts come from the job.
   - It returns `409` with a sentence when the organisation is not marked `sales_demo`. The App Review organisation
     keeps its own CLI and nightly reset and is not offered here.
   - It returns `200` with how many records it wrote.
   - It writes an operator audit row with the operator, the organisation and the counts.
   - Two resets at the same moment: the second waits or is refused. It never runs half-way.
4. **Operator console:**
   - The Organisations list shows a **Demo** badge on the marked organisation.
   - Its detail dialog has **Reset demo data**. The confirmation says: "This deletes everything in Axemtra Sales Demo
     and fills it with fresh demo data. Your Owner login stays."
   - After a reset it shows "Done: demo data reset" with the time.
5. **Safety inside the demo:**
   - **Paying and changing the plan are refused** in an organisation marked `sales_demo`, with a sentence: "This is the
     demo organisation; payments are switched off." The plan and billing pages can still be shown.
   - **E-mail (founder, 2026-12-24): mail only to the founder's own address.** In an organisation marked `sales_demo`,
     an e-mail is sent only when its recipient is the Owner login's address, compared case-insensitively. Every other
     recipient is dropped quietly before it reaches the mail provider. The drop is counted in the mail outbox, with no
     address logged. The Owner login should therefore use an address the founder reads (`--email`). This covers every
     mail the organisation causes: receipt links, invitations, notifications and exports. The fake people's addresses
     also stay on the reserved `.example` domain (RFC 2606).
   - **No live integrations:** the seed creates no Slack, Teams or webhook connections.
   - **Builder check, my call:** actions that a reset cannot undo are refused in the demo, each with a sentence:
     - cancelling or deleting the organisation;
     - deleting the Owner's own account;
     - creating or joining another organisation (as in App Review).
6. **Docs:** a decision record (ED-110), a short operator runbook section, the operator guide in `docs/guides`, the
   changelogs, STATUS and FEATURES, AUDIT (the new destructive operator action) and a LEARN lesson on "seed data and
   resettable demo environments".

## Left to the builder

- Whether to share code with the App Review reset through a parameter (the kind of demo) or through two thin wrappers
  around a common core. Either is fine if the App Review behaviour and its tests stay unchanged.
- How the reset copes with logins and API keys created during a demo. The recommendation is to delete every login
  except the Owner's, and every API key and invitation.
- Where exactly the badge and button sit in the existing operator Organisations screen.
