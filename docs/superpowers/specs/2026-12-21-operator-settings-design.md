# Operator console: Settings (step 1: Email, Branding, General)

Approved by the founder on 2026-12-21. Target release 0.8.8. Step 2 (Storage, with the move between R2 and S3) is a
separate design later; nothing of it is built in step 1.

## Why

The client wants to run the service without a developer or access to the server: change the logo, the e-mail account and
a few service-wide settings from the operator console.

## Goals

- A **Settings** item in the console's side panel, with the tabs **Branding**, **Email** and **General**.
- A change applies within about a minute in every process (api, worker, scheduler), without a restart.
- An empty setting falls back to the server's environment value, so an existing server behaves as before.

## Not in this step, and never

- No setting for the product name: it stays Axemtra (founder 2026-12-21).
- Storage settings and the file move: step 2.
- The phone app's icon (needs a store release) and the logos of the website and the docs (built in).
- Never in the console: database passwords, the master key, the backup keys and passphrase. The console says so on
  the page in one line. One stolen operator login must not reach the backups.

## Behaviour

**Every change** asks for the operator's authenticator code again (as provider keys and prices do; wrong codes count like
failed sign-ins), needs `If-Match`, and is in the operator audit log with the names of the changed fields, never a secret.
**Secrets** are encrypted with the master key as payment provider keys are, never returned by the API (only "set" and the
last 4 characters), never logged. An empty secret field on save keeps the stored one.

**Email:** SMTP host, port, security (TLS or STARTTLS), user, password, sender name and address. The settings are saved as a
draft; **Send a test email** goes to the signed-in operator's own address; only a draft whose test passed, unchanged since,
can be **switched on**. **Use the server's settings** goes back to the environment. A host chosen here passes the outbound
address guard (no private addresses unless the allow-list names them). The provider's error is shown in plain words.
Mail that is already queued uses the settings in force when it is sent.

**Branding:** a logo and a favicon, each with a preview on light and dark and **Use the default**. PNG, JPEG or WebP (no
SVG: it can carry scripts), size-limited, decoded and re-encoded on the server before it is stored. Shown in the web app's
sign-in pages and side panel, in e-mails, and on invoices and credit notes issued after the change (an issued document
never changes). The operator console keeps its own mark (amended by the founder on 2026-12-21: it shows the operator's logo and tab icon). The public image addresses are cacheable and change with the image.

**General:** the support address (web app, phone app, e-mails), public sign-up on or off, the company details of invoices
(legal name, address, GSTIN, state; validated as the billing code needs them), and the Google and Microsoft sign-in
keys. Switching sign-up on shows what it does. The company details apply to documents issued afterwards.

## Approaches considered

- **In steps, storage last** (chosen): the client sees something sooner and the file move gets its own testing.
- Everything in one release: later, and the risky part delays the simple ones.
- Editing the server's variables in Coolify (today): needs a developer and a restart.

## Left to the builder

Table shape, module boundaries, cache and refresh, exact limits, wording. Constraints: least privilege for each database role,
the contract workflow (gen.mjs first), six languages where customers see text, accessibility, tests of failure cases.
