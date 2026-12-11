import { siteConfig } from '@site/config';

/** Questions on the home and pricing pages; plain facts of the product and plans (docs/FEATURES.md, plans.ts). */
export function faqItems(): { q: string; a: string }[] {
  const name = siteConfig.productName;
  return [
    {
      q: `Who is ${name} for?`,
      a: 'Schools, nonprofits and small organisations that lend, move and count devices and equipment: IT staff and office administrators, with no technical knowledge needed.',
    },
    {
      q: 'Do retired devices count towards my plan?',
      a: 'No. Plans count active assets only: retired, disposed and archived assets never count, and every plan has unlimited users.',
    },
    {
      q: 'Is there a phone app?',
      a: 'Yes, for iPhone and Android: scan a label to see the asset, check it out or in, take photos, log a repair and run a stocktake. It is being tested now and comes to the App Store and Google Play with the public launch.',
    },
    {
      q: 'Can I bring my existing list?',
      a: 'Yes. Import a CSV or Excel file with a dry run that shows every problem before anything is saved, a Google Admin (ChromeOS) export, or everything from a running Snipe-IT.',
    },
    {
      q: 'Can I get my data out?',
      a: 'At any time: an Administrator downloads all of the organisation’s data as one zip file, and every list exports to CSV.',
    },
    {
      q: 'Is the API on every plan?',
      a: 'Yes. The REST API and webhooks are on every plan, including Free; only the number of requests a minute grows with the plan.',
    },
    {
      q: 'Do the prices include GST?',
      a: 'No. Prices are in Indian rupees before GST, which is added at checkout. Paying yearly costs about ten months of the monthly price.',
    },
  ];
}
