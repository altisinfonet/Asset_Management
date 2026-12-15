# Arabic glossary (ar)

_Step 3 of [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) (plan decision 37), 0.8.2. A first draft written with the
translation of the web, the phone, the e-mails, the notifications, the invoices and the website; it is shipped as
**beta** until a native Arabic speaker has reviewed it. The reviewer checks these choices first: a change here is a
search-and-replace across `apps/web/src/i18n/locales/ar.json`, `apps/mobile/src/i18n/messages/ar.ts`,
`apps/mobile/locales/ar.json`, `apps/site/src/i18n/locales/ar.json` and the three `apps/api/src/*/locales/ar.json`
files._

## Conventions

- **Modern Standard Arabic** as business software writes it across the Gulf, the Levant and North Africa (the
  conventions of Microsoft's and Google's Arabic interfaces): no dialect words, no Egyptian or Gulf colloquialisms.
  Polite and neutral; the reader is addressed in the masculine singular, as those interfaces do (`اختر`, `أدخل`,
  `مؤسستك`), which Arabic readers take as the neutral form.
- **Buttons and menu items** are a verbal noun (masdar), as in Microsoft and Google Arabic UIs: `حفظ`, `إلغاء`,
  `حذف`, `تعديل`, `إضافة`, `تسليم`, `إرجاع`. **Instructions** in a sentence use the imperative (`اختر موقعًا`) or
  `يمكنك ...`; error messages say what happened and what to do (`تعذّر حفظ ...، حاول مرة أخرى.`).
- **Punctuation**: the Arabic comma `،`, semicolon `؛` and question mark `؟`; the full stop `.`, the colon `:` and
  the exclamation mark `!` are the common ones. Quotation marks `«...»`. No space before punctuation.
- **Numbers**: the apps format every number, date and amount through `Intl` with the person's regional format; a
  text never writes a formatted number. Where a translation must write a digit (an example such as "24 hours" in the
  English text), it writes Western digits `0-9`, like the English source, never `٠-٩` by hand.
- **Percent**: write `٪` (U+066A, the Arabic percent sign) after a number in Arabic text, or rephrase (`بنسبة {rate}٪`).
  A Latin `%` after a number inside right-to-left text is displayed before it (`%9`, AUDIT B.106).
- **Placeholders** stay exactly as in English (`{name}`, `{count}`); the app isolates each text value inside the
  Arabic sentence (U+2068/U+2069), so an asset tag, an e-mail or an English name keeps its own order. Do not add
  quotation marks around a placeholder unless the English text has them.
- **Plurals**: CLDR's six forms for every plural text (see below).
- **Never translated** (written in Latin letters inside the Arabic sentence): Asset Tracker, the plan names (Free,
  Starter, Pro, Enterprise), GST, CGST, SGST, IGST, GSTIN, UPI, QR, API, CSV, XLSX, PDF, URL, SSO, SAML, SCIM,
  Webhook, JSON, HTTPS, Razorpay, Cashfree, PayU, Stripe, Paddle, Snipe-IT, Google, Microsoft, Apple, Android, iOS,
  Excel, the names of keys (`Ctrl`, `Enter`, `Esc`), e-mail addresses, web addresses, asset tags and other codes.
- **Mirrored text**: "Settings > Data export" paths keep `>` (the browser mirrors it in a right-to-left paragraph,
  so it points the reading way); write the Arabic names of the pages: `الإعدادات > تصدير البيانات`.
- Legal drafts keep their draft marker (`مسودة`), and warnings and legal texts are never shortened.

## Plural forms

Arabic has six forms (CLDR, `Intl.PluralRules('ar')`). The number may be left out where the word already says it
(`{count}` is optional in a plural text; every other placeholder stays).

| Form | Numbers | Pattern | Example (asset) |
| --- | --- | --- | --- |
| `_zero` | 0 | a sentence without a number where it reads better | `لا توجد أصول` / `0 أصل` |
| `_one` | 1 | the singular, without the number | `أصل واحد` |
| `_two` | 2 | the dual, without the number | `أصلان` (subject) / `أصلين` (object) |
| `_few` | 3-10, 103-110... | number + genitive plural | `{count} أصول` |
| `_many` | 11-99, 111-199... | number + accusative singular | `{count} أصلًا` |
| `_other` | 100, 1000, 0.5... | number + genitive singular | `{count} أصل` |

When a counted word is in a label with a colon (`الأصول: {count}`), the six forms may be identical.

## Terms

| English | Arabic | Note |
| --- | --- | --- |
| asset | **أصل** (pl. أصول) | The usual word of asset management software (`إدارة الأصول`). |
| active assets (the billed meter) | الأصول النشطة | |
| asset tag | **رمز الأصل** | The identifier printed on the label. Not `علامة` (also "mark", "brand"). |
| label (printed) | ملصق (pl. ملصقات) | |
| serial number | الرقم التسلسلي | |
| location | الموقع (pl. المواقع) | |
| home location | الموقع الأساسي | |
| person / people | شخص / الأشخاص | The people who hold assets (not necessarily users). |
| user (who signs in) | مستخدم | |
| department | قسم (pl. أقسام) | |
| category | فئة | |
| model | طراز (pl. طُرُز) | Not the colloquial `موديل`. |
| manufacturer | الشركة المصنّعة | |
| vendor / supplier | المورّد | |
| company (of a group) | الشركة | |
| status (label) | الحالة | |
| condition (good, fair, poor, damaged) | **الحالة المادية** (جيدة، مقبولة، سيئة، تالفة) | Kept apart from status (`الحالة`). |
| custom field | حقل مخصّص | |
| check out (verb / noun) | **تسليم** (سلّم) | "Checked out to Ada": `مُسلَّم إلى Ada`. |
| check in (verb / noun) | **إرجاع** (أرجع) | |
| transfer | نقل | |
| custody | **العهدة** | The Gulf and Levant word for what an employee holds; "custody history": `سجل العهدة`. |
| held by | في عهدة | |
| assigned (status "Deployed") | مُسلَّم | |
| ready (status "Deployable") | جاهز | |
| not deployable | غير جاهز للاستخدام | |
| pending | قيد الانتظار | |
| lost | مفقود | |
| retire / retired | إخراج من الخدمة / خارج الخدمة | |
| dispose / disposed | التخلّص / تم التخلّص منه | |
| archive / archived | أرشفة / مؤرشف | |
| loan | إعارة | |
| loaner (device) | أصل إعارة | |
| loaners (menu) | الإعارات | |
| loaner pool | مجموعة الإعارة | |
| loaner desk | مكتب الإعارة | |
| borrower | المستعير | |
| lend / extend a loan | إعارة / تمديد الإعارة | |
| due back / expected return | موعد الإرجاع | |
| overdue | متأخر | |
| stocktake | **الجرد** | One count: `عملية جرد`. |
| stock (consumables) | المخزون | |
| stock item | صنف مخزون | |
| accessory | ملحق (pl. ملحقات) | |
| consumable | مادة استهلاكية (pl. مواد استهلاكية) | |
| receive (stock) | استلام | |
| quantity / minimum | الكمية / الحد الأدنى | |
| repair | إصلاح | Statuses: مُبلَّغ عنه، مفتوح، قيد التنفيذ، مكتمل، ملغى. |
| warranty | الضمان | |
| purchase cost / purchase date | تكلفة الشراء / تاريخ الشراء | |
| residual value | القيمة المتبقية | |
| depreciation | الإهلاك | The accounting term (IFRS Arabic). |
| job title | المسمى الوظيفي | |
| upload / download | رفع / تنزيل | |
| file / photo / attachment | ملف / صورة / مرفق | |
| storage (files and photos) | مساحة التخزين | |
| scan | مسح | Scanning a code: `مسح الرمز`. |
| QR code / barcode | رمز QR / الرمز الشريطي | |
| licence (software) | ترخيص (pl. تراخيص) | |
| seat (of a licence) | مقعد (pl. مقاعد) | As in Microsoft's Arabic licensing pages. |
| organisation | **المؤسسة** | |
| administrator | المسؤول | Microsoft's term. |
| owner (of the organisation) | المالك | |
| member | عضو | |
| role | الدور | |
| operator (the platform's staff) | المشغّل | "operator console": `وحدة تحكم المشغّل`. |
| plan (pricing tier) | **الخطة** | "Plan and billing": `الخطة والفوترة`. |
| subscription | الاشتراك | |
| trial | الفترة التجريبية | |
| billing | الفوترة | |
| billing period: monthly / yearly | فترة الفوترة: شهري / سنوي | |
| invoice | فاتورة | Tax invoice: `فاتورة ضريبية`. |
| credit note | إشعار دائن | |
| refund | استرداد | |
| renewal | التجديد | |
| checkout (the payment page) | الدفع | Not `تسليم`. |
| payment provider | مزوّد الدفع | |
| payment method | طريقة الدفع | |
| payment mode Live / Test | مباشر / تجريبي | |
| tax ID / VAT | الرقم الضريبي / ضريبة القيمة المضافة | GST stays GST. |
| billing details | بيانات الفوترة | |
| price / currency | السعر / العملة | |
| dashboard | لوحة المعلومات | |
| settings | الإعدادات | |
| report | تقرير | |
| audit log | سجل التدقيق | |
| import / export | استيراد / تصدير | |
| saved view | عرض محفوظ | |
| filter / sort / search | تصفية / فرز / بحث | |
| notification | إشعار | |
| digest (daily) | الملخص اليومي | |
| sign in / sign out | تسجيل الدخول / تسجيل الخروج | |
| sign up | إنشاء حساب | |
| password | كلمة المرور | |
| two-step verification | التحقق بخطوتين | |
| authenticator app / recovery code | تطبيق المصادقة / رمز الاسترداد | |
| passkey | مفتاح المرور | Apple's and Google's Arabic term. |
| sign-in link | رابط تسجيل الدخول | |
| e-mail | البريد الإلكتروني | |
| API key | مفتاح API | |
| webhook / endpoint / delivery | Webhook / نقطة النهاية / عملية إرسال | |
| dry run | تشغيل تجريبي | |
| support request / support access / support session | طلب دعم / وصول الدعم / جلسة دعم | |
| language / date and number format | اللغة / تنسيق التاريخ والأرقام | "regional format": `التنسيق الإقليمي`. |
| time zone | المنطقة الزمنية | |
| financial year | السنة المالية | |
| first day of the week | أول يوم في الأسبوع | |
| country | الدولة | |
| retry queue (phone) | قائمة الانتظار | |
| history / activity | السجل / النشاط | |
| note | ملاحظة | |
| beta | تجريبي | "Deutsch (beta)" reads `Deutsch (تجريبي)`. |
| draft (legal) | مسودة | |
| save / cancel / delete / edit / add / close | حفظ / إلغاء / حذف / تعديل / إضافة / إغلاق | |
| back / next / done / retry | رجوع / التالي / تم / إعادة المحاولة | |

## For the reviewer

Please check first, in this order:

1. The core words: `أصل` for asset, `رمز الأصل` for asset tag, `تسليم` / `إرجاع` for check out / check in, `العهدة`
   for custody, `الحالة المادية` for condition, `الجرد` for stocktake, `مقعد` for a licence seat, `الخطة` for plan,
   `المؤسسة` for organisation.
2. The plural forms of the most visible counts (the dashboard, the assets list, the stocktake, the bell).
3. The tone of the e-mails (sign-in, invitation, billing) and the Arabic invoice PDF (`فاتورة ضريبية`,
   `إشعار دائن`, the legal mentions), and the number, percent and code placement inside sentences.
4. The website's home and pricing pages and the legal drafts.
5. Masculine singular address: keep it, or move to the plural or to impersonal forms (`يُرجى ...`) throughout.
