# 15. Move from Snipe-IT

Bring everything from a running Snipe-IT into Asset Tracker with its address and an API token: assets with their
custom fields, people, locations, models and categories, licences with their seats and keys, accessories,
consumables, maintenances, and (if you want) the check-out history and the files attached to assets. You see a dry run
of the whole move before anything is written, and you can run it again later: it updates what it imported, it never
creates it twice. Written for **version 0.5.2** (unreleased); no screenshots yet.

**Who can do it:** an **Administrator** of the whole organisation (permission `integration:manage`). Other roles, and
an Administrator limited to one site (guide 6), do not see the Snipe-IT import.

## Before you start

1. **Create an API token in Snipe-IT.** Sign in to Snipe-IT as a user who can see everything you want to move (a
   super user is simplest), open your name (top right) > **Manage API keys**, **Create new token**, give it a name
   such as "Asset Tracker" and copy the token (Snipe-IT shows it once).
2. **Know the address** you open Snipe-IT at, for example `https://snipe.example.com` (with or without `/api/v1`).
3. **Hosted Snipe-IT** allows 120 requests a minute; we keep to that. A **self-hosted** Snipe-IT may allow more (its
   `API_THROTTLE_PER_MINUTE` and `MAX_RESULTS` settings): you can raise the rate of a saved connection.
4. Asset Tracker never connects to private or internal network addresses (`10.x`, `192.168.x`, `localhost`, cloud
   metadata...). A Snipe-IT that is only reachable inside your network cannot be reached from the Cloud. (A
   self-hosted installation of Asset Tracker can allow its own network: `OUTBOUND_PRIVATE_ALLOWLIST`.)

## 1. Connect

**Imports > Import from Snipe-IT** (also in **Settings > Snipe-IT import** and the command palette).

1. Enter the **address** and the **API token**, or pick a **saved connection**.
2. **Test connection.** You see how many assets the token can read and how long the move takes, or a plain reason it
   failed: the token was refused, the address is not a Snipe-IT, the certificate is not valid, the address is on a
   private network, and so on.
3. **Save this connection for repeat imports** is off by default. Off: the token is used for this import only and
   deleted with the connection when the import is finished or cancelled. On: it is kept, encrypted, under the name you
   give. The token is never shown again, in either case.

## 2. Choose what to import

All 15 kinds are ticked by default. What a kind needs comes along: assets bring their models, categories, status
labels, suppliers, locations and users; licences bring their seats.

- **Include check-out history**: who had each asset and when, from Snipe-IT's activity report, into each asset's
  history. Usually a few minutes; the screen shows the estimate. You can leave it out.
- **Include files**: the files attached to assets in Snipe-IT (invoices, warranties...). One request per asset, so it
  takes longest (about 50 minutes for 5,000 assets at 120 requests a minute); each file is virus-scanned like an
  upload, and only the file types uploads accept are taken (PDF, pictures, Office documents, CSV).

**Start reading from Snipe-IT.** Reading writes nothing to your register. If Snipe-IT asks us to slow down, the screen
says so and continues by itself. You can close the page: the import runs on the server, and reopening it shows where
it is.

## 3. Dry run

When everything is read, **Run the dry run**. The table shows, per kind, how many objects Snipe-IT has, how many were
read, and what the import **would** create, update or skip, and why (expand a line for the reasons). For people,
locations, assets, licences and seats, **Review rows** opens the row-by-row dry run you know from spreadsheet imports
(guide 1). Nothing has been written yet.

## 4. Import

**Import N records.** The import goes kind by kind, in the order that makes the references work (categories before
models, people before the assets they hold). One object that cannot be imported is noted with its reason and does not
stop the rest. At the end you see the report: in Snipe-IT, read, created, updated, skipped, problems, per kind.

If the import stopped (Snipe-IT was unreachable for a while), **Resume** carries on from where it stopped; nothing is
read or imported twice. **Cancel import** stops it after the current step; what is imported stays.

## 5. Run it again

Start another import from the same Snipe-IT (a saved connection makes this quick). People, locations, assets and
licences are **updated** from Snipe-IT; nothing is created twice. Categories, models, suppliers, status labels,
accessories and consumables that exist are left as they are (you may have tidied them); seats, maintenances, history
and files that were imported are not imported again. Something deleted in Snipe-IT is not deleted here.

## What goes where

| Snipe-IT                          | Asset Tracker                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------ |
| Fieldsets and custom fields       | Custom fields of assets (encrypted Snipe-IT fields are not imported)                             |
| Status labels                     | Status labels (same name, else a new label of the same type)                                     |
| Suppliers                         | Vendors                                                                                          |
| Companies                         | Not imported: one organisation per account                                                       |
| Categories, manufacturers, models | Categories (asset, accessory, consumable, licence), manufacturers, models                        |
| Departments                       | Departments                                                                                      |
| Locations                         | Locations, with their parents (`/` and `>` in a name become `-`)                                 |
| Users                             | People. No logins, passwords or roles: invite the people who need to sign in (guide 7)          |
| Assets                            | Assets; checked out to a user = checked out to that person; to a location = at that location    |
| Accessories, consumables          | Accessories, consumables (stock = what Snipe-IT has left)                                        |
| Licences and seats                | Licences (the key stored encrypted, guide 14) and the seats held by people and assets           |
| Maintenances                      | Repair records of the asset                                                                      |
| Check-out history (optional)      | The asset's history, at the original dates                                                       |
| Files of assets (optional)        | Attachments of the asset                                                                         |

Chromebooks that **google2snipe** put into Snipe-IT come across like any asset: serial number, model, asset tag, and
the Google values (org unit path, OS version, auto update expiration...) as custom fields of the same names.

A Snipe-IT custom field becomes a field for all your assets. When you already have a field with the same key in
other categories only (for example **MAC address** of Network equipment), the import adds that field to the
categories of the imported assets that have a value, with the same name and type, and keeps every value. The dry run
tells you before anything is written.

Costs are taken in your organisation's currency (Snipe-IT does not send one).

## Saved connections

The **Snipe-IT import** page lists the saved connections: **Test**, start an **Import**, or **Delete** (the token is
deleted with it). The token of a saved connection can be replaced; a new address needs the token for that address.
