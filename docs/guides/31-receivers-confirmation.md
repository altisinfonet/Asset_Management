# The receiver's confirmation

When you hand a device to somebody, Axemtra can ask them to confirm "yes, I got it". The answer is kept with the
hand-over, with the time and the way it was given, so later nobody has to argue about who received what. The receiver can
answer from an e-mail, without an account, or on your screen while you hand the device over. The example is Riverside
School, where Rahul Das gives a Chromebook, **CB-014**, to Asha.

**Who can do this:** turning the setting on needs Administrator or Asset manager. Asking, sending the link again,
confirming on your screen and marking a report as sorted need the right to check assets out (Administrator, Asset
manager, Technician). Everybody who can see the asset can read the answer.
**How long it takes:** one minute to set up; a few seconds for each receiver.

This guide describes a feature of version **0.8.13**, on every plan. It has no screenshots yet; the words in **bold**
are the labels on the screen.

## Before you start

- **The receiver is a person.** Only a hand-over to somebody in **People** can be confirmed. A check-out to a location or
  to another asset, and accessories and consumables, are never asked.
- **An e-mail address, for the e-mail way.** The receiver needs no login, only an address on their person page. Without
  one, they confirm on your screen.
- **Students get the e-mail too**, like anybody with an address. This is different from loan reminders, which skip
  students unless you choose otherwise. If your school should not mail pupils, confirm on screen and leave their
  addresses empty, or do not ask.

## Part 1: Turn it on

Open **Settings**, **Organisation**, **Check-out defaults** (the same choice is under **Loaners**, **Pools**, **Loan
defaults**). Under **Ask the receiver to confirm**, choose:

| Choice                   | What happens                                                       |
| ------------------------ | ------------------------------------------------------------------ |
| **Off** (the start)      | Nobody is asked, unless you tick the box for one hand-over.        |
| **For these categories** | Tick the categories, for example Chromebooks. Choose at least one. |
| **Always**               | Every asset handed to a person is asked for.                       |

Press **Save defaults**.

## Part 2: Hand over an asset

### The tick box

When you check out or transfer to a person, the window shows **Ask Asha to confirm**. It is already ticked or unticked
from the setting. You can change it for this one time.

- **Several assets at once:** the box is ticked when at least one of them would be asked. Leave it alone and each asset
  follows its own category. Touch it and your choice counts for all of them. Each asset that is asked sends its own
  e-mail.
- **Scan mode** on the web follows the setting. There is no box.
- **The loaner desk** and the phone's quick loan follow the setting. There is no box.
- **Imports, API scripts and older phone apps** that do not say they want a confirmation are **not asked**. So a first
  import does not send hundreds of e-mails.

After one asset is checked out or transferred on the web and confirmation is asked, the window says **Waiting for Asha
to confirm**. Under it: **We e-mailed Asha a link.** or **Asha has no e-mail address.** Press **Done**, or **Let Asha
confirm now** to hand them your screen. After a bulk action or a scan, use the asset page.

On the phone, the box is the same. Without a connection the phone uses the setting it read last. If that setting is
**For these categories** and the phone cannot see the asset's category, the box starts ticked. If the phone has never
read the setting, the box starts unticked and says **Couldn't read your organisation's setting. Tick to ask Asha to
confirm.** The done
screen says whether a link was e-mailed or the person has no e-mail address, and offers **Let Asha confirm now**. **Undo**
is still there when you come back. If the check-out is waiting to be sent because you are offline, the screen says
**You can confirm once this is sent**. After it has synced, use **Confirm on this screen** on the asset.

## Part 3: How the receiver answers

### By e-mail

The receiver gets one e-mail in your organisation's language:

- Subject: **Please confirm you received CB-014 (Chromebook 04)**.
- "Rahul Das gave you CB-014 (Chromebook 04) on 23 Dec 2026. Please confirm you received it."
- One button, **Open**, and the day the link stops working.

**Opening the link changes nothing.** It only shows a page with your organisation's name, the asset (tag, name and model),
who handed it over and when. The page does not show the receiver's name or e-mail address. No sign-in is needed. The
receiver then presses one of two buttons:

- **I received it**, or
- **This isn't right**, writes what is wrong in **What's wrong?** if they like (up to 500 characters), and presses
  **Send**.

The link works **once**, for **14 days**. It also stops working when the hand-over ends (returned, transferred or undone),
when it was answered on your screen, or when a newer link was sent.

### On your screen

Choose **Let Asha confirm now** after the check-out, or later **Confirm on this screen** on the asset page. Turn the
screen towards the receiver. They see "Rahul Das is giving you CB-014", tick **I received CB-014**, type **Your name**
and press **Confirm**. For a problem they type their name, press **This isn't right**, write what is wrong if they like,
and press **Send**.

Axemtra records the typed name, the time, whether it was the web or the phone, and **your account**: the screen says
"This is recorded with Rahul Das's account." The typed name is not a signature.

## Part 4: See what was answered

### On the asset page

The **Where and who** card shows one line:

- **Waiting for confirmation · link sent** and the date. It can also say **link not sent yet** or **not sent: no e-mail
  address**.
- **Confirmed by** the typed name **(on Rahul Das's screen)** and the date and time, or **Confirmed by e-mail link**.
- A red **Reported as not right by Asha**, with their words.
- After a report that was confirmed later, a second line under **Confirmed by**: **Earlier report:** with their words.
- **Sorted by** a user and a date.

While it is waiting or reported, the buttons are **Confirm on this screen** and **Send the link again**. A reported
hand-over also has **Mark as sorted** (see Part 5). **Send the link again** e-mails a new link; the old one stops
working. It needs an e-mail address, and it can be pressed only a few times in a short while for one address.

The phone's asset card shows **Waiting for confirmation** or the report, with **Confirm on this screen**. After a report
is marked as sorted, it shows **Sorted by** and no button. A confirmed hand-over shows no line on the phone, unless there
was an earlier report: then it shows **Earlier report:** with the words. Sending the
link again and marking as sorted are done on the web.

The **History** tab shows **Receipt confirmed**, **Reported as not right** and **Report marked as sorted**, with the way
(on the spot, or by e-mail link) and the time.

### In the asset list

In **Assets**, the filter **Confirmation** shows the hand-overs that are **Waiting** or **Reported as not right**. Save it
as a view to open it again with one click.

## Part 5: "This isn't right"

A report **changes nothing by itself**: the asset stays checked out to the person. The user who checked it out and the
Administrators are told, in the bell, by e-mail and on their phone if they turned phone notifications on: **Hand-over of
CB-014 ... reported as not right**, with the person's words. Then somebody sorts it out:

- **Fix the hand-over:** check the asset in and check out the right one.
- **Ask again:** **Confirm on this screen** or **Send the link again**, for example after you gave them the missing
  charger. A later confirmation makes the hand-over confirmed. The words of the report stay with it, shown as **Earlier
  report**, and both answers stay in the history (the history never holds the words).
- **Mark as sorted:** the report stays on record with your name and the date, and leaves the **Reported as not right**
  filter. The hand-over does **not** count as confirmed, and it takes no further answer.

## What undo does

- **Undo a check-out:** the hand-over is closed. It stays in the records with its answer, and its link no longer works.
- **Undo a check-in or a transfer:** the earlier hand-over comes back with its earlier answer. A hand-over that was still
  waiting stays waiting, but its old link is dead: press **Send the link again**. Undo sends no e-mail.
- A confirmation does not stop you from using **Undo** on the check-out while the Undo button is on the screen.

## If something goes wrong

| What you see                                          | What to do                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| "Asha has no e-mail address."                         | Add the address on their person page and press **Send the link again**, or let them use **Confirm on this screen**. |
| The receiver finds no e-mail                          | Ask them to look in the spam folder. Check the address on their person page, then press **Send the link again**.    |
| "This link has expired. Ask Rahul Das for a new one." | The link is older than 14 days. Press **Send the link again**.                                                      |
| "This link is not valid."                             | A newer link was sent, or the hand-over was answered on screen. Use the newest e-mail, or check the asset page.     |
| "This link was already used."                         | The answer is recorded. If it needs to change, a report can still be confirmed on screen or with a new link.        |
| "This hand-over has ended."                           | The asset was returned, moved on, or the action was undone. Nothing to confirm.                                     |
| "The link was sent to this address too often."        | Wait a few minutes, or use **Confirm on this screen**.                                                              |
| "Too many tries. Try again in a few minutes."         | Too many wrong links were opened. Wait a few minutes, then try again.                                               |
| Did a mail scanner confirm it?                        | No. Many mail systems open links to check them. Opening only shows the page; an answer needs a button press.        |

## Related guides

- [Set up your organisation](12-set-up-your-organisation.md)
- [Run a loaner day](04-run-a-loaner-day.md): loans from a pool ask the borrower too, as the setting says.
- [People and logins](07-people-and-logins.md): e-mail addresses and roles.
- [Phone notifications](29-phone-notifications.md)
