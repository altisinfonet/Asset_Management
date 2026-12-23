# Receive stock

When a box of laptops or tablets arrives, receive it in one go: choose the model, scan or type the serial numbers, and
every unit becomes an asset with its own tag. Then print the labels for exactly those units. The **Models** tab of
**Stock** shows how many units of each model you have on the shelf, handed out, in repair, lost or archived, and a
minimum per model warns you before the last ones go. The example is a delivery of three Dell **Latitude 5440** laptops.

**Who can do this:** Administrators and Asset managers receive units. Administrators and Asset managers set a minimum
(it is part of the model, in the catalogue). Everybody who can see assets can see the counts.
**How long it takes:** a minute for the form, plus the time to scan the serial numbers; up to 500 units at a time.

## Before you start

- **The model must exist.** Models are set up in **Settings**, **Models** (a model belongs to a category, such as
  Laptops, and its units get that category's tags, such as `LAP00201`). Receiving does not create models. A maker
  that is not listed yet can be added from the model form: press **New manufacturer** next to **Manufacturer**, type
  the name and choose **Create manufacturer**; it is chosen for the model at once.
- **One model per delivery.** A box with two models is two receipts: receive one, press **Receive more**, choose the
  other model.
- **Every unit needs a serial number.** Each line of the form becomes one asset. A unit without a serial number is
  added with **New asset** on **Assets** instead.
- **A USB barcode scanner works.** A scanner types the serial number and presses Enter; in the serial number box Enter
  only starts a new line, so you can scan box after box without touching the keyboard.
- **Know the words.** The counts follow the asset's status (see [Log a repair](05-log-a-repair.md) for statuses):

  | Column             | Which units                                                                                                        |
  | ------------------ | ------------------------------------------------------------------------------------------------------------------ |
  | **Total**          | every unit that is not archived, whatever its status (the next four added up)                                      |
  | **In stock**       | a ready-to-deploy status: on the shelf, ready to hand out. The minimum is compared with this number                |
  | **Assigned**       | checked out or lent                                                                                                |
  | **Not deployable** | in repair, broken, pending, or given a retired status by hand                                                      |
  | **Lost**           | marked as lost or stolen                                                                                           |
  | **Archived**       | archived or disposed of; not part of **Total**                                                                     |

## Steps

### 1. See your models and their units

Open **Stock** in the sidebar and choose the tab **Models** (the page is called **Models, accessories and
consumables**). Every model is listed with its counts, its **Minimum** and, when it is at or below the minimum, the
badge **Low stock**. Search by model name or number, filter by **Category** or **Manufacturer**, or tick **Low stock
only**.

![The Models tab of Stock](img/09-stock-models.png)

Every number is a link: **In stock** of the Latitude 5440 opens **Assets** showing exactly those laptops, **Archived**
the archived ones. Click the model's name to open its page.

![The page of one model](img/09-model-page.png)

### 2. Open the receive form

Press **Receive units**. It is on the model's page (top right), at the top of the **Models** tab and in each model's row
(**Receive units of Latitude 5440**), and next to **New asset** on **Assets**. From a model's page or row the model is
already chosen.

### 3. Enter the serial numbers

![The receive form with three serial numbers](img/09-receive-form.png)

1. **Model**: start typing the name and choose it (already filled when you came from the model).
2. **Serial numbers, one per line**: click in the box and scan each laptop's serial number, or type one per line.
   Blank lines are ignored. The line under the box counts them ("3 serial numbers"); **At most 500 per receipt**.
3. While you type, every line is checked. A serial number that appears twice in the list, or that another asset
   already has, is listed under the box with its line number, and the **Create** button stays off until it is fixed:

   ![A serial number another asset already has](img/09-receive-taken.png)

   - "Line 3: Serial number PF3K2A01 appears more than once in the list." Remove the repeated line.
   - "Line 2: Serial number PF3K2A07 is already used by LAP00012." That laptop is already in the register: **Open the
     asset** to check it, and remove the line (or correct a mistyped serial number).

### 4. Fill in what the units share

Under **Shared details** ("Every unit of this receipt gets these"), all optional:

- **Purchase date** and **Purchase cost per unit**, **Supplier** and **Order number** (from the delivery note).
- **Location**: where the box goes, for example the IT store room.
- **Status**: received units start in stock (**Ready to deploy**). You can choose another status, for example one for
  units still waiting to be set up; a deployed status is not offered, because nobody holds them yet.
- **Department** and **Notes**.

Press **Create 3 assets**. Either every unit is created or none: if anything is refused, the form says what and nothing
is saved ("We could not create the assets. Nothing was saved."). If the connection drops while you wait, press the button
again: the same receipt is never created twice.

### 5. Print the labels and check the assets

![Three assets created](img/09-receive-done.png)

The page says **3 assets created** with the model and the tags (for example "Latitude 5440: tags LAP00201 to LAP00203."). Each
laptop got the next tag of its category and an **Added to Axemtra** entry in its history.

- **Print labels for these assets** opens the label window for exactly these laptops ("3 assets match the current
  filter"). Choose the label sheet and continue as in [Print and apply labels](03-print-and-apply-labels.md).

  ![The label window for the new assets](img/09-receive-labels.png)

- **View assets** opens **Assets** with only these laptops, under the filter chip **Received together**.
- **Receive more** starts a new receipt and keeps the shared details, for the next box of the same delivery.

Back on the **Models** tab, **Total** and **In stock** of the Latitude 5440 are three higher.

### 6. Set a minimum

A minimum tells you when the shelf runs low. On the model's page, in the **Minimum in stock** card, press **Edit** (or
**Set one** when there is none yet). You can also set **Minimum in stock** when you edit the model in **Settings**,
**Models**.

![Setting the minimum](img/09-minimum-dialog.png)

Type a whole number and press **Save minimum**. Leave it empty for no minimum; **0** tells you when none is left. The
units counted are the ones **In stock** (ready to deploy), so a laptop that is checked out, in repair or lost does not
count.

### 7. When a model runs low

When **In stock** falls to the minimum or below it, for example when the next laptop is checked out:

- The model shows **Low stock** on the **Models** tab and its page says "Low stock: 3 in stock (minimum 5)."

  ![A model at its minimum](img/09-model-low.png)

- The dashboard's **Low stock** panel lists it first, with "3 in stock (minimum 5)".
- Within a few seconds the bell has **Low stock: Latitude 5440**, "Latitude 5440 is at or below its minimum. 3 in stock
  (minimum 5)." **View** opens the model.

  ![The bell entry](img/09-bell-low.png)

You are told **once** per drop, not for every laptop that leaves afterwards. When stock rises above the minimum again
(you receive a new box), the warning is re-armed and the next drop tells you again. Setting a minimum that is already
reached tells you at once.

Who is told: the people who add assets (Administrators and Asset managers) who work for the whole organisation. By
default it is in the bell and in the **Daily summary** email; each person can change that in the **User menu**,
**Notification settings** (the type is called **Low model stock**), and an Administrator can change who gets it in
**Settings**, **Notification rules**.

## Cables, chargers, toner and other items without serial numbers

Items you count instead of tracking one by one are **accessories** (lent out and returned, such as chargers) and
**consumables** (used up, such as toner). They live on the **Accessories** and **Consumables** tabs of **Stock** and need
a category of their own kind. Create one in **Settings**, **Categories**: press **New category** and choose the **Kind**
**Accessory** or **Consumable** (the kind cannot be changed later; custom fields and tag prefixes are for asset
categories only). Or, in the **New accessory** or **New consumable** form, press **New category** next to **Category**:
the category is created with the right kind and chosen for you. An archived category comes back with **Restore** (tick
**Show archived** in **Settings**, **Categories**).

## What a site-limited user sees

A user whose access is limited to one site (see [Limit a user to a site](06-limit-a-user-to-a-site.md)) sees every
model, but the counts cover only the units at that site, and **Low stock** compares the minimum with those counts.

- When they receive units, **Location** is required and offers only places in their site.
- A serial number that an asset at another site already has is refused as "Serial number PF3K2A07 is already used by
  another asset." (without its tag): the same serial number cannot be used twice in the organisation, but they do not see
  where it is.
- They are **not** sent the **Low model stock** notification, because the minimum is about the whole organisation's
  stock. They cannot change a minimum (the catalogue is managed for the whole organisation).

## If something goes wrong

| What you see                                                     | What to do                                                                                                                                |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| The model is not in the **Model** list                           | It does not exist yet, or it was archived. Ask an Administrator or Asset manager to add it in **Settings**, **Models**.                   |
| **Receive units** is not shown                                   | Your role cannot add assets (Technicians, Auditors and Viewers can only look). Ask an Asset manager.                                      |
| "At most 500 serial numbers per receipt. Remove 20."             | Split the delivery: receive the first 500, then **Receive more** for the rest.                                                            |
| "Serial number ... is already used by LAP00012."                 | That unit is already in the register (perhaps imported earlier). Open it to check, and remove the line.                                   |
| A scanned serial number has extra characters or is cut short     | The scanner's settings add or drop characters; correct the line by hand, and see [Print and apply labels](03-print-and-apply-labels.md). |
| "We could not create the assets. Nothing was saved."             | Read the message under the field it names (for example a cost that is not an amount), fix it and press **Create** again.                  |
| The counts look too low                                          | Your access may be limited to a site: the counts cover only that site. Archived units are in **Archived**, not in **Total**.              |
| You set a minimum but nobody was told                            | **In stock** is above it, or you are limited to a site, or the type is switched off in **Notification settings**. Look at the model's page. |
| You received units into the wrong model                          | Open them with **View assets** and change the **Model** of each one (**Edit**), or select them, **Archive**, and receive them again under the right model (an archived asset's serial number can be used again). |

## Related guides

- [Print and apply labels](03-print-and-apply-labels.md): label sheets, the start position and the test print.
- [Import your spreadsheet (CSV or Excel)](01-import-your-spreadsheet.md): for many models at once, or units you already
  have.
- [Limit a user to a site](06-limit-a-user-to-a-site.md): what a site-limited user can see and do.
