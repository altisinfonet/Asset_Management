import Link from 'next/link';
import { siteConfig } from '@site/config';
import { Check, Container, PageHeader } from '@/components/ui';
import { pageMetadata } from '@/lib/seo';

export const metadata = pageMetadata({
  path: '/security/',
  title: 'Security and privacy',
  description: `How ${siteConfig.productName} keeps each organisation's data apart and safe: tenant isolation in the database, encrypted secrets, two-step verification, an audit log and your data export.`,
});

interface Topic {
  id: string;
  title: string;
  points: readonly string[];
  /** Not built yet: said so on the page. */
  planned?: boolean;
}

function topics(): Topic[] {
  return [
    {
      id: 'isolation',
      title: 'Each organisation is kept apart',
      points: [
        "Every organisation's data is separated in the database itself (row-level security), not only in the application code.",
        'Automated tests prove the separation on every change, both directly and through the connection pooler.',
        'Passwords, sessions and two-step verification secrets live behind their own database role: the role that serves your data cannot read them.',
      ],
    },
    {
      id: 'signin',
      title: 'Sign-in',
      points: [
        'Passwords are stored with Argon2id; known breached passwords and simple patterns are refused.',
        'Repeated wrong passwords are slowed down and lock the account for a while.',
        'Two-step verification with an authenticator app and one-time recovery codes; an organisation can require it for administrators or everyone.',
        'Sessions end after 30 minutes without use and after 12 hours at most; you can end your other sessions at any time.',
      ],
    },
    {
      id: 'encryption',
      title: 'Encryption',
      points: [
        'Secrets such as two-step verification seeds, software licence keys and import connection tokens are encrypted with envelope encryption before they are stored.',
        'Licence keys are shown only to Administrators and Asset managers, and every view is recorded.',
        'Every connection to the service uses HTTPS.',
      ],
    },
    {
      id: 'files',
      title: 'Files and photos',
      points: [
        'Every upload is scanned for viruses before anyone can download it; an infected file is blocked.',
        'Location data (EXIF) can be stripped from photos, and the phone app removes it before upload.',
      ],
    },
    {
      id: 'audit',
      title: 'Audit log',
      points: [
        'Every change is recorded with who made it, when, and the before and after.',
        'Administrators can search and export the log and choose how long it is kept, up to their plan.',
      ],
    },
    {
      id: 'support',
      title: 'Support access only with your consent',
      points: [
        'Our support team cannot see your data unless an Administrator grants access, for 1 hour, 24 hours or 7 days.',
        'Access is read-only unless you allow changes; you are emailed when a session starts, can see what was done, and can revoke it at once.',
      ],
    },
    {
      id: 'your-data',
      title: 'Your data stays yours',
      points: [
        "An Administrator can download all of the organisation's data as one zip file at any time.",
        'Each person can delete their own account; their personal data is erased after 7 days, and the records stay without their name.',
        'A personal-data request under the India DPDP Act can be answered with the export and the erasure of one person.',
        'An organisation that leaves can have all of its data deleted.',
      ],
    },
    {
      id: 'hosting',
      title: 'Hosting and backups',
      planned: true,
      points: [
        `The cloud service will run in ${siteConfig.hostingRegion}.`,
        'Continuous encrypted database backups kept in a separate storage service, with a tested restore, plus monitoring and alerting, are being set up for the launch.',
        'An independent penetration test is planned before the public launch.',
      ],
    },
  ];
}

export default function SecurityPage() {
  return (
    <>
      <PageHeader
        eyebrow="Security and privacy"
        title="Your devices list is safe with us"
        lead={`What ${siteConfig.productName} does today to keep each organisation's data apart and safe, and what is still being prepared for the launch.`}
      />
      <Container className="py-12 sm:py-16">
        <div className="grid gap-6 md:grid-cols-2">
          {topics().map((topic) => (
            <section
              key={topic.id}
              id={topic.id}
              aria-labelledby={`${topic.id}-title`}
              className="rounded-xl border border-border bg-surface p-6"
            >
              <h2
                id={`${topic.id}-title`}
                className="flex flex-wrap items-center gap-2 text-xl font-semibold"
              >
                {topic.title}
                {topic.planned ? (
                  <span className="rounded-full bg-info-subtle px-2.5 py-0.5 text-xs font-medium text-info-text">
                    Being prepared
                  </span>
                ) : null}
              </h2>
              <ul className="mt-4 flex flex-col gap-2.5 text-base">
                {topic.points.map((point) => (
                  <li key={point} className="flex gap-2">
                    <Check />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="mt-10 max-w-3xl rounded-xl border border-border bg-sunken p-6 text-base">
          <h2 className="font-semibold">Certifications</h2>
          <p className="mt-2 text-muted">
            We do not hold security certifications such as ISO 27001 or SOC 2 yet. If your
            organisation needs a security questionnaire answered,{' '}
            <Link href="/contact/" className="text-primary-text underline underline-offset-2">
              contact us
            </Link>
            . Found a security problem? Email {siteConfig.supportEmail}.
          </p>
        </div>
      </Container>
    </>
  );
}
