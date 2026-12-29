# Delete your account

You can delete your Axemtra account yourself, in the phone app or on the web. Your account is switched off at
once and your personal data is erased **7 days** later; until then you can change your mind with the link in the
email we send you. Administrators can also delete another person's account. This guide shows how, what is deleted and
what is kept.

- Written for **version 0.6.5** (unreleased; ED-80).
- Your account belongs to one organisation. If you have accounts in several organisations with the same email, you
  can delete them all at once (see step 4 below).
- The public page **`/delete-account`** (linked under the sign-in form and from the Privacy policy) explains the same without signing in.

## What is deleted, what is kept

| When                | What happens                                                                                                                         |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| At once             | Your account is switched off. You are signed out on every browser and phone; your API keys stop working. You cannot sign in any more. |
| After 7 days        | Your name, email address, phone number, employee number, department, job title and notes, your notifications and saved views, and the files attached to your person record are erased. The text of any Contact support message you sent is replaced by "[Message erased]". |
| Kept                | The organisation's records: which assets you had and when, stocktakes, repairs, loans and the audit log. They show **"Erased person"** instead of your name. |

Items still checked out to you are allowed: they stay recorded under "Erased person", and your administrators get a
notification so they can collect them.

## Delete your account on the web

1. Sign in, open the menu under your name and choose **Security**.
2. At the bottom, under **Delete my account**, press **Delete my account...**. The page **Delete my account** opens
   (`/account/delete`).
3. Read **What is deleted**, **What is kept** and **When**.
4. Under **Confirm it is you**, type your **Password**. If you use two-step verification, also type the **Authenticator
   code** from your app. If you have accounts in other organisations with this email, you can tick **Also delete my
   accounts in other organisations with this email**: we email you a link for each of them, and nothing changes there
   until you open it.
5. Type your **email address** exactly as shown, to confirm.
6. Press **Delete my account**. You are signed out and see **Your account is being deleted**, with the date your data is
   erased.

## Delete your account in the phone app

1. Open **Me** and tap **Delete my account** (above Sign out).
2. Read what is deleted and kept. Type your **Password** (and the **Authenticator code** if you use two-step
   verification). Turn on **Also delete my accounts in ...** if you want your other organisations too.
3. Tap **Delete my account**, read the result and tap **Done**. The phone is signed out.

The phone needs a connection for this. If actions are waiting in the queue, the app asks you to send them first (they
would be lost with your sign-in): tap **Open the queue**, send or discard them, then try again.

## Changed your mind?

Open the email "Your Axemtra account in ... is being deleted" and press **Cancel the deletion** before the date
it names. Your account is switched on again; sign in as before. Your earlier sign-ins stay signed out and API keys you
had must be created again.

## "You are the only Administrator"

An organisation needs at least one Administrator, so its only Administrator cannot delete their account. Make
someone else Administrator first (**Settings > Users**, the person's role), then delete your account. To close the whole
organisation instead, export its data (**Settings > Data export**, see [guide 13](13-export-all-your-data.md)) and
contact support.

## For Administrators: delete another person's account

1. Open **Settings > Users**, press **...** on the person's row and choose **Delete account**.
2. Read what happens and press **Delete account**. The person is signed out everywhere at once and gets an email; their
   personal data is erased after 7 days.
3. To undo it within the 7 days, press **...** on their row again and choose **Cancel account deletion**.

You cannot delete your own account here (use Delete my account), the only Administrator's account, or an invitation
nobody accepted (revoke the invitation instead). A deletion the person asked for themselves can only be cancelled by
them, from their email.

If you **disable** the login of a person whose own deletion is scheduled (Settings > Users and roles, **...** >
**Disable**), it stays disabled when they cancel their deletion (since 0.8.2; before, cancelling switched it on again).
When a person cancels their own deletion, the Administrators get a notification and an email ("... cancelled the
deletion of their account").
