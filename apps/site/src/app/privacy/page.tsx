import { siteConfig } from '@site/config';
import { LegalPage, type LegalSection } from '@/components/legal-page';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/privacy/',
  title: 'Privacy policy (draft)',
  description: `How ${siteConfig.companyName} handles personal data in ${siteConfig.productName}. Draft for legal review.`,
});

/**
 * DRAFT FOR THE LAWYER (F-11, F-31): a structure that follows the Digital Personal Data Protection Act, 2023 (India)
 * and plain statements of what the product does (docs/FEATURES.md, ED-62, ED-80). The lawyer writes the final text.
 */
function sections(): LegalSection[] {
  const {
    productName: product,
    companyName: company,
    supportEmail: email,
    contactAddress: address,
  } = siteConfig;
  return [
    {
      id: 'who',
      heading: 'Who we are',
      paragraphs: [
        `${product} is a service run by ${company}, ${address} ("we", "us"). This policy explains what personal data we handle when you visit this website, sign up, use ${product} on the web or the phone, or contact us.`,
        `For the records an organisation keeps in ${product} (its people, devices and their history), the organisation is the Data Fiduciary and we process that data on its behalf and on its instructions, as its Data Processor. For our own accounts, billing and website, we are the Data Fiduciary. [Lawyer: confirm the roles and the wording of the data processing agreement.]`,
      ],
    },
    {
      id: 'data',
      heading: 'What personal data we handle',
      items: [
        'Account data: name, email address, password (stored only as a one-way hash), two-step verification settings, the organisations you belong to and your role.',
        'Records your organisation keeps: people who hold devices (name, email, employee or student number, department, job title, phone, notes), and who had which device, when and where.',
        'Photos and files your organisation uploads (photos taken at check-out or check-in, attachments). The phone app removes location data from photos before upload.',
        'Usage and security data: sign-in times, IP addresses, device and browser type, the audit log of changes, and error reports.',
        'Billing data: the billing contact, invoices and the payment status. Card and UPI details are handled by our payment provider [Razorpay] and never stored by us.',
        'Support conversations and the support access you grant.',
        'This website sets no advertising or analytics cookies. [Update if analytics are added.]',
      ],
    },
    {
      id: 'why',
      heading: 'Why we use it',
      items: [
        `To provide ${product}: sign-in, the records, labels, notifications and emails you ask for.`,
        'To keep the service secure: detecting abuse, throttling repeated wrong passwords, investigating incidents.',
        'To bill paid plans and meet tax and accounting obligations.',
        'To answer support requests, only with the access you grant.',
        'To tell you about changes to the service and to these terms. [Marketing emails only with consent: lawyer to confirm.]',
        '[Lawyer: the consent notice and the legitimate uses under section 7 of the DPDP Act for each purpose.]',
      ],
    },
    {
      id: 'children',
      heading: "Children's data",
      paragraphs: [
        `Schools may record students as the people who borrow devices. The school is the Data Fiduciary for that data and is responsible for any verifiable consent of a parent or guardian that the DPDP Act requires. ${product} is not directed at children, and children do not sign in. [Lawyer: confirm the obligations for children's data and any exemption for educational institutions.]`,
      ],
    },
    {
      id: 'sharing',
      heading: 'Who we share it with',
      paragraphs: [
        'We do not sell personal data. We use these service providers (sub-processors), each bound by a contract to protect the data:',
      ],
      items: [
        '[Cloud hosting provider and region]',
        '[Email delivery provider]',
        '[Razorpay]: payments',
        '[Error tracking and monitoring provider]',
        'Authorities, when the law requires it.',
      ],
    },
    {
      id: 'where',
      heading: 'Where the data is stored',
      paragraphs: [
        `The service is hosted in ${siteConfig.hostingRegion}. [Lawyer: any transfer outside India and the countries it may go to.]`,
      ],
    },
    {
      id: 'retention',
      heading: 'How long we keep it',
      items: [
        'Records stay while your organisation uses the service; the organisation can delete or export them at any time.',
        'The audit log is kept for the period your organisation chooses, up to its plan (1 to 36 months).',
        'When you delete your account, it is switched off at once and your personal data is erased after 7 days; the organisation’s records stay with "Erased person" instead of your name.',
        'When an organisation leaves, all of its data is deleted [within N days]. Backups are overwritten on their normal schedule [N days].',
        'Billing records are kept as long as tax law requires [N years].',
      ],
    },
    {
      id: 'security',
      heading: 'How we protect it',
      paragraphs: [
        "Each organisation's data is separated in the database itself, secrets are encrypted, passwords are hashed with Argon2id, two-step verification is available to everyone, and our support team sees an organisation's data only with an Administrator's time-limited consent. See the Security page for details. If a personal data breach happens, we inform the affected organisations and the Data Protection Board of India as the law requires.",
      ],
    },
    {
      id: 'rights',
      heading: 'Your rights',
      items: [
        'Access: ask what personal data we hold about you and how it is used.',
        'Correction and erasure: correct, complete, update or erase your data. You can delete your own account at any time (see "Delete your account").',
        'Withdraw consent where processing is based on consent.',
        'Grievance redressal: complain to our Grievance Officer, and then to the Data Protection Board of India.',
        'Nominate a person to exercise your rights in the event of death or incapacity.',
        `If your organisation keeps your record (for example as a student or employee), ask the organisation first; we help it answer. Otherwise write to ${email}.`,
      ],
    },
    {
      id: 'grievance',
      heading: 'Grievance Officer',
      paragraphs: [
        `[Name], Grievance Officer, ${company}, ${address}. Email: [grievance email, or ${email}]. We answer within [N days].`,
      ],
    },
    {
      id: 'changes',
      heading: 'Changes to this policy',
      paragraphs: [
        'We will announce material changes by email to Administrators and in the app [N days] before they take effect.',
      ],
    },
  ];
}

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      lead={`How ${siteConfig.companyName} handles personal data in ${siteConfig.productName}.`}
      updated="[Date]"
      sections={sections()}
    />
  );
}
