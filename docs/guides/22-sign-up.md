# Sign up and create your organisation

Anyone can sign up from the sign-in page, then create an organisation on the **Free** plan (250 active assets,
unlimited users) or join an organisation that invited them. This guide shows the two steps, the email you confirm,
what happens when you already have a Free organisation, and how a signed-in person creates another organisation.

- Written for **version 0.6.2** (unreleased; ED-78 and its amendments of 2026-12-09). On the real service sign-up
  opens at the Cloud launch; on a test stack it is open.
- There is no sign-up in the phone app: sign up on the web, then sign in on the phone.
- Since 0.8.7 (unreleased) you can also sign up with your **Google** or **Microsoft** account, when the service has
  them switched on: see [Sign up with Google or Microsoft](#sign-up-with-google-or-microsoft) below.

## Before you start

- An email address you can open now. The link in the email works for **48 hours**; once you open it, you have **7
  days** to finish.

## Step 1: sign up

1. On the sign-in page, under the form, press **Sign up** ("Don't have an account? Sign up"), or open `/signup`.
2. Fill in **Your name**, **Work email** and **Password** (at least 12 characters; a long phrase is best).
3. Tick **I agree to the Terms of Service and the Privacy policy** (since 0.8.5). Both names are links: each opens the
   text on our website in a new tab. You cannot sign up without ticking it; we keep the date you agreed and the version
   of the texts with your account. People who join by an invitation link tick the same box when they accept it (since
   0.8.6; [guide 7](07-people-and-logins.md)); joining from **You have been invited** here needs no second tick, as you
   agreed when signing up.
4. Press **Sign up**. The page says **Check your email**. Nothing is created yet.

## Step 2: create your organisation

1. Open the email "Confirm your email for Asset Tracker" and press **Confirm your email**.
1. The page **Enter your password** asks for the password you chose when you signed up; press **Continue**. This keeps
   your account safe: anyone can type your email into the sign-up form, but only you open the link. Forgot it, or the
   page says it is not your password? Press **Forgot the password you chose? Set a new one**, type a new password and
   press **Set password**: from now on you sign in with that one. You do this once.
2. The page **Create your organisation** says your email is confirmed and until when the link works.
3. **If an organisation invited you**, it is listed first under **You have been invited** (for example "Oak Valley
   School, Invited as Viewer"). Press **Join** to join it: you are signed in to that organisation and no new one is
   created. This is what most teachers and staff whose school already uses Asset Tracker should do.
4. **To create your own**, type the **Organisation name** (your school, company or team; you can change it later) and
   press **Create organisation**.

   If you signed up before the box existed, or the Terms of Service or the Privacy policy changed since you signed up,
   the page shows **I agree to the Terms of Service and the Privacy policy** above **Join** and **Create
   organisation** (since 0.8.7): read the two texts and tick it first.
5. Your organisation is ready in seconds and you are signed in as its **Administrator**. The **set-up guide** opens
   (organisation details, currency, invite your team, import a spreadsheet, print the first labels; see
   [guide 12](12-set-up-your-organisation.md)).

Next time, sign in on the sign-in page with your email and the password you chose.

## Sign up with Google or Microsoft

Since 0.8.7 (unreleased). The sign-up page shows **Sign up with Google** and **Sign up with Microsoft** under the form
when the service has them switched on (a button that is not there is not switched on).

1. Press **Sign up with Google** (or **Sign up with Microsoft**). Google's (or Microsoft's) own page opens: choose your
   account and sign in there as usual. We never see your Google or Microsoft password.
2. You come back to Asset Tracker, on **Finish signing up**. Your email is already confirmed by Google or Microsoft,
   so **no email is sent**. Fill in **Your name** (filled in from your account; change it if you like) and a **Password**, and tick **I agree
   to the Terms of Service and the Privacy policy**. You still choose a password: it is how you sign in on the phone
   app, and the app asks for it again before important changes.
3. Press **Continue**. **Create your organisation** opens straight away, as in [Step 2](#step-2-create-your-organisation):
   join an organisation that invited you, or create your own.

From then on **Sign in with Google** (or Microsoft) on the sign-in page signs you in; your email and password work too.

This works only when Google or Microsoft says your email address is **verified**. Google does for Gmail and Google
Workspace accounts. For Microsoft it depends on your organisation's Microsoft set-up; if the page says your email is not
verified by the provider, sign up with your email and password instead (Step 1). If your email already has an account
with us, the button signs you in instead of signing you up.

### Left before you finished? Just sign in

You do not need the email again. On the sign-in page type the **email and password you signed up with** and press
**Sign in**; you are taken where you left off:

- **You have not confirmed your email yet:** the page says **Confirm your email** with your address. Open the link in
  the email. Nothing arrived, or the link is too old? Press **Send again**: a new link comes and the old one stops
  working. Signing in alone never confirms the email; only the link does. **Use a different email** goes back to the
  sign-in form.
- **You confirmed your email but did not create your organisation:** the page shows **Create your organisation**
  straight away (the organisations that invited you first, then the name), exactly as after the link. Create or join
  it and you are signed in. If you leave the page open for more than 30 minutes, it asks you to sign in again.

The link itself also opens **Create your organisation** again for 7 days. Signing up again with the same email only
sends a new link: your name and password stay as you first chose them (nobody else can change them by signing up with
your email).

If the sign-in page says the email or password is incorrect, check the password. If your sign-up is older than 48 hours
without the link opened, or 7 days after you opened it, it has expired and the sign-in says the same: sign up again.

There is no sign-up in the phone app: if you sign in on the phone before you finish, it says **Your sign-up is not
finished. Sign in on the web ...**. Finish on the web, then sign in on the phone.

### No email?

Check the spam folder. On the **Check your email** page press **Send again**: a new link comes and the old one stops
working. A link that is older than 48 hours (or 7 days after you opened it) says **This link has expired**: sign up
again.

### You already have a Free organisation

Each person can create **one Free organisation**. If your email already created one, **Create organisation** shows
**You already have a Free organisation**: "Each person can create one Free organisation. To create <the name>, choose
a paid plan for it." Choose a paid plan for the new organisation (**Create on Starter** or **Create on Pro**); until
online payment is connected this works only on a test stack. There is no request for approval: a second organisation is
a paid one. If you look after several organisations and need an exception, write to us and we create it for you.

**Change the name** goes back to the form. Joining organisations that invited you is never limited, and **Switch
organisation** works for all of them.

## Already signed in: Create an organisation

1. Open the user menu (top right) and choose **Create an organisation** (next to **Switch organisation**).
2. The dialog lists the organisations that invited your email, each with **Join**, then **Organisation name**.
3. Press **Create organisation** (or **Join**). Your current password works for the new organisation too: there is
   nothing to type again. The app switches to it at once, like **Switch organisation**; your other organisations stay
   in **Switch organisation**.

Your agreement to the Terms of Service and the Privacy policy goes with you: the new organisation keeps it, so the
dialog does not ask again. If the texts changed since you last agreed (or you never agreed, for an account from before
the box existed), the dialog shows **I agree to the Terms of Service and the Privacy policy** at the top: read the two
texts (the links open them) and tick the box before you press **Create organisation** or **Join** (or choose a paid
plan).

The same rules apply: one Free organisation per person (a paid plan for another), and a daily limit of
new organisations. The menu item is there only while sign-up is open.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| "Sign-up is closed. Ask us to create your organisation." | Sign-up is not open on this server yet: contact us. |
| "Too many sign-ups from here today." | There is a daily limit per address and per email: try again tomorrow or contact us. |
| "Too many organisations were created today ..." | There is a daily limit of new organisations: try again tomorrow. |
| The password is refused | Use at least 12 characters and avoid common passwords and repeated patterns. |
| "Agree to the Terms of Service and the Privacy policy to sign up." | Read the two texts (the links open them) and tick the box. |
| "Agree to the Terms of Service and the Privacy policy to create or join an organisation." | In **Create an organisation** (or on the page **Create your organisation** after the email's link), read the two texts and tick the box. |
| "This link is not valid" | The link was already used (your organisation exists: sign in) or a newer link replaced it. |
| **Confirm your email** after signing in | Your sign-up is waiting for the link in the email: open it, or press **Send again**. |
| "That is not the password you chose." | Type the password you chose at sign-up, or press **Forgot the password you chose? Set a new one**. |
| **Confirm your email** after signing in, though you opened the link | Open the link again and enter (or set) your password there once. |
| "Signing in to finish your sign-up timed out. Sign in again." | The page was open for more than 30 minutes: sign in again to continue. |
| "Google (or Microsoft) did not confirm the email address of this account" | Sign up with your email and password instead (Step 1). |
| "This sign-in timed out or was started in another browser or tab." | You took more than 10 minutes, used the Back button or another tab: start again from the button. |
| "The sign-in with Google (or Microsoft) was cancelled." | You pressed Cancel on Google's or Microsoft's page: press the button again if you meant to. |
| "That invitation is not open any more." | The organisation withdrew the invitation or it expired: ask its administrator to send it again. |

Related: [Set up your organisation](12-set-up-your-organisation.md) · [Plans and billing](21-plans-and-billing.md).
