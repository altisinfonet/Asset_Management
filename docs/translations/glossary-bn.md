# Bengali glossary (বাংলা শব্দকোষ)

_Plan decision 37 of [INTERNATIONAL-PLAN.md](../INTERNATIONAL-PLAN.md), Bengali as the seventh language (ED-106). A first
draft for the Bengali translation of the web app, the phone app, the e-mails, the notifications and the invoice PDF;
shipped as **beta** until a native speaker reviews it. It is written for readers in West Bengal and the rest of India
and is understood in Bangladesh (the regional formats `bn-IN` and `bn-BD` differ only in how a date or an amount is
written, never in the text). How the files work: [translations.md](../engineering/translations.md)._

## Style

- Polite **আপনি** form throughout; imperative buttons end in **-ুন** (সংরক্ষণ করুন, বাতিল করুন, যোগ করুন, সম্পাদনা করুন).
  Buttons stay short. Standard colloquial written Bengali (**চলিত ভাষা**), as newspapers and Indian software
  use it: "করুন", "হয়েছে", never the old literary (সাধু) forms such as "করিয়াছে".
- Bengali script, with the **dari (।)** ending a full sentence; a short label has no full stop. The question mark, comma and
  colon are the Latin ones.
- Plain, clear business Bengali as Indian software uses it, not literary Bengali. Where Indian users know the English
  word better, it is **transliterated** (ড্যাশবোর্ড, সেটিংস, লগ, রিপোর্ট, অ্যাকাউন্ট, অ্যাসেট) or kept in Latin letters
  (QR, API, CSV, PDF, GST, GSTIN, UPI, SAC, URL, ID, 2FA, e-mail addresses). A loanword with the vowel sign **্যা**
  (অ্যাসেট, অ্যাকাউন্ট, ক্যাটাগরি) is written with the sign, not with a plain আ.
- **Axemtra** is a name and stays in Latin letters, as do the names of payment providers (Razorpay, Cashfree, Stripe,
  Paddle), Snipe-IT and other products. The plan names (Free, Starter, Pro, Enterprise) stay in Latin letters.
- **Digits stay Western (0-9), never ০-৯.** Dates, amounts, percentages and counts come formatted by the regional
  format, which writes Latin digits for Bengali (`bn-IN-u-nu-latn`), never by the translation. A number inside a
  translated sentence is a `{placeholder}`. A person may still _type_ ০-৯: the apps read them as 0-9.
- Every `{placeholder}` stays exactly as in English; Bengali word order (verb last) may move it. Plural forms keep
  `_one` / `_other`: Bengali's `one` covers 0 and 1, so write the `one` form so that it reads right for "0 অ্যাসেট"
  and "1 অ্যাসেট" (a number plus a noun, no singular-only wording).
- A Bengali conjunct (যুক্তাক্ষর) is typed as the Unicode letters with the hasanta (্) and never replaced by a picture
  or a spaced form (ক্ষ, জ্ঞ, ন্ত, স্ট). A word is never split across lines by hand.

## Terms

| English | Bengali | Note |
| --- | --- | --- |
| Asset | অ্যাসেট | transliterated, as in Indian IT asset software; the formal সম্পদ reads as wealth or property |
| Asset tag | অ্যাসেট ট্যাগ | |
| Location | অবস্থান | |
| Person / people | ব্যক্তি / ব্যক্তিরা | |
| Department | বিভাগ | |
| Category | শ্রেণি | |
| Model | মডেল | |
| Manufacturer | প্রস্তুতকারক | |
| Vendor / supplier | বিক্রেতা | |
| Status | স্থিতি | |
| Status label | স্থিতি লেবেল | |
| Ready (deployable) | প্রস্তুত | |
| Assigned (deployed) | বরাদ্দ করা হয়েছে | |
| Lost | হারিয়ে গেছে | |
| Archive / archived | আর্কাইভ করুন / আর্কাইভ করা হয়েছে | সংরক্ষণ is kept for "Save", so the archive is transliterated |
| Check out (hand over) | ইস্যু করুন / ইস্যু করা | "issue", as Indian stores and IT departments say |
| Check in (take back) | ফেরত নিন / ফেরত | |
| Transfer | স্থানান্তর করুন | |
| Custody | তত্ত্বাবধান | who holds an asset; হেফাজত is avoided (it reads as police custody) |
| Holder | ধারক | |
| Condition | অবস্থা | |
| Loan / on loan | ধার / ধারে | |
| Loaner (asset) | ধারের অ্যাসেট | |
| Loaner pool | ধারের পুল | |
| Due back / due date | ফেরতের তারিখ / নির্ধারিত তারিখ | |
| Overdue | সময়সীমা পার | |
| Extend (a loan) | সময়সীমা বাড়ান | |
| Stock (consumables) | স্টক | |
| Receive (stock) | গ্রহণ করুন | |
| Stocktake | স্টক যাচাই | "stock verification", the Indian audit term (physical verification) |
| Repair | মেরামত | |
| Warranty | ওয়ারেন্টি | |
| Depreciation | অবচয় | the standard Bengali accounting term |
| Licence (software) | লাইসেন্স | |
| Seat (of a licence) | সিট | |
| Expiry / expires | মেয়াদ শেষ / মেয়াদ শেষ হয় | |
| Label (printed) | লেবেল | |
| Scan | স্ক্যান করুন | |
| Photo | ছবি | |
| Attachment / file | ফাইল | |
| Custom field | কাস্টম ফিল্ড | |
| Saved view | সংরক্ষিত ভিউ | |
| Import / export | ইম্পোর্ট / এক্সপোর্ট | |
| Report | রিপোর্ট | |
| Dashboard | ড্যাশবোর্ড | |
| Settings | সেটিংস | |
| Audit log | অডিট লগ | |
| Notification | বিজ্ঞপ্তি | |
| Organisation | প্রতিষ্ঠান | |
| Administrator / admin | অ্যাডমিন | role name; the formal প্রশাসক is not used |
| Operator (platform console) | অপারেটর | |
| Account | অ্যাকাউন্ট | |
| Sign in / sign out / sign up | সাইন ইন / সাইন আউট / সাইন আপ | |
| Password | পাসওয়ার্ড | |
| Two-factor authentication | দুই ধাপে যাচাইকরণ (2FA) | |
| Plan | প্ল্যান | |
| Subscription | সাবস্ক্রিপশন | |
| Renewal / renew | নবীকরণ / নবীকরণ করুন | West Bengal's form; Bangladesh writes নবায়ন, understood by both |
| Invoice / tax invoice | ইনভয়েস / ট্যাক্স ইনভয়েস | |
| Credit note | ক্রেডিট নোট | |
| Billing details | বিলিং বিবরণ | |
| Payment | পেমেন্ট | |
| Payment provider | পেমেন্ট প্রদানকারী | |
| Refund | রিফান্ড | |
| Price | মূল্য | |
| Tax ID | ট্যাক্স ID | |
| Financial year | আর্থিক বছর | |
| Language / regional format | ভাষা / আঞ্চলিক ফরম্যাট | |
| Time zone | সময় অঞ্চল | |
| Support request | সহায়তার অনুরোধ | |
| Help | সহায়তা | |
| API key | API কী | |
| Webhook | ওয়েবহুক | |
| Offline / queue (phone) | অফলাইন / কিউ | কিউ (not সারি) because সারি is the table row |
| Beta | বিটা | |
| Save / cancel / delete | সংরক্ষণ করুন / বাতিল করুন / মুছুন | |
| Add / edit / remove | যোগ করুন / সম্পাদনা করুন / সরান | |
| Try again | আবার চেষ্টা করুন | |
| Accessory / consumable | অ্যাকসেসরি / কনজিউমেবল | |
| Sublocation | উপ-অবস্থান | |
| Authenticator app / recovery code | অথেনটিকেটর অ্যাপ / রিকভারি কোড | |
| Session | সেশন | |
| Role | ভূমিকা | |
| Invitation | আমন্ত্রণ | |
| User | ব্যবহারকারী | |
| Pending | অপেক্ষমাণ | |
| Not deployable | ব্যবহারের অযোগ্য | |
| Retired | অবসরপ্রাপ্ত | |
| Serial (number) | সিরিয়াল (নম্বর) | |
| Filter / column | ফিল্টার / কলাম | |
| Device | ডিভাইস | |
| Theme (light / dark) | থিম (লাইট / ডার্ক) | |
| Home location | মূল অবস্থান | |
| Borrower / lend | ধারগ্রহীতা / ধার দিন | |
| Found / missing / unexpected (stocktake) | পাওয়া গেছে / অনুপস্থিত / অপ্রত্যাশিত | অনুপস্থিত (not found in a count) is kept apart from হারিয়ে গেছে (lost) |
| Flag for review | পর্যালোচনার জন্য চিহ্নিত করুন | |
| Dispose / write off | নিষ্পত্তি করুন / অবলোপন করুন | অবলোপন is the accounting term for a write-off |
| Undo / restore | পূর্বাবস্থায় ফেরান / পুনরুদ্ধার করুন | |
| Revoke | প্রত্যাহার করুন | one word for both API keys and support access |
| Owner | মালিক | |
| Grace period | রেয়াতকাল | |
| Support access / support session | সহায়তা অ্যাক্সেস / সহায়তা সেশন | |
| Contact support / support team | সহায়তার সঙ্গে যোগাযোগ করুন / সহায়তা দল | |
| Erased person | মুছে ফেলা ব্যক্তি | |
| Enabled / disabled | চালু / বন্ধ | kept apart from সক্রিয় / নিষ্ক্রিয় (active / inactive) |
| Active / inactive | সক্রিয় / নিষ্ক্রিয় | |
| Row / value / error | সারি / মান / ত্রুটি | |
| Preview / template / default | প্রিভিউ / টেমপ্লেট / ডিফল্ট | |
| Dry run / mapping | ড্রাই রান / ম্যাপিং | |
| Endpoint / event / delivery (webhooks) | এন্ডপয়েন্ট / ইভেন্ট / ডেলিভারি | |
| Signature / signing secret | স্বাক্ষর / সাইনিং সিক্রেট | |
| Payment method | পেমেন্ট পদ্ধতি | |
| Plan names (Free, Starter, Pro, Enterprise) | unchanged | names |
| Settings > Plan and billing | সেটিংস > প্ল্যান ও বিলিং | menu paths are written in Bengali with ">" |
| Me (phone tab) / Home (phone tab) | আমি / হোম | |

## Points for the reviewer

1. **অ্যাসেট vs সম্পদ** for "asset": the draft uses অ্যাসেট everywhere.
2. **Check out / check in** as **ইস্যু করুন / ফেরত নিন** (issue / take back) rather than a transliteration.
3. **Stocktake** as **স্টক যাচাই**.
4. **Status** as **স্থিতি** (bank statements and accounts use it) and **Condition** as **অবস্থা**; a reviewer may prefer
   স্ট্যাটাস for Status.
5. **Admin** transliterated (অ্যাডমিন) rather than প্রশাসক.
6. **Overdue** as **সময়সীমা পার**.
7. **Renewal** as **নবীকরণ** (West Bengal) rather than **নবায়ন** (Bangladesh).
8. **Revoke** as the one word **প্রত্যাহার করুন** (the Hindi draft uses two).
9. The invoice PDF keeps the legally required English terms GSTIN, CGST, SGST, IGST, SAC and LUT; its title is
   "ট্যাক্স ইনভয়েস". Whether a bilingual (Bengali and English) title is wanted for GST compliance is a question for the
   accountant. The PDF is set in Noto Sans Bengali (Regular and Bold) so that conjuncts and vowel signs shape correctly.
