# M4 Cloud beta acceptance — your sign-off with at least 5 partners

> **Planned — proposed grouping, not yet built; the founder decides.** [PLAN-OVERVIEW.md](../PLAN-OVERVIEW.md) section
> 2 lists this step after 0.4.4 ("Then your Cloud beta acceptance with at least 5 partners") without a version number
> of its own. It is your acceptance of the whole M4 milestone, not a separate build.

**Milestone:** M4 — Cloud beta · **Story:** `M4-CLD-04` · **Your tasks:** 👤 F-10, F-26

## 1. Goal and why it comes in this order

M4 is the **first release to real users** (decision 29, "Cloud first"). This step is where you check, on the real
beta at the final web address, that the whole M4 promise holds, and sign it off. At least 5 design partners must have
signed in from the web and the phone.

**Why last.** It depends on **every Cloud beta story** (0.4.0 to 0.4.4) and on signed partners (F-10).

## 2. What you will do

You run the M4 "done when" script yourself on the production beta (`M4-CLD-04` · Must):

1. In the **operator console**, create a design partner's organisation and invite its owner (built in 0.4.0).
2. The owner **accepts the invitation** and walks the **first-run set-up guide** (0.4.0).
3. The owner **imports a spreadsheet** (M2).
4. The owner **prints labels** whose QR codes carry the **final web address** (0.4.2).
5. Someone **scans one label with the phone app**, which connects to the Cloud by default (0.4.2; installed from
   TestFlight or Play testing, 0.3.8).
6. A person with **logins in two organisations switches** between them on the web and on the phone (0.4.0).

## 3. What is checked behind the scenes

The M4 "done when" also lists what must be true operationally:

- a **timed restore** of the managed database into a fresh copy has passed and is recorded (0.4.3);
- a **forced failure** (API down, an error spike) reaches your phone within minutes (0.4.3);
- **error tracking and uptime checks** are live (0.4.3);
- the **isolation tests pass** against the beta through PgBouncer (0.4.3);
- the **internal security review** is done (0.4.4);
- the **privacy notice, terms and DPA** are published (0.4.4);
- **at least 5 design partners** use the beta from web and phone.

## 4. Done when

- [ ] You ran the "done when" script above on the production beta and signed it off.
- [ ] At least 5 design partners have signed in from the web and the phone.
- [ ] The operational checks above are all recorded.

## 5. What you must provide first

| Task | What                                                                      | Blocks without it |
| ---- | ------------------------------------------------------------------------- | ----------------- |
| F-10 | 5-10 signed design partners, recruited before M4                          | This acceptance   |
| F-26 | Half a day to a day blocked for the acceptance session, with real data    | Closing M4        |
| F-17 | The payment provider decision (Stripe, Razorpay or both) is due during M4 | Billing in M6     |

Everything the earlier M4 versions need from you (F-03, F-11, F-16, F-19, F-22, F-27, F-29, F-31) must be done by now.

## 6. Rough size

`M4-CLD-04` · Size S · Owner **Founder**. About half a day of your time by the backlog's weights, plus partner
coordination.

## 7. Open questions and decisions for you

1. **What counts as "use":** the backlog says at least 5 partners "have signed in from web and phone"; the plan says "at
   least 5 partners use it". You decide how strict the check is.
2. **Keep/kill measures** (decision 20, collected through the partner kit of 0.4.4): import success on real data, the
   phone-versus-web scanning comparison, willingness to pay compared with hosted Snipe-IT, and whether partners would
   pay for a Self-hosted edition rather than free Snipe-IT. They feed pricing (F-23) and the Self-hosted decision.

## 8. Not in M4

Billing, public self-serve sign-up, quotas and the support console (M6); store submission (M6; partners use TestFlight
and Play test builds); the external penetration test and web firewall (M6); SAML/SCIM and Google/Microsoft sign-in
(M6, unless a partner needs Google/Microsoft earlier); the Self-hosted edition.

## 9. Links

- Backlog: [05_backlog.md](../05_backlog.md) section 5 (exit criteria and `M4-CLD-04` in epic E4.8); F-10, F-26 in
  section 8.
- Plan: [PLAN-OVERVIEW.md](../PLAN-OVERVIEW.md) section 6 (M4 "done when").
- Checklist so far: [acceptance/m4-checklist.md](../acceptance/m4-checklist.md) (the 0.4.0 sections).
- Previous: [0.4.4 — Data protection, security review and partners](v0.4.4.md) · Next:
  [0.5.1 — Software licences](v0.5.1.md)
