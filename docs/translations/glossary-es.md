# Glossary: Spanish (`es`)

_Step 2 of [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) (plan decision 37). The first draft of the Spanish texts
(web, phone, e-mails, invoices) follows this list; the native reviewer checks the list first, then the texts. A change
here is a change in every file (`apps/web/src/i18n/locales/es.json`, `apps/mobile/src/i18n/messages/es.ts`,
`apps/api/src/{mail,notifications,billing}/locales/es.json`)._

## Style

- **Neutral international Spanish**, understood in Spain and Latin America: no `vosotros`, no regionalisms
  (no "ordenador"/"computadora": "equipo"; no "móvil"/"celular": "teléfono"; no "coger").
- **Usted** throughout ("Elija", "Puede", "su organización"); buttons and menu items in the **infinitive**
  ("Guardar", "Cancelar", "Prestar"), as in Microsoft's and Google's Spanish products.
- Sentence case for titles ("Plan y facturación", not "Plan Y Facturación").
- "Asset Tracker" is never translated; product names (Snipe-IT, Razorpay, Stripe, Paddle, PayPal, Google, Microsoft),
  standard codes (GST, GSTIN, CGST, SGST, IGST, SAC, LUT, CSV, XLSX, PDF, QR, API, URL, SSO, SAML, OIDC, SCIM, TOTP,
  IP) stay as they are.
- Inclusive by structure, not by "@" or "x": "la persona", "quien lo tiene", "las personas usuarias" only where
  natural; "usuario" is acceptable for a login.
- Dates, numbers and currencies come formatted from the code; texts never contain them.
- Punctuation: opening ¿ and ¡; no space before ":"; quotation marks as in English ("...") in UI texts.

## Terms

| English | Spanish | Notes |
| --- | --- | --- |
| asset | activo | "activos" in lists; never "bien" |
| asset tag | etiqueta de activo / código de activo | the printed label is "etiqueta"; the identifier `{tag}` is "código" |
| label (printed) | etiqueta | "imprimir etiquetas" |
| location | ubicación | |
| person / people | persona / personas | the directory of people, not only logins |
| user (a login) | usuario | |
| organisation | organización | |
| department | departamento | |
| company | empresa | |
| category | categoría | |
| model | modelo | |
| manufacturer | fabricante | |
| supplier / vendor | proveedor | |
| check out | asignar (an asset to a person), "entregar" in the sentence | button: "Asignar" |
| check in | devolver / recibir de vuelta | button: "Devolver" |
| checked out | asignado | "asignado a {name}" |
| custody | custodia | "en custodia de" |
| transfer | transferir | |
| loan | préstamo | |
| lend | prestar | |
| loaner (device) | equipo de préstamo | |
| loaner pool | grupo de préstamo | "Préstamos" as menu name |
| loaner desk | mostrador de préstamos | |
| borrower | prestatario / persona que lo tiene en préstamo | "prestatario" in tables |
| overdue | vencido | "préstamo vencido" |
| return (a loan) | devolución / devolver | |
| stocktake | inventario | the event: "inventario"; counting: "recuento" |
| count (in a stocktake) | recuento / contar | |
| scan | escanear / escaneo | |
| stock | existencias / stock | "existencias" in sentences, "Stock" as menu name |
| accessory | accesorio | |
| consumable | consumible | |
| low stock | existencias bajas | |
| reorder | reponer / reposición | |
| repair | reparación | |
| maintenance | mantenimiento | |
| warranty | garantía | |
| licence / license | licencia | |
| seat (of a licence) | puesto | "puestos en uso" |
| licence key | clave de licencia | |
| expiry | vencimiento / caducidad | "fecha de vencimiento" |
| depreciation | depreciación | |
| lifecycle | ciclo de vida | |
| retire / dispose | retirar / dar de baja | |
| archive | archivar | |
| audit log | registro de auditoría | |
| report | informe | |
| dashboard | panel | |
| saved view | vista guardada | |
| import / export | importar / exportar; importación / exportación | |
| field (custom) | campo (personalizado) | |
| photo / file | foto / archivo | |
| sign in / sign out | iniciar sesión / cerrar sesión | |
| sign up | registrarse / registro | |
| sign-in link | enlace de inicio de sesión | |
| password | contraseña | |
| two-step verification | verificación en dos pasos | |
| administrator | administrador | |
| role / permission | rol / permiso | |
| scope (location scope) | ámbito | "ámbito de ubicaciones" |
| operator (platform operator) | operador | the Asset Tracker team's console: "consola del operador" |
| support access | acceso de soporte | |
| support session | sesión de soporte | |
| plan | plan | |
| subscription | suscripción | |
| billing | facturación | "Plan y facturación" |
| billing details | datos de facturación | |
| invoice | factura | GST "tax invoice": "factura con impuestos" literally "factura fiscal GST" |
| credit note | nota de crédito | |
| refund | reembolso | |
| renewal / renew | renovación / renovar | |
| trial | prueba | "período de prueba" |
| grace period | período de gracia | |
| payment provider | proveedor de pagos | |
| merchant of record | comerciante registrado (merchant of record) | |
| tax ID | identificación fiscal | |
| price (per currency) | precio | |
| before tax | antes de impuestos | |
| webhook | webhook | |
| API key | clave de API | |
| notification | notificación | |
| digest (daily) | resumen (diario) | |
| settings | configuración | menu: "Configuración" |
| language / regional format | idioma / formato regional | |
| time zone | zona horaria | |
| financial year | año fiscal | |
| device | equipo / dispositivo | "equipo" for hardware assets, "dispositivo" for phones |
| phone (the app) | teléfono / aplicación móvil | |
| queue (offline) | cola | "acciones en cola" |
| offline | sin conexión | |
| undo | deshacer | |
| draft (legal) | BORRADOR PARA EL ABOGADO (DRAFT FOR THE LAWYER) | the English marker is kept next to the Spanish one |

## Points for the reviewer

1. **Check out / check in**: "asignar" / "devolver" was chosen over "dar salida" / "dar entrada" (warehouse words) as
   assets mostly go to people. Confirm or replace across the files.
2. **Stocktake**: "inventario" (Spain and Latin America); "recuento" for the counting itself.
3. **Seat**: "puesto" (Microsoft's term for licence seats).
4. **Loaner pool**: "grupo de préstamo"; "pool de préstamo" is also common in IT departments.
5. **Stock**: "existencias" in sentences, the menu name kept as "Stock" (short and common in both regions).
6. **Credit note**: "nota de crédito" (Latin America and the GST context); Spain says "factura rectificativa" for its own
   invoices, which is a different legal document; the GST invoice is Indian and keeps "nota de crédito".
7. **Usted** everywhere, also in the phone app.
