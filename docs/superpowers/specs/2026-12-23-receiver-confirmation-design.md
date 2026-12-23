# Receiver's confirmation (V1.1-6, end-user acceptance without e-signature)

Status: draft for the founder, 2026-12-23. Decided by the founder: both ways (e-mail link and on the spot, "C"); a
"This isn't right" answer alerts people and changes nothing by itself. Everything else marked _(my call)_ is a proposal.

## Why

When an asset is handed to someone, the receiver confirms "yes, I got it". The confirmation is stored with the hand-over,
so later nobody can say "I never received that laptop". Schools (the first customers, India) hand Chromebooks to
students, many of whom have no e-mail address; staff and contractors usually have one. It is also how the product
spreads inside an organisation: every receiver sees it. A signature comes later (V2-H1, e-signature in v2).

Success: a school can require confirmation for its Chromebooks, a student confirms on the teacher's screen in a few
seconds, a member of staff confirms from an e-mail without an account, and the asset page shows who confirmed, when and
how. A wrong hand-over is reported to the right people within minutes.

## Goals

- Ask the receiver to confirm when an asset is checked out to a **person** (also loans from a loaner pool and transfers
  to a person).
- Two ways: an **e-mailed link** (no login) and **on the spot** (the staff member's screen, web and phone).
- The answer is stored on the hand-over: confirmed or reported as not right, when, how, and (on the spot) the name the
  receiver typed and the staff account that held the screen.
- "This isn't right" alerts the person who checked it out and the administrators; the asset stays checked out.
- See and find hand-overs waiting for confirmation or reported as not right.

## Non-goals

- A signature, a drawing, a photo of the receiver (v2, V2-H1).
- Accessories (quantity check-outs), check-outs to a location or to another asset _(my call: the receiver is a person
  holding one asset; accessories can follow)_.
- Automatic reminders _(my call: staff send the link again by hand; an automatic reminder is a later option)_.
- Undoing the check-out from the receiver's answer (founder: a person fixes it).
- Confirmation by the receiver's own login inside the app (a link works for them too).

## Anti-goals

- A mail scanner that opens links must never confirm anything: opening the link only shows the page; a button press
  confirms.
- A link must never work for another hand-over, after the hand-over ended, after it was used, or after it expired.
- No personal data beyond what the hand-over already holds; the e-mail and the page show the asset, the organisation and
  who handed it over, nothing else.

## How it works

### When confirmation is asked

- Organisation setting **Ask the receiver to confirm** in the custody settings (`GET/PUT /v1/settings/custody`,
  `tenant.settings.custody`, shown in Settings > Organisation with the other custody defaults): **Off** (default),
  **For these categories** (a list of asset categories), **Always**. _(my call: stored in the settings JSON, not a new
  category column, so no category screen change.)_
- On each check-out to a person, the dialog shows **Ask Asha to confirm** ticked or unticked from the setting; staff can
  change it for that check-out (`acceptance_required`, already in the check-out schema). The same in bulk check-out,
  transfer to a person and lending from a pool (the pool desk follows the setting; no tick box there _(my call)_).
- A ticked check-out sets the hand-over to **Waiting for confirmation** (`acceptance_state = 'pending'`).
- The setting is applied by the screens (web dialog, phone, pool desk), which send `acceptance_required` explicitly. A
  check-out that arrives without the flag (CSV import, API clients, older phone apps) is **not asked** _(my call: a
  school's first import must not send hundreds of mails or fill the Waiting list with old hand-overs)_.

### The e-mail way

- If the person has an e-mail address, the check-out sends one mail in the organisation's language: "Rahul Das gave you
  CB-014 (Chromebook 04) on 23 Dec 2026. Please confirm you received it." with one button, **Open**. _(my call: one
  button that opens the page; the choice is made on the page, so a mail scanner can't press it.)_
- The page (`/confirm-receipt?token=…`, no login, the app's look, the organisation's name and language) shows the asset
  (tag, name, model), who handed it over and when, and two buttons: **I received it** and **This isn't right** (with an
  optional "What's wrong?" box, 500 characters).
- The link works once, for 14 days, and stops working when the hand-over ends (returned, transferred, undone) or was
  already answered on the spot. An expired or used link says so in one sentence and names who to ask.
- Built like the invitation link: a random token, only its hash stored with the tenant and the hand-over, resolved before
  the tenant is known, then everything under the tenant's row security; a public GET to show, a public POST to answer;
  throttled per address like the password-reset link.
- People who are students: the mail goes to them like anyone with an address _(my call: the organisation chose to ask;
  unlike loan reminders there is no "not students" default)_.
- Staff can press **Send the link again** on the asset page (a new link; the old one stops working) and see when it was
  last sent.

### The on-the-spot way

- Right after a check-out that asks for confirmation, the web dialog's success view and the phone's done screen show
  **Let Asha confirm now**. It opens a hand-over screen meant to be turned towards the receiver: the asset, "Rahul Das is
  giving you CB-014", a tick box **I received CB-014**, a **Your name** box (must not be empty), **Confirm**, and a small
  **This isn't right** link with the same "What's wrong?" box.
- It is also on the asset page while the hand-over is waiting (**Confirm on this screen**), so staff can do it later.
- Stored: the typed name, the staff account whose session it was, the device kind (web or phone), the time. The page
  says plainly it is recorded with the staff member's account.
- Phone, offline: a queued check-out can't be confirmed until it has synced; the done screen says "You can confirm once
  this is sent" and the button appears on the asset page after sync.

### What staff see

- Asset page, **Where and who**: "Waiting for confirmation · link sent 23 Dec" (with Send the link again / Confirm on this
  screen), "Confirmed by Asha (on Rahul's screen), 23 Dec 10:42", or a red "Reported as not right by Asha: <their
  words>".
- History: two new events, **Receipt confirmed** and **Reported as not right**, with the way and the time.
- Asset list: a **Confirmation** filter (Waiting, Reported as not right) and saved views can use it.

### "This isn't right"

- The hand-over is marked **declined**; the asset stays checked out; nothing else changes.
- A new notification **A hand-over was reported as not right** (bell and e-mail by default) to the user who checked it out
  and to the administrators (`organisation:manage`), with the asset, the receiver and their words, and a link to the asset.
- A person then fixes it (check in, check out the right asset), or uses one of these on the asset page _(my call)_:
  - **Confirm on this screen** or **Send the link again**: the receiver can still confirm the same hand-over (they pressed
    it by mistake, or the problem was fixed without a new check-out, e.g. the missing charger was handed over). A later
    confirmation replaces the report; both stay in history.
  - **Mark as sorted**: the report stays on record with "Sorted by <user>, <date>", leaves the "Reported as not right"
    filter, and the hand-over does not count as confirmed. Recorded in history.
- States: not asked → waiting → confirmed; waiting → reported → confirmed (by a later answer) or sorted.

### Ending a hand-over

- Check-in, transfer and undo end the hand-over: an open link stops working.
- Undo of a **check-out** removes the hand-over, its answer and its link.
- Undo of a **check-in or transfer** restores the earlier hand-over with its earlier answer _(my call: it is the same
  physical hand-over, so its proof must not be lost)_: all answer fields are copied, not only `acceptance_state` (today
  only that field is copied). A restored hand-over that was still waiting stays waiting, but its old link is dead; staff
  can press Send the link again. No mail is sent by the undo itself.
- A confirmation changes only the hand-over, not the asset's version, so the check-out's undo toast keeps working.

## Data

- `app.assignment`: new columns for the answer: when, how (`email` | `on_the_spot`), the typed name, the staff user (on
  the spot), the receiver's words, link last sent at; the existing `acceptance_state`. Expand-only migration in the next
  free range.
- A token table like `identity.invitation_token`: token hash, tenant, assignment, expiry, used at. Tokens are deleted 30
  days after expiry.
- Data inventory: the typed name and the receiver's words are personal data of the receiver, kept with the hand-over;
  part of the data export and the erasure of a person.

## Plans and permissions

- All plans _(my call: it is how the product spreads inside a school)_.
- Changing the setting: `catalog:manage` (as the other custody settings). Asking, sending again, confirming on the screen,
  marking as sorted: whoever may check the asset out (`asset:checkout`). Support sessions follow the existing rules.

## Seven languages, accessibility

- Mail, page, dialog and notification texts in en, hi, es, fr, de, ar, bn (Latin digits); the public page works on a
  phone, in RTL, and passes axe.

## Testing

- API: the token can't be guessed or reused, works once, expires, dies when the hand-over ends, a GET never answers, the
  wrong tenant can't see it, throttling; on the spot needs `asset:checkout` and a typed name; declined notifies the right
  people; undo resets; the list filter.
- Web and phone: the tick box follows the setting; the on-the-spot screen; the public page; the asset page states.
- Fake mail (Mailpit in tests) for the e-mail way.

## Docs

User guide (new, receiver's confirmation; plus the check-out guide), the organisation settings guide, the API docs, the
data inventory, changelogs, VERSION, FEATURES, STATUS, AUDIT, a decision record, a LEARN lesson (one-time links and why a
mail scanner must not be able to press a button).

## Left to the builder

Column and table names, the migration number, the exact endpoint paths (follow the custody and invitation patterns),
how the success views are laid out, the throttle numbers (copy password reset), whether bulk check-outs to one person send
one mail per asset (acceptable for now) or one combined mail.
