# Limit a user to a site (location scoping)

Give someone a role that works at **one site only**: the technician of the Bergen campus sees and handles the Bergen
campus and nothing else. This guide shows how to limit a role to a location, what that person then sees, how a "site
administrator" fits in, and how to undo it.

**Who can do this:** Administrators (the people who manage users).
**How long it takes:** a minute per person.

## Before you start

- **Your places must form a tree.** A role limited to a location covers that location **and everything inside it**: if
  you limit someone to "Bergen campus", they also work in its buildings and rooms. Check **Locations** first: sites at the
  top, buildings and rooms below them.
- **Give each record a location.** Assets, people, stock and loaner pools **with no location are invisible** to a limited
  user (see below). Before you limit people, make sure the records they should handle have a place.
- **Decide the role.** The role says _what_ the person may do (Technician, Asset manager, Administrator ...). The
  location says _where_.
- **You cannot give more than you have.** An Administrator limited to one site cannot give anyone a role for the whole
  organisation or for another site, and cannot widen their own access.

## Steps

### 1. Open the person's access

Go to **Settings**, **Users and roles**. In the row of the person, press the **...** button (**Actions for Demo
Technician**) and choose **Change role and access**. The window **Role and access of Demo Technician** lists every
access the person has, one per line, each with a **Remove** button. Here the technician has one: **Technician**, for the
**Whole organisation**. The only access of a user cannot be removed ("This is the only access of the user. Add another
first, or deactivate the user instead."), so the button is greyed out.

![The access of a user: one role for the whole organisation](img/06-access-dialog.png)

### 2. Add the role, limited to a location

1. Press **Add access**. The window **Add access for Demo Technician** opens.
2. **Role**: choose **Technician**.
3. **Access**: choose **Limited to a location** (the other choice is **Whole organisation**).
4. **Location**: choose the site, for example **Bergen campus**. The text under it says: "The role applies to
   this location and everything inside it."
5. Press **Add access**. The toast says "Access added for Demo Technician." The list now shows **Technician at Bergen
   campus** as well.

![Adding Technician, limited to Bergen campus](img/06-access-dialog-limited.png)

### 3. Remove the access for the whole organisation

A person with two accesses uses the wider one, so the old **Technician** for the whole organisation must go. The window
lists the accesses oldest first, so it is the first line, "Technician · Whole organisation", above the new "Technician at
Bergen campus". Press **Remove** next to it. The question names what is removed: "Demo Technician will no longer have Technician. They are
signed out of every device and sign in again with the access that remains." Press **Remove**. The toast says "Access
removed from Demo Technician."

![Removing the access for the whole organisation](img/06-remove-dialog.png)

Press **Close**. On the **Users** tab, the role now shows the place: **Technician at Bergen campus**.

![The Users list with a role limited to a site](img/06-users-scoped.png)

Good to know about every change of access:

- **Every change signs that user out** of every device (adding as well as removing). They sign in again with the access
  they have now. When you change your own access, your current session stays.
- **Some removals are refused**, and then nothing changes: the **only** access of a user (add another first, or
  deactivate the user), the **last administrator** of the organisation, and **your own last administrator access**.
- The window warns: "A role limited to a location never includes managing users, roles, the catalogue, departments or
  notification rules."

## What a limited user sees

At the top of every page they see **Scoped to: Bergen campus**. The lists show only what
is at that site and inside it: assets, accessories and consumables, people (by their home location), loaner pools,
repairs, labels, imports and exports. Counts, the dashboard and search follow: their numbers are smaller than an
administrator's.

![What the technician sees on the Assets page](img/06-scoped-assets.png)

Good to know:

- **Something outside the site looks as if it does not exist.** A search finds nothing, a link to it says "not found", a
  scanned label of another site says nothing. This is on purpose: the person is not told that the record exists.
- **The tracker's catalogue is shared.** Categories, models, manufacturers, status labels, suppliers, custom fields and
  departments are the same for everybody who may read them.
- **Notifications** reach them only for things at their site (apart from what concerns them personally, such as their own
  check-outs and exports). News about the whole organisation (a paused webhook, the plan and its payments, a support
  session, a deleted account, licences, a model's stock) goes to administrators for the whole organisation only.

### Records with no location are hidden

An asset, person, stock item or pool **with no location** belongs to no site, so a limited user cannot see it. Here an
asset without a location, "Loose charger, not yet placed", is found by the administrator and not by the technician:

![Found by an administrator](img/06-unplaced-owner.png)

![Not found by the technician](img/06-unplaced-scoped.png)

The reverse is also true: a limited user must give every record they create a location inside their site. Creating an
asset without a location, or moving it outside the site, is refused.

If someone says "I cannot find the laptop", first check whether it has a location, and whether that location is inside
their site.

### The holder's name is shown

When an asset **inside** the site is held by a person who is **outside** it (a teacher from another campus borrowed a
laptop), the limited user still sees **who** has it. Without that, they could not tell where their own device is. The
person's own record stays hidden:

![The laptop shows who holds it](img/06-holder-asset.png)

![The holder is not in the People list](img/06-holder-people.png)

### A site administrator

Give the **Administrator** role limited to a site, and you have a site administrator: they can manage the assets, people,
locations, stock, loaners, repairs, imports and exports **of that site**. They cannot manage users, roles, the catalogue,
departments or notification rules, because those belong to the whole organisation. Only an administrator for the whole
organisation does that.

One person can hold more than one role: for example **Technician** at one site and **Viewer** for the whole organisation.
For each action the tracker uses the widest role that allows it, so this person reads everything but changes only their
own site.

## Undo: give the access back

Open **Change role and access** again, press **Add access**, choose **Technician** and **Whole organisation**, and press
**Add access**. Then press **Remove** next to **Technician at Bergen campus** and confirm.

![Both accesses listed, before the limited one is removed](img/06-undo-dialog.png)

The restriction is gone at once (the user is signed out and signs in again with the wider access). To remove the access
altogether, deactivate the user (**Actions**, **Deactivate**): the only access of a user cannot be removed.

## If something goes wrong

| What you see                                                    | What to do                                                                                                                                      |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| "Scoped to: no location (ask an administrator)" at the top      | The person's location is no longer available (archived). In **Change role and access**, add access for a new place and remove the old one.      |
| "I cannot find an asset that I know exists"                     | It is outside their site, or it has no location. Check the asset's **Location** as an administrator.                                            |
| Adding access is refused                                        | You may give a role only for the places where you hold it yourself. Ask an Administrator for the whole organisation.                            |
| **Remove** is greyed out or refused                             | It is the user's only access, the last administrator, or your own last administrator access. Add another access first, or deactivate the user.  |
| A limited user cannot create an asset or person                 | They must choose a location inside their site. Records without a location are refused.                                                          |
| A new tag is "already used" and the user cannot find that asset | The tag is in use at another site. Tags are unique across the organisation, so the message is correct; the person is only told that it is used. |
| A person at the site cannot open the Settings pages             | That is by design: a role limited to a location never includes the organisation-wide pages.                                                     |
| The **Location** list in the window is empty or wrong           | Locations are managed under **Locations**. Add or correct the place there first.                                                                |

## Related guides

- [People and logins](07-people-and-logins.md)
- [Run a loaner day](04-run-a-loaner-day.md): loaner pools are limited by their home location.
