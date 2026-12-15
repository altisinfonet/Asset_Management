# Import your spreadsheet (CSV or Excel)

Bring the devices you already track in a spreadsheet into the Asset Tracker, in one go. You upload the file, say which
column is which, look at a preview, and only then save. This guide uses a small list of science tablets as the example.

**Who can do this:** Administrators and Asset managers (the people who may "run imports").
**How long it takes:** about ten minutes for a list you have already cleaned up.

## Before you start

- **Your file.** A CSV file, a text file with tabs between the columns, or an Excel file saved as **.xlsx**. In Excel's
  **Save As**, these work: **Excel Workbook (.xlsx)**, **CSV UTF-8 (Comma delimited) (.csv)**, **CSV (Comma delimited)
  (.csv)** and **Unicode Text (.txt)**; a `.tsv` file from another program works too. The old **.xls** format (Excel
  97-2003 Workbook) is refused: open it in Excel and use Save As. Keep the rows on the first sheet, with the column
  titles in the first row. A file can hold up to 100,000 rows. The upload screen shows the size limit.
- **Prices** may be written as plain numbers (`44000`, `44,000.00`, `1,14,900.00`) or with a currency, as registers
  often do: `Rs.44000/-`, `Rs 44,000/-`, `INR 44000`, `₹ 58,000`, `$1,299.99`, `US$ 1,200`, `1.234,50 €`. A word such
  as "donated" is an error for that row.
  - **A currency in the column title counts for the whole column.** When the title of the price column names a
    currency, such as **Price (Rs)**, **Cost in INR**, **Price ₹**, **Cost (USD)**, **Amount $**, **Price EUR** or
    **£**, the plain numbers of that column are in that currency: `58000` under **Price (Rs)** is 58,000 rupees, even
    when your organisation uses US dollars. The word must stand on its own ("Rs" inside another word does not count).
    "Rs" is the rupee of your organisation when it uses one (Pakistani, Sri Lankan, Nepalese, Mauritian or Seychelles
    rupee), else the Indian rupee; "$" is likewise your organisation's dollar, else the US dollar.
  - **Which currency wins**, first to last: a currency written in the cell itself (`$1,200` under **Price (Rs)** stays
    dollars); a **Currency** column of the file, on the rows where it is filled; a currency you set in the wizard (the
    one you choose beside **Purchase cost** in step 4, a fixed currency, or **Currency of costs without one**); the
    currency in the column title; your organisation's currency.
  - Prices are stored in their own currency. Nothing is converted.
- **One row per device.** Every device needs a **category** (for example "Laptops" or "Phones and tablets"). If your
  sheet has no category column, you can choose one category for the whole file in step 4.
- **Get the order right.** An asset can only point at things that exist, or that the import is allowed to create:
  - Created for you if missing: categories, manufacturers, models, departments and suppliers (vendors). Locations
    too on your organisation's first import; once it has any location, a location the file names that does not exist
    is an error unless you choose to create it in step 5 (so a typo does not become a new place).
  - **Must exist already:** people (the "Assigned to" column) and status labels. Import your people first if you want
    devices checked out to them (use **People** on the first screen of the same wizard).
  - A good order for a first import: locations, departments, people, then assets.
- **A template helps.** The first screen offers a template with the columns the tracker expects (CSV or Excel). You do
  not have to use it: you can match your own column names in step 4.
- **Make a copy** of your spreadsheet. Nothing in it is changed, but it is good practice, and you will want it to fix
  mistakes.

> A sample file for this guide is in [`tools/samples/school-devices.csv`](tools/samples/school-devices.csv). It has two
> deliberate mistakes, so you can see how errors are shown.

## Steps

### 1. Open the import wizard

Go to **Assets** and press **Import** (top right), or open **Settings** and choose **Imports**, then press **New
import**. The list shows your earlier imports; on a new installation it is empty.

![The Imports page with no imports yet](img/01-import-list.png)

### 2. Choose the kind of data

Pick **Assets** and press **Continue**. If you want a template first, press **Download the Assets template (CSV)** or
**Download the Assets template (Excel)**. **What the template contains** explains every column.

![Choosing the kind of data](img/01-import-choose.png)

### 3. Upload your file

Press **Choose a file** (or drop the file on the box). The box takes `.csv`, `.txt`, `.tsv` and `.xlsx` files. The file
is checked for viruses and then read. This takes a few seconds. Nothing is imported yet.

![Uploading the file](img/01-import-upload.png)

### 4. Match your columns

The screen lists every column of your file. For each one it suggests where it goes (the **Goes to** column) and shows
how sure it is: **Exact**, **Suggested** or **Chosen by you**. It also shows examples from your file, so you can check
at a glance.

![Matching columns](img/01-import-columns.png)

1. Look at each row. If a suggestion is wrong, open the list in **Goes to** and pick the right field. Choose **(Do not
   import)** for a column you do not need.
2. Make sure the **Category** field is matched to a column (every asset needs one; until then the page says so). No
   category column? Choose one under **Defaults for empty cells**.
   - Under the column matched to **Purchase cost**, a line says which currency its plain numbers get, for example
     **Currency: INR (from the column name "Price (Rs)")**. To change it, open the list below that line: choose another
     currency, or **Use the organisation's currency**. Your choice is kept in the mapping, so a saved mapping brings it
     back next time. A price that names its own currency (`$1,200`) keeps it.
3. Below the table, check **Duplicates and settings**:

   - **Recognise existing assets by**: how the tracker decides that a row is a device it already has (**Tag, else
     serial number** is a good choice: a row is the device with its tag, or with its serial number when the row has no
     tag). With this choice a row with a **new** tag whose serial number another device already has is an error
     ("Serial number ... is already used by ..."): the same serial number is never given to two devices. Check whether
     the row is that device with a new label, or a typing mistake.
   - **When the record exists already**: **Leave it as it is**, **Update it with the file**, or **Report an error**.
   - **Dates in the file are written**: day first (`15.12.2026`, `15/12/2026`), month first (`12/15/2026`) or year
     first (`2026-12-15`). Since 0.8.0 it starts from your organisation's date and number format (guide
     [28](28-language-and-regional-format.md)), and the line above the preview says so; change it if the file is
     written another way. With **Work it out** a date such as `03/11/2025` that can be read two ways is reported,
     never guessed.
   - **Numbers in the file are written**: with a decimal point (`1,234.50`) or a decimal comma (`1.234,50`), also
     started from your organisation's format; and **Currency of costs without one**.
   - **This is how we read the file**: a preview of the first dates and prices of the file as the import will read
     them, with the month written out (`03/04/2026 is read as 3 April 2026`) and a price in your own format. A value
     the chosen format cannot read is shown in red. Check it before the dry run.

   ![Duplicates and settings, and defaults for empty cells](img/01-import-options.png)

4. If you will import a file like this again, type a name under **Saved mappings** and press **Save this mapping**.
   Next time, choose it and your columns are matched at once.
5. Press **Continue**.

### 5. Match values

Now the tracker compares the _words_ in your file with the records it has: categories, manufacturers, models, statuses
and locations. Capital letters and extra spaces do not matter.

For each word the **What happens** column says one of:

- **Matches …**: it found the record, and the dry run will use it.
- **Will be created**: it does not exist yet and will be made (not allowed for statuses).
- **Not found: its rows will be errors**: you must decide. People are never created unless you say so: a name or
  e-mail address in the **Assigned to** column that is not in **People** makes its rows errors.
- **Needs a decision**, with how many rows will be errors and the reason under it: a record of that name exists, but
  those rows would still fail. Two cases: a room name such as "Lab 1" that several places have (also when your file
  creates one, for example from "Main Building / Lab 1"): "2 rows will be errors"; and a model that exists under another
  category than the rows' own: only the rows of the other category fail, so it says which, for example "3 rows in
  category Network will be errors". Choose the right record under **Use an existing one**, write the full path ("Main
  Building > Lab 1") in your file, or point the category at the model's category. A long reason shows two lines; press
  **Show the whole reason** to read the rest.

This screen uses the same rules as the dry run, so a word it shows as matched never fails later for its name. To
decide, use **Your choice**: **Use an existing one**, **Create it** or **Leave it empty**. Status labels are never
created by an import, so words such as "Good" or "Needs repair" must be pointed at a status you have (here **Ready to
deploy** and **In repair**). The shortcut **Create all that are missing** creates everything that can be created.

Locations work like this once your organisation has any location: a place in the file that matches nothing is **Not
found: its rows will be errors**, and the screen says why ("your organisation already has locations, so a typo does not
become a new place"). Check the spelling first; if the places are really new, press **Create all that are missing**, or
set **When a location matches nothing** to **Create it**. Your organisation's first import (no location yet) creates the
places as before. A saved mapping template that sets this choice keeps it.

![Matching the statuses of the file to your status labels](img/01-import-values.png)

When every word is settled, press **Run the dry run**.

### 6. Read the dry run

The dry run checks every row exactly as the real import would, but **saves nothing**. The banner says so: **Preview.
Nothing has been saved yet.**

![Result of the dry run, with the rows below](img/01-import-dryrun.png)

The four boxes tell you the story: **Will create**, **Will update**, **Skipped** and **Errors**. Under them:

- One line under the banner says what was checked now: every row, including against the categories, models, locations
  and departments the import creates on the way (they are made for the check and taken back). Only what can change
  before you press **Import** (a tag or serial number someone else takes, a record someone edits) is decided then. In a
  locations import, the rows below a parent location that the same import creates are counted in that line too: their
  last checks run when you import.
- When the prices of the file are not in your organisation's currency, one more line says so, for example **Prices in
  this file are in INR; your organisation uses USD. They are stored in INR.** The amounts are not converted.

- **Why rows were rejected** lists the problems, in plain words, with the column they are about.
- **Records the import would create on the way** lists the places and models that will be made, for example the new
  room in the example.
- The buttons **All rows**, **Errors**, **With warnings**, **Skipped**, **Will create** and **Will update** filter the
  table. Every row shows its number in your file, the tag or name, and **What happens**.
- A row that repeats an earlier tag or serial number is **Skipped** (the message names the first row), not an error.
- A summary line at the end of the sheet, a single cell such as "TOTAL ITEMS: 120", is **Skipped** with "A summary
  line (...), not data; skipped."
- When you import the same file a second time and nothing in it changed, every row is **Skipped** and a blue note says
  **Nothing to change: every row matches what is already there.** That is the expected result, not a problem: the
  devices are already in the register. (The orange **No row can be imported** appears only when rows really fail.)

### 7. Fix the errors, or leave them out

At the bottom of the preview you have three honest options:

![The error list and the buttons under the preview](img/01-import-dryrun-errors.png)

- **Fix and upload again**: go back, correct your spreadsheet, upload it again. Best when there are many errors.
- **Download error report**: a CSV file with one line for each rejected row. Open it in Excel (see "The error report"
  below), correct the rows, and import them in a later run.
- **Import N rows**: import the good rows now. The rows with errors are **not** imported (an orange banner says how
  many). You can import the corrected rows afterwards.

**Back to columns** lets you change your matching, and **Run the dry run again** repeats the check after you changed
something.

### 8. Import

Press **Import 7 rows** (the number is the number of good rows). A progress bar shows **Imported x of y rows**. You can
leave the page: the import keeps running and you can come back from **All imports**. A notification in the bell tells you
when it is done.

### 9. Check the result

**Import finished** shows how many records were **Created**, **Updated**, **Skipped** and **Failed**, and lists the
rows that could not be imported.

![The finished import](img/01-import-done.png)

- **View assets** opens the register.
- **Print labels for the new assets** opens the **Print labels** window for exactly the assets this import created
  ("7 assets match the current filter" in the example; see [Print and apply labels](03-print-and-apply-labels.md)).
- **Download error report** is here again.

An import cannot be undone yet. If something came in wrong, fix the assets in the register (or archive them).

## The error report

The error report is an ordinary CSV file. Each line starts with five extra columns, followed by **your own columns,
unchanged**, so you can correct the row in place:

| Column     | What it tells you                                   |
| ---------- | --------------------------------------------------- |
| `Row`      | The number of the row among your data rows          |
| `Line`     | The line in the file (it counts the title line too) |
| `Fields`   | The field the problem is about                      |
| `Problems` | What is wrong, in words                             |
| `Warnings` | Things the import will do on the way                |

For the example file the report says: row 6, field `purchase_cost`, "Purchase cost "about 389" is not a number", and
row 8, fields `category, model`, "The row has no category (map a Category column or choose a default category)" (the
model is named too, because it can only be matched once the device has a category). Correct those
two cells in your spreadsheet, then upload the file again. Rows that were already imported are **left as they are**
(with the default setting **Leave it as it is**), so only the two corrected devices are created.

## How long the details are kept

After an import has finished, the tracker keeps the **rows of your file, the sample cells and the uploaded file for 30
days**, then removes them. The counts, the settings and the history stay. After that, the import page says **The
details of this import were removed**, the table of rows is gone and the error report is empty. So:

- **Download the error report before the 30 days are over** if you still need it.
- The devices themselves are ordinary records and are never removed by this.
- The reason: the file can contain personal data (names, e-mail addresses), and keeping it forever would be a risk
  without a benefit. Whoever runs your installation can change the period.

## If something goes wrong

| What you see                                                               | What it means and what to do                                                                                                                      |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Old Excel files (.xls) are not supported."                                | Open the file in Excel and choose Save As, **Excel Workbook (.xlsx)**, **CSV** or **Unicode Text (.txt)**.                                        |
| "a number cannot be read"                                                  | A cost cell holds text such as "about 389" or "donated". Make it a number; `Rs.44000/-` and `INR 44000` are fine.                                 |
| "Asset tag ... is already used by another asset."                          | The row is a new device (its serial number matches none), but its tag belongs to another device. Correct the tag, or the serial number.          |
| "a required value is missing (category)"                                   | The row has no category. Fill it in, or choose a default category in step 4.                                                                      |
| "a date can be read two ways"                                              | `03/11/2025` could be 3 November or 11 March. Choose how dates are written under **Dates in the file are written**.                               |
| "Not found: its rows will be errors" (step 5)                              | A word in your file matches nothing and cannot be created (statuses, people). Use **Use an existing one**, or **Leave it empty**.                 |
| "Same tag or serial number as row N of the file; skipped."                 | Two rows describe the same device. The first one wins. Remove the duplicate from your sheet if it is a mistake.                                   |
| "Serial number ... is already used by ..."                                 | The row has a new tag, but another device has that serial number. Use that device's tag, correct the serial number, or leave the row out.        |
| "Needs a decision: N rows ... will be errors" (step 5)                     | The name exists, but those rows would still fail (the reason is under it). Choose a record under **Use an existing one**, or write the full path. |
| "Nothing to change: every row matches what is already there." (step 6)     | The file was imported before and nothing in it changed. There is nothing to do.                                                                   |
| "... matches 2 locations ...; write the full path ..."                     | Several places have that room name. Write the whole path in your file, such as "Main Building > Lab 1", or decide it in step 5.                  |
| "a value is too long or too large"                                         | A cell is longer than its field allows; the row says the limit ("Too long: at most 200 characters."). Shorten it.                                |
| "The record was edited after the dry run"                                  | Somebody changed that asset between the preview and the import. It was left alone. Run the import again for that row.                             |
| "The file, your choices or the dry run changed after the one you reviewed" | Something changed after you looked at the preview. Press **Run the dry run again** and review the new result.                                     |
| "Too many imports are running at once."                                    | The organisation can run only a few imports at the same time. Wait a moment and try again.                                                        |
| "You can see where this import stands, but not the rows of the file."      | Your role may look at imports but not run them. Ask an Administrator or Asset manager.                                                            |
| The screen stays on "Reading your file..."                                 | The file is first checked for viruses and then read. Wait a minute. If an error appears instead, press **Check again**, or upload the file again. |
| **Nothing to import**                                                      | Every row has an error or is skipped. Fix the file and press **Fix and upload again**.                                                            |
| You pressed **Import** and want to stop                                    | Press **Cancel import**. The import stops after the current batch; rows already written stay in the register.                                     |
| You closed the page in the middle                                          | Nothing is lost. Open **Imports** and press **Continue** next to the unfinished import.                                                           |

## Related guides

- [Import from Google Admin (ChromeOS)](02-import-from-google-admin.md), the same wizard with the columns matched for
  you.
- [Schools (K-12): students, homerooms and carts](08-schools-k12-mapping.md), how to import students.
- [Print and apply labels](03-print-and-apply-labels.md), the next step after an import of assets.
