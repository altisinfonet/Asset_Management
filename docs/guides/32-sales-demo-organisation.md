# The sales demo organisation

This guide is for the **operator**: our own team, who show Axemtra to people who are thinking of using it. The sales
demo is an organisation called **Axemtra Sales Demo**, already full of made-up data, that you can put back to how it
was with one button. Customers do not get logins to it.

- Written for **version 0.8.13** (unreleased).

## Before you start

- You need to sign in to the operator console for the reset button.
- The demo organisation is created once by your engineer, with a server command.
  Give them **an e-mail address you read**: it becomes the demo's sign-in, and the only address the demo sends mail to.
- You get a password that is shown **once**. Sign in, then turn on two-step verification straight away under
  **Account** > **Security** ([how](07-people-and-logins.md#two-step-verification)).

The demo has one login, its **Owner**, who is an Administrator, so you can show every screen. It is on the **Pro** plan
at no cost.

## What the demo holds

Sites, buildings and rooms; departments and people; 200 assets plus 10 loaner laptops with their hand-overs and repairs;
accessories and consumables with stock; a loaner pool with loans; software licences with seats; and an open stocktake.
The dates are counted from the moment of the reset, so "due today" and "overdue" always look current. All the people and
addresses are made up.

Sign in to it as the Owner and show what you like. Changes stay until you reset. Nothing is reset automatically.

## Reset the demo data

1. In the operator console, open **Organisations**. The demo organisation has a **Demo** badge.
2. Open the menu at the end of its row and choose **Reset demo data**.
3. Read the question, then press **Reset demo data**.
4. The window shows **Resetting…**, then **Done: demo data reset** with the time and how many records were written.
   You may close the window while it runs; open it again to see how it ended. If a reset is already running (for
   example, you started it in another tab), pressing the button shows that one until it ends. When the reset is done,
   the list of organisations shows the new numbers.

The window also shows how the **last reset** started from the console ended. Every reset started from the console is
listed in the operator **Audit log**; a reset your engineer runs with a server command is not, and the window does not
show it.

### What a reset keeps

- your Owner login: the password, two-step verification, where you are signed in, your Google or Microsoft link, your
  notification choices and phones;
- the organisation itself and its plan;
- support access that you granted;
- your own profile: your name, your e-mail address, and your own language, date and number format and time zone.

A reset does **not** put your own profile back. If you changed it during a demo (for example, you showed the app in
Arabic under **Account** > **Preferences**), change it back by hand.

### What a reset removes or puts back

- Apart from what is listed above, what you or a visitor added or changed is removed, and the demo data is written
  again.
- Every other login, API key and invitation is deleted, and so are webhooks, Slack and Teams channels and custom roles.
- The organisation's name, language, currency, country, time zone and other settings, its status labels, categories
  and label templates go back to the demo's defaults.
- Billing details typed in the demo (**Settings** > **Plan and billing** > **Billing details**) are removed.

So prepare what you want to show **after** the last reset.

## What is switched off, and why

A reset could not take these back, or they would reach somebody real:

- **Paying and changing the plan.** The plan and billing pages can be shown, but the buttons answer that payments are
  switched off.
- **Deleting your account, and creating or joining another organisation.**
- **Changing or deleting the Owner login by anybody else** you add to the demo.

## E-mail goes only to your address

The demo sends an e-mail only when the recipient is the Owner's address. Everything else (invitations, receipt links,
reminders, notifications, and **Contact support** messages sent from inside the demo) is **not sent**, without a
message on screen. If you want to show an e-mail arriving, use your own address.

The demo data is not connected to Slack, Teams or any other system. A channel or a webhook that **you** add during a
demo is a real connection: it posts for real until the next reset removes it.

## A new password, or a different address

Ask your engineer. A new password signs you out on your other browsers and phones; two-step verification stays.

## Retire the demo

In **Organisations**, open the demo's menu and choose **Cancel organisation...**, as for any organisation: it can no
longer be used, and its data is deleted after the period you choose. **Undo cancel...** works until then.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| **Failed**, with a reason | Press **Reset demo data** again. A new reset starts from the beginning and repairs a half-done one. If it fails again, send the reason to your engineer. |
| **The status of the reset could not be read.** | Close the window and open **Reset demo data** again after a minute. The reset may still be running. If it stays, tell your engineer. |
| **A reset is still waiting for the scheduler.** | An earlier press has not started yet. Ask your engineer to check the server. |
| **The reset could not be queued. Try again in a moment.** | Try again after a minute; if it stays, tell your engineer. |
| A reset that does not finish | After a while it shows **Failed**. Press the button again, and tell your engineer if it repeats. |
| No **Demo** badge and no **Reset demo data** | This is not the sales demo organisation. Only it can be reset. |

## Related guides

- [People and logins](07-people-and-logins.md)
- [Let support look in](24-let-support-look-in.md)
