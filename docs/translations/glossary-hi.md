# Hindi glossary (हिन्दी शब्दावली)

_Step 2 of [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md) (plan decision 37). A first draft for the Hindi translation
of the web app, the phone app, the e-mails, the notifications and the invoice PDF; shipped as **beta** until a native
speaker reviews it. How the files work: [translations.md](../engineering/translations.md)._

## Style

- Polite **आप** form throughout; imperative buttons end in **-ें** (सहेजें, हटाएँ, जोड़ें). Buttons stay short.
- Devanagari, with nukta in loanwords (फ़ाइल, फ़ोटो, फ़ील्ड, ज़रूरी). Hindi danda **।** ends a full sentence; a short
  label has no full stop.
- Plain, clear business Hindi as Indian software uses it, not literary Hindi. Where Indian users know the English word
  better, it is **transliterated** (डैशबोर्ड, सेटिंग्स, लॉग, रिपोर्ट) or kept in Latin letters (QR, API, CSV, PDF,
  GST, GSTIN, UPI, SAC, URL, ID, 2FA, e-mail addresses).
- **Asset Tracker** is a name and stays in Latin letters, as do the names of payment providers (Razorpay, Cashfree,
  Stripe, Paddle), Snipe-IT and other products.
- Digits stay Western (0-9); dates and amounts come formatted by the regional format, never by the translation.
- Every `{placeholder}` stays exactly as in English; Hindi word order (verb last) may move it.

## Terms

| English | Hindi | Note |
| --- | --- | --- |
| Asset | एसेट | transliterated, as in Indian IT asset software; the formal परिसंपत्ति reads as accounting |
| Asset tag | एसेट टैग | |
| Location | स्थान | |
| Person / people | व्यक्ति / लोग | |
| Department | विभाग | |
| Category | श्रेणी | |
| Model | मॉडल | |
| Manufacturer | निर्माता | |
| Vendor / supplier | विक्रेता | |
| Status | स्थिति | |
| Status label | स्थिति लेबल | |
| Ready (deployable) | तैयार | |
| Assigned (deployed) | सौंपा गया | |
| Lost | गुम | |
| Archive / archived | आर्काइव करें / आर्काइव किया गया | |
| Check out (hand over) | जारी करें / जारी करना | "issue", as Indian stores and IT departments say |
| Check in (take back) | वापस लें / वापसी | |
| Transfer | ट्रांसफ़र करें | |
| Custody | कस्टडी | who holds an asset; widely understood |
| Holder | धारक | |
| Condition | हालत | |
| Loan / on loan | उधार / उधार पर | |
| Loaner (asset) | उधार एसेट | |
| Loaner pool | उधार पूल | |
| Due back / due date | लौटाने की तारीख / नियत तारीख | |
| Overdue | समय-सीमा पार | |
| Extend (a loan) | अवधि बढ़ाएँ | |
| Stock (consumables) | स्टॉक | |
| Receive (stock) | प्राप्त करें | |
| Stocktake | स्टॉक सत्यापन | "stock verification", the Indian audit term (physical verification) |
| Repair | मरम्मत | |
| Warranty | वारंटी | |
| Depreciation | मूल्यह्रास | |
| Licence (software) | लाइसेंस | |
| Seat (of a licence) | सीट | |
| Expiry / expires | समाप्ति / समाप्त होता है | |
| Label (printed) | लेबल | |
| Scan | स्कैन करें | |
| Photo | फ़ोटो | |
| Attachment / file | फ़ाइल | |
| Custom field | कस्टम फ़ील्ड | |
| Saved view | सहेजा गया व्यू | |
| Import / export | इम्पोर्ट / एक्सपोर्ट | |
| Report | रिपोर्ट | |
| Dashboard | डैशबोर्ड | |
| Settings | सेटिंग्स | |
| Audit log | ऑडिट लॉग | |
| Notification | सूचना | |
| Organisation | संगठन | |
| Administrator / admin | एडमिन | role name; the formal व्यवस्थापक is not used |
| Operator (platform console) | ऑपरेटर | |
| Account | खाता | |
| Sign in / sign out / sign up | साइन इन / साइन आउट / साइन अप | |
| Password | पासवर्ड | |
| Two-factor authentication | दो-चरणीय सत्यापन (2FA) | |
| Plan | प्लान | |
| Subscription | सब्सक्रिप्शन | |
| Renewal / renew | नवीनीकरण / नवीनीकरण करें | |
| Invoice / tax invoice | इनवॉइस / टैक्स इनवॉइस | |
| Credit note | क्रेडिट नोट | |
| Billing details | बिलिंग विवरण | |
| Payment | भुगतान | |
| Payment provider | भुगतान प्रदाता | |
| Refund | रिफ़ंड | |
| Price | मूल्य | |
| Tax ID | टैक्स ID | |
| Financial year | वित्तीय वर्ष | |
| Language / regional format | भाषा / क्षेत्रीय प्रारूप | |
| Time zone | समय क्षेत्र | |
| Support request | सहायता अनुरोध | |
| Help | सहायता | |
| API key | API कुंजी | |
| Webhook | वेबहुक | |
| Offline / queue (phone) | ऑफ़लाइन / कतार | |
| Beta | बीटा | |
| Save / cancel / delete | सहेजें / रद्द करें / हटाएँ | |
| Add / edit / remove | जोड़ें / संपादित करें / हटाएँ | |
| Try again | फिर से कोशिश करें | |
| Accessory / consumable | एक्सेसरी / कंज़्यूमेबल | |
| Sublocation | उप-स्थान | |
| Authenticator app / recovery code | ऑथेंटिकेटर ऐप / रिकवरी कोड | |
| Session | सत्र | |
| Role | भूमिका | |
| Invitation | आमंत्रण | |
| User | उपयोगकर्ता | |
| Pending | लंबित | |
| Not deployable | उपयोग योग्य नहीं | |
| Retired | सेवानिवृत्त | |
| Serial (number) | सीरियल (नंबर) | |
| Filter / column | फ़िल्टर / कॉलम | |
| Device | डिवाइस | |
| Theme (light / dark) | थीम (लाइट / डार्क) | |
| Home location | मुख्य स्थान | |
| Borrower / lend | उधारकर्ता / उधार दें | |
| Found / missing / unexpected (stocktake) | मिला / गायब / अप्रत्याशित | गायब (not found in a count) is kept apart from गुम (lost) |
| Flag for review | समीक्षा के लिए चिह्नित करें | |
| Dispose / write off | निपटान करें / बट्टे खाते में डालें | |
| Undo / restore | पूर्ववत करें / पुनर्स्थापित करें | |
| Revoke | रद्द करें (API keys) / निरस्त करें (support access) | two words in the draft; the reviewer may unify |
| Owner | मालिक | |
| Grace period | छूट अवधि | |
| Support access / support session | सहायता एक्सेस / सहायता सत्र | |
| Contact support / support team | सहायता से संपर्क करें / सहायता टीम | |
| Erased person | मिटाया गया व्यक्ति | |
| Enabled / disabled | सक्षम / अक्षम | |
| Active / inactive | सक्रिय / निष्क्रिय | |
| Row / value / error | पंक्ति / मान / त्रुटि | |
| Preview / template / default | पूर्वावलोकन / टेम्पलेट / डिफ़ॉल्ट | |
| Dry run / mapping | ड्राई रन / मैपिंग | |
| Endpoint / event / delivery (webhooks) | एंडपॉइंट / इवेंट / डिलीवरी | |
| Signature / signing secret | हस्ताक्षर / साइनिंग सीक्रेट | |
| Payment method | भुगतान विधि | |
| Plan names (Free, Starter, Pro, Enterprise) | unchanged | names |
| Settings > Plan and billing | सेटिंग्स > प्लान और बिलिंग | menu paths are written in Hindi with ">" |
| Me (phone tab) / Home (phone tab) | मैं / होम | |

## Points for the reviewer

1. **एसेट vs परिसंपत्ति** for "asset": the draft uses एसेट everywhere.
2. **Check out / check in** as **जारी करें / वापस लें** (issue / take back) rather than a transliteration.
3. **Stocktake** as **स्टॉक सत्यापन**.
4. **Admin** transliterated (एडमिन) rather than व्यवस्थापक.
5. **Overdue** as **समय-सीमा पार**.
6. The invoice PDF keeps the legally required English terms GSTIN, CGST, SGST, IGST, SAC and LUT; its title is
   "टैक्स इनवॉइस". Whether a bilingual (Hindi and English) title is wanted for GST compliance is a question for the
   accountant.
