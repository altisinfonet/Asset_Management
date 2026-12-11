import { siteConfig, siteUrl } from '@site/config';
import { LegalPage, type LegalSection } from '@/components/legal-page';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/terms/',
  title: 'Terms of service (draft)',
  description: `The terms for using ${siteConfig.productName}. Draft for legal review.`,
});

/** DRAFT FOR THE LAWYER (F-11, F-31): headings and plain statements of how plans and the service work today. */
function sections(): LegalSection[] {
  const { productName: product, companyName: company, supportEmail: email } = siteConfig;
  return [
    {
      id: 'agreement',
      heading: 'The agreement',
      paragraphs: [
        `These terms are an agreement between ${company} and the organisation that signs up for ${product} at ${siteUrl} ("you"). The person who signs up confirms that they may accept them for the organisation.`,
      ],
    },
    {
      id: 'accounts',
      heading: 'Accounts',
      items: [
        'Each user has their own sign-in; keep passwords and recovery codes safe.',
        'Administrators decide who has access and with which role, and are responsible for the people they invite.',
        'One Free organisation per person; more organisations on a paid plan.',
      ],
    },
    {
      id: 'plans',
      heading: 'Plans, prices and payment',
      items: [
        'Plans are limited by active assets; retired, disposed and archived assets do not count. Users are unlimited.',
        'Paid plans are billed monthly or yearly in advance in Indian rupees, plus GST, through our payment provider, and renew automatically until cancelled.',
        'When an organisation is over its plan’s limit, it can still see, change and export everything but cannot add more until it upgrades or retires assets.',
        '[Refunds, cancellation and the end of a paid period: lawyer and founder to decide.]',
        'Enterprise plans are agreed in writing; that agreement wins over these terms where they differ.',
        '[Price changes: N days of notice; a subscription keeps its price until it renews.]',
      ],
    },
    {
      id: 'use',
      heading: 'Acceptable use',
      items: [
        'Do not break the law, infringe others’ rights, or upload malware.',
        'Do not try to reach another organisation’s data, test our security without written permission, or overload the service; the API has rate limits per plan.',
        'Do not resell the service without an agreement with us.',
      ],
    },
    {
      id: 'data',
      heading: 'Your data',
      items: [
        'You own the data you put in. We use it only to provide the service, as the Privacy policy says.',
        'You can export all of your data at any time, also after a paid plan ends [for N days].',
        'You are responsible for having the right to record the people in your organisation, including any consent for students.',
        '[Data processing agreement: reference and how to sign it.]',
      ],
    },
    {
      id: 'service',
      heading: 'The service',
      items: [
        'We work to keep the service available and secure and announce planned maintenance in advance. [Service level, if any: lawyer and founder to decide.]',
        'We may improve and change features; we will not remove a core feature of a paid plan during its paid period without notice.',
        'Our support team accesses your organisation only with an Administrator’s consent, as granted in the app.',
      ],
    },
    {
      id: 'ending',
      heading: 'Suspension and ending',
      items: [
        'You can stop at any time; an Administrator can export the data first.',
        'We may suspend an organisation for unpaid invoices [after N days] or serious breach of these terms, with notice where possible.',
        'After an organisation ends, its data is deleted [after N days].',
      ],
    },
    {
      id: 'ip',
      heading: 'Intellectual property',
      paragraphs: [
        `${company} owns ${product}, its software and its brand. You get the right to use it under these terms while your plan lasts.`,
      ],
    },
    {
      id: 'liability',
      heading: 'Warranties and liability',
      paragraphs: [
        '[Disclaimer of warranties, cap on liability (for example the fees paid in the last 12 months), exclusions, indemnity: lawyer to write.]',
      ],
    },
    {
      id: 'law',
      heading: 'Governing law',
      paragraphs: [
        'These terms are governed by the laws of India; the courts of [city] have jurisdiction.',
      ],
    },
    {
      id: 'changes',
      heading: 'Changes and contact',
      paragraphs: [
        `We will tell Administrators about material changes [N days] before they take effect. Questions: ${email}.`,
      ],
    },
  ];
}

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      lead={`The terms for using ${siteConfig.productName}.`}
      updated="[Date]"
      sections={sections()}
    />
  );
}
