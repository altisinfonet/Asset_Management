# People and logins

Axemtra keeps two lists that look alike: **People** and **Users**. This guide explains the difference in plain
words, and shows when and how to **link** a person to a login, or **unlink** them.

**Who can do this:** Administrators (the people who manage users).
**How long it takes:** a minute.

## The difference in one minute

|                | **People**                                                                                 | **Users**                                                           |
| -------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| What it is     | **Who holds things.** A record of a human being.                                           | **Who signs in.** An account with an email address and a password. |
| Where          | **People** in the menu                                                                     | **Settings**, **Users and roles**                                   |
| Who is in it   | Staff, students, contractors, visitors: anybody who can be handed a device                 | Only the people who use Axemtra itself                    |
| What it holds  | Name, email, number, department, home location, the devices in their hands, their history | A role (what they may do), two-step verification, sign-in history   |
| Needs a login? | No. Most students are only ever in People.                                                 | Yes, by definition                                                  |

**Linking** says: "this person and this login are the **same human**." The devices someone holds belong to the
person; the sign-in belongs to the login; the link makes them one.

### An example

Alice Johansen is the school's IT manager. She has been in **People** since the first import: number E-1000, department
IT, and eight devices on her record. She never needed a login, because somebody else handled the tracker.

Now she should get a login of her own. The administrator invites her at **alice.j@acme.example** (her new school
address; the one on her person record is alice.johansen@acme.example), in **Settings**, **Users and roles**, **Invite
user**:

![Inviting Alice with her new address](img/07-invite.png)

Until Alice accepts, the login is listed on the **Users** tab with a **Pending** badge. From its **...** menu you can
already give it access, link it to a person, resend or revoke the invitation.

![A pending login on the Users tab](img/07-users-pending.png)

Alice follows the link in her mail, chooses a password and ticks **I agree to the Terms of Service and the Privacy
policy** (since 0.8.6; the invitation email links both texts too, and the box is required: we keep the date she agreed
and the version of the texts with her login). Every login automatically gets a person record, so the
tracker made an **empty** one with her name. **People** now shows two Alices:

![Two people called Alice Johansen: the real one and the empty record the login came with](img/07-people-two.png)

The first one holds the devices and has **No login**. The second one **Can sign in** but holds nothing; it carries the
grey badge **Login's own record**, so you can tell the two apart. If you do nothing, Alice signs in and sees an empty "my devices" list. Linking fixes that: the login moves to the real Alice, and
the empty record is archived.

## When to use it

- **The two email addresses are different** (as above), or the person has no email address on file. If a new login has
  **the same email address** as an existing person who has no login, the tracker joins them by itself when the account
  is created, and you need do nothing.
- **A person already existed and later became a user**, for example a member of staff imported from a spreadsheet.
- **A login was linked to the wrong person** (unlink, then link the right one).

## Before you start

- The **login exists**. It may still be an invitation that has not been accepted yet: it is offered, marked
  "pending invitation", and it is on the **Users** tab with a **Pending** badge, so it can be linked from there too.
- The **person you want is not linked to another login**. A person has at most one login, and a login has one person.
- The **empty record the login came with holds no devices**. If somebody already checked a device out to it by mistake,
  check it in or transfer it first.

## Steps

### 1. Open the person

Go to **People**, search for the person, and open them. The line **Login** says **No login**.

![The person, with a button to link a login](img/07-person-nologin.png)

### 2. Link the login

1. Press **Link to a login**. The window **Link Alice Johansen to a login** opens.
2. In **Login account** type a name or an email address and choose the account. Under each name the list shows the
   email address and the roles of the account (and "pending invitation" for one that is not accepted yet), so two
   accounts with the same name can be told apart.

   ![The login picker shows the email address and the roles under each name](img/07-link-picker.png)

3. Read the blue sentence. It says exactly what will happen: "Alice Johansen will sign in as alice.j@acme.example. The
   empty person record the login came with is archived. Everything Alice Johansen holds, and the whole history, stays as
   it is."
4. Press **Link login**.

![The window to link a person to a login](img/07-link-dialog.png)

The message says "Alice Johansen is now linked to alice.j@acme.example." The person page now says **Has a login account**
and shows the login, with a button **Unlink login**.

![The person after linking](img/07-person-linked.png)

You can do the same from the other side: in **Settings**, **Users and roles**, press **...** at the login (a pending one
too), choose **Link to a person**, and choose the person (only people without a login are offered). The list now shows the person in the
**Person** column.

![The Users list shows the person next to each login](img/07-users-person.png)

### What linking does, and does not do

- **Does:** the login now belongs to the real person. Everything they hold, their history and their department stay. The
  empty record the login came with is **archived** (not deleted), so the history stays truthful. A department that the
  empty record headed is now headed by the real person.
- **Does not:** it does not copy names or email addresses between the two, it does not change the role, and it does not
  sign anybody out. Two real people are never merged.
- **Watch out:** if you later **rename the login account**, the linked person is renamed too.

## Unlink

Unlinking is for a link that is wrong. On the person page press **Unlink login**.

![Unlinking, with the consequences stated](img/07-unlink-dialog.png)

The window says: "Alice Johansen keeps everything they hold and their history, but is no longer the person behind
alice.j@acme.example. The login account gets a new, empty person record. Nobody is signed out and nothing is deleted."
Press **Unlink**. The message says where the login went: "Alice Johansen keeps their assets and history. The login
alice.j@acme.example now has its own empty record." with a button **Open the new record**. That new record has the same
name as the login and the badge **Login's own record**; it is not a mistake and it is not a failed unlink. Afterwards you
can link the login to somebody else.

The login's own record has **no Unlink login** button (and the **Users** tab has no **Unlink person** for it): there is
nothing to unlink. Its page says "This is the automatic record of the login ...; there is nothing to unlink. To attach
the login to a real person, open that person and use Link to a login." Unlinking it would only make another empty record
with the same name.

Unlinking does **not** switch the login off. To stop someone signing in, deactivate the user on **Settings**, **Users and
roles**.

## If something goes wrong

| What you see                                                 | What to do                                                                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| The login you want is not in the list                        | Type more of the name or the email address: the list shows the accounts that match what you typed, with their email. |
| The person you want is not offered on the Users screen       | They already have a login. Open them under **People** and unlink first.                                                |
| A message says the person already has a login                | Unlink that login first, then link the new one.                                                                        |
| There are several people with the login's name after unlinking | The ones with **Login's own record** are empty automatic records. Archive the extra ones that hold nothing; keep the one that has the login. |
| A message says the login already has a person somebody chose | The login is linked to a person that someone picked on purpose. Unlink it first.                                       |
| A message says the empty person record still holds assets    | Somebody checked devices out to the login's empty record. Check them in, or transfer them to the real person.          |
| You cannot see **Link to a login**                           | Only Administrators may link. Ask one.                                                                                 |
| The linked person was renamed unexpectedly                   | Renaming a login account renames the linked person. Rename it back from the person's page, or change the login's name. |
| You want to remove a person who has a login                  | A person with a login cannot be archived. Unlink or deactivate the login first.                                        |
| **Erase** says the person has a login                         | A person with a login is erased by deleting their account: **Settings** > **Users and roles**, **...** > **Delete account**. |
| **Erase** says a full data export is being made               | Wait until the export on **Settings** > **Data export** has finished, then erase again.                                |
| Accepting an invitation says "Agree to the Terms of Service and the Privacy policy to accept the invitation." | Read the two texts (the links open them) and tick the box under the password. |

## Erase a person without a login (their personal data, for good)

Since 0.8.5, when someone without a login (for example a student, a contractor or a former employee) asks you to delete
their personal data, an **Administrator** can erase them. Archiving only hides a person; erasing removes their data.

1. Open the person under **People**.
2. Press **Erase**: under **More** at the top, or as its own button when the person is archived already. Only
   Administrators see it, and only for a person without a login.
3. The dialog says what is **removed** (their name, email, phone, employee number, job title and notes; their photo and
   the files attached to them; the organisation's full data exports that contain them) and what is **kept, without
   their name** (the record, shown as "Erased person", with any assets it still holds; the asset history and the audit
   log).
4. Tick **I understand that the personal data of ... is erased for good** and press **Erase person**.

The page says the person is being erased; it happens within a few minutes. It cannot be undone. The audit log records
who asked and when it was done. Devices still checked out stay with "Erased person": check them in as usual.

## One email in several organisations: Switch organisation

Some people work for more than one organisation (a technician who looks after two schools, a consultant). Each
organisation invites the same email address; the person accepts each invitation and chooses a password there (it may be
the same or a different one). Each organisation still sees only its own login: its roles, its two-step verification,
its sessions.

To move between them without signing out (since 0.4.0):

1. Open the user menu (the person icon at the top right). It says which organisation you are in.
2. Choose **Switch organisation**. It is only there when your email has a login in two or more organisations.
3. Pick the organisation and choose **Switch**. Only your own organisations are listed.
4. If your login there uses two-step verification, enter its code (from the authenticator you set up for **that**
   organisation), or one of its recovery codes. No password is asked.
5. The app starts again on the dashboard of the other organisation. Other tabs of the same browser reload too.

What happens: you get a new session in the other organisation and the previous one ends. Nothing of the previous
organisation stays on screen or in the browser (lists, recent assets in the command palette, the loaner desk's pool,
the columns chosen for the assets list).
Both organisations' audit logs record the switch, without naming the other organisation. On the phone the same is on
the **Me** tab: tap **Organisation** (see [the mobile app guide](10-mobile-app-testing.md)).

| What you see                                                 | What to do                                                                                                             |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| There is no **Switch organisation** in the menu              | Your email has a login in one organisation only, or the other login is not active (not accepted yet, deactivated, or the organisation is suspended). |
| "That organisation is no longer available to you"            | The other organisation deactivated your login, or was suspended, since the list was shown. Ask its administrator.      |
| "That code is not right"                                     | Use the code of the authenticator entry for the organisation you are switching **to**, not the one you are in.         |

**Changing a login's email address** (Settings > Users, since 0.4.0): an address typed by an administrator is not
proven yet, so saving a new address signs that user out everywhere and removes the login's password. The user signs in
again with **Forgot password** at the new address (an invited user who has not accepted yet: choose **Resend
invitation**, which goes to the new address). If you change your own address, you are signed out when you save.

## What each role can do

Every login has one or more roles (**Settings**, **Users and roles**, tab **Roles** lists them). There are five
built-in roles; custom roles come later. A role can be given for the whole organisation or limited to one location
and everything inside it ([Limit a user to a site](06-limit-a-user-to-a-site.md)); limited to a location, the rows
marked "whole organisation only" below do not apply. This table is the rule the server enforces (since 0.5.1 it is
also the founder's confirmed design, AT-028).

| What                                                          | Administrator | Asset manager | Technician | Auditor | Viewer |
| ------------------------------------------------------------- | :-----------: | :-----------: | :--------: | :-----: | :----: |
| See assets, people, locations, models, accessories, consumables, repairs, loaner pools, imports | yes | yes | yes | yes | yes |
| Add and delete assets                                         | yes           | yes           | -          | -       | -      |
| Edit an asset (serial, status, location, notes ...)           | yes           | yes           | yes        | -       | -      |
| Check out, check in, transfer; print labels                   | yes           | yes           | yes        | -       | -      |
| Add files and photos                                          | yes           | yes           | yes        | -       | -      |
| Hand out accessories; adjust consumable stock                 | yes           | yes           | yes        | -       | -      |
| Set up accessories, consumables, receive stock                | yes           | yes           | -          | -       | -      |
| Models, categories, manufacturers, locations, people, departments | yes       | yes           | -          | -       | -      |
| Loaner pools: lend and take back at the desk                  | yes           | yes           | yes        | -       | -      |
| Loaner pools: create and change them (they open read-only otherwise) | yes    | yes           | -          | -       | -      |
| Repairs: log and update                                       | yes           | yes           | yes        | -       | -      |
| Stocktakes: see and run                                       | yes           | yes           | yes        | yes     | -      |
| Software licences: see (keys hidden)                          | yes           | yes           | yes        | yes     | yes    |
| Software licences: add, change, assign seats, show a key (whole organisation only) | yes | yes | -    | -       | -      |
| Imports: run one                                              | yes           | yes           | -          | -       | -      |
| Export a list to CSV; share a saved view                      | yes           | yes           | -          | -       | -      |
| Export all of the organisation's data                         | yes           | -             | -          | -       | -      |
| History and audit log (whole organisation only)               | yes           | yes           | -          | yes     | -      |
| Users and roles: see them (whole organisation only)           | yes           | yes           | -          | yes     | -      |
| Users and roles: invite, change roles, deactivate (whole organisation only) | yes | -         | -          | -       | -      |
| Organisation settings, notification rules, API keys (whole organisation only) | yes | -       | -          | -       | -      |

Why the Technician edits assets: field staff fix a serial number, a status, a location or a note on the spot, on the
phone too; adding and deleting assets stays with the Asset manager. Nobody can give a role with more rights than they
hold themselves.

**Access limited to a company** cannot be given (since 0.5.1): companies are not a boundary yet, so such a grant would
look narrower than it is. Give the role for the whole organisation or limit it to a location. A login that already had
a company grant keeps it; it is shown as "Whole company" and works like the whole organisation.

### Your own time zone

Times in the app (the history of an asset, when a loan was made, your sessions) are shown in your organisation's time
zone (**Settings**, **Organisation**, guide [12](12-set-up-your-organisation.md)). If you work elsewhere, choose your
own: on the web open your **User menu** (your name, top right), **Preferences**, and pick a **Time zone**;
on the phone, the **Me** tab, **Time zone**. **Same as the organisation** (the first choice) follows the organisation's
zone. Your choice changes only how times are shown to you and in the emails sent to you; what is "today", overdue or
due today stays the organisation's day for everybody, and dates without a time (a due date) never move. An
Administrator can also set it for a login when inviting it.

### Your own settings: language and regional format

Next to the time zone (user menu, **Preferences**; the **Me** tab on the phone) everybody can choose their own
**Language** and **Date and number format** (since 0.8.0). The first choice of each (**Same as the organisation** for
the language, **Organisation:** and the organisation's format for the date and number format) follows what an
Administrator set in **Settings**, **Organisation**. Your language is the language of the app and of
the emails sent to you; your date and number format is how dates and numbers are written for you (15/12/2026 or
12/15/2026, 1,234.50 or 1.234,50). Nothing stored changes, and colleagues keep their own. Only English is available
for now; more languages appear in the list as soon as they are ready. See guide
[28](28-language-and-regional-format.md).

Since 0.8.2 **Preferences** says at the top that these settings apply only to you; Administrators also get a link to
**Settings**, **Organisation**, where the same settings appear as the **Organisation time zone**, the **Default
language** and the **Default date and number format** for everybody. Guide [28](28-language-and-regional-format.md),
"Organisation settings or your own preferences?", has a table of what each one decides and who sees it.

### Signing in: passwords and lockout

- **Passwords** are 12 to 128 characters, with no rules about capitals or digits; a long sentence works best. Refused:
  passwords from lists of breached or common passwords, and (since 0.5.1) passwords made of a short repeated pattern
  or a plain sequence, such as `Aa1!Aa1!Aa1!`, `abcabcabcabc`, `123456789012` or `qwertyuiop12`. The screen says
  "This password repeats a short pattern or a simple sequence. Use a longer passphrase."
- **Lockout** (since 0.5.1): after 5 wrong passwords for one email address **from one network address** within 15
  minutes, that address is locked out of that login until 15 minutes after the last wrong try. Somebody guessing
  elsewhere does not lock the owner out at their own desk. After 50 wrong passwords for one login **from all
  addresses together**, the login is locked everywhere, until 15 minutes after the last one. Resetting the password
  ends a lockout at once. 30 wrong passwords from one address (for any logins) block that address for 15 minutes.
  Since 0.8.2 every try is counted before it is checked, so trying many passwords at the same moment gets no more
  tries.

### Sign in with Google or Microsoft (since 0.8.7)

When the service has them switched on, the sign-in page shows **Sign in with Google** and **Sign in with Microsoft**
below the form, after **or**. They replace typing the password; nothing else changes:

- **The first time**, if Google (or Microsoft) says your email address is **verified** and it is the email of your
  login, the two are linked and you are signed in. From then on that Google or Microsoft account signs you in even if
  its email changes later.
- **Your two-step verification is still asked.** If your login has it, the code screen comes after Google or Microsoft,
  as after the password. If your organisation requires two-step verification, you set it up as described below.
- **Several organisations** with your email: choose one, as after the password (**Switch organisation** works too).
- **Not linked?** For a Microsoft account, Microsoft must say that the email's domain is verified by its owner;
  without that, or with a different email, the page says the account is not linked. Sign in with your email and
  password once, then link it yourself (below).
- **No account with that email yet?** When sign-ups are open, a verified email opens **Finish signing up** instead
  (see [Sign up with Google or Microsoft](22-sign-up.md#sign-up-with-google-or-microsoft)).
- **On the phone** (from 0.8.11): the sign-in screen shows the same buttons under the form. Google's or
  Microsoft's page opens in a secure window of the phone; after it, the app continues with the code screen or the list
  of organisations, as after the password. Closing that window takes you back to the form. Signing up and linking are
  done on the website.

**Link or unlink in Account > Security.** The section **Google and Microsoft** lists the accounts linked to your login.
Press **Link** next to Google or Microsoft: the app asks for your **password** first, then opens Google's (or
Microsoft's) page; choose the account to link. It can have a different email from your login. **Unlink** (after a
confirmation) removes the link: you keep signing in with your email and password (every login keeps its password). One Google and one
Microsoft account per login; an account already linked to another person in the organisation cannot be linked.

When an Administrator changes the email of your login, its links are removed (the new address was not checked by
Google or Microsoft): sign in with the password and link again.

## Two-step verification

Each person turns it on under **Account** > **Security** with an authenticator app. When the organisation requires it
(Settings > Organisation; "Administrators" means everyone with the Administrator role or the right to manage users,
**also at a single site** since 0.8.2), a person without it can only set it up after signing in:

1. Sign in with the email and password. The screen asks for two-step verification.
2. **Enter the password again** (since 0.8.2) and press **Continue**. This makes sure the person at the screen knows
   the password, not only somebody with the open browser.
3. Scan the QR code with the authenticator app, type its 6-digit code and save the recovery codes.

Turning it on **signs the login out everywhere else** (other browsers and the phone): they sign in again, with the
code. A browser or phone that signed in with the password only can never be used again once the login has two-step
verification. The person gets an email; if they did not turn it on themselves, somebody else knows their password:
an Administrator resets their two-step verification (Settings > Users and roles, **...** > **Reset two-step
verification**), then the person sets a new password with **Forgot password?** and turns it on again.

### The "New sign-in" email (since 0.8.5)

When someone signs in to your account from a browser or a phone that has not signed in to it in the last 90 days, you
get an email **New sign-in to your account** with the time and the device (the phone's name, or the browser and
system), in your language. It is not sent for the very first sign-in of a new account, and at most 3 times an hour. If
it was not you, press **This wasn't me: secure my account** in the email: it opens **Account** > **Security**, where you
change your password, sign out everywhere and turn on two-step verification.

The browser is recognised by a small cookie that only says "this browser signed in before" (it holds a random value and
nothing about you); clearing your cookies makes the next sign-in count as a new device.

Changing the password does **not** revoke the person's API keys: revoke them in **Settings** > **API keys** if you think
the password was known to somebody else ([API keys](19-api-keys.md)).

## Related guides

- [Limit a user to a site](06-limit-a-user-to-a-site.md): the role of a login.
- [Schools (K-12)](08-schools-k12-mapping.md): why most students have no login.
