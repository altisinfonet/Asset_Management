'use client';

import {
  GUIDES,
  SUPPORT_CATEGORIES,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_MESSAGE_MIN,
  helpGuideUrl,
  helpGuidesIndexUrl,
} from '@assettracker/schemas';
import {
  BookOpen,
  CircleCheck,
  ExternalLink,
  LifeBuoy,
  Mail,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import Link from 'next/link';
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { FormError } from '@/components/auth/form-error';
import { LegalLinks } from '@/components/legal-links';
import { PageHeader } from '@/components/page-header';
import { PageTitle } from '@/components/page-title';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input, Textarea } from '@/components/ui/input';
import { useToast } from '@/components/ui/toast';
import { useI18n } from '@/i18n';
import { getApi, type UiError } from '@/lib/api';
import { useAuth } from '@/lib/auth/auth-context';
import { uiErrorText } from '@/lib/error-text';
import { useSupportEmail } from '@/lib/public-settings';
import { routes } from '@/lib/routes';
import { HELP_SITES } from '@/lib/site-url';
import {
  SUPPORT_ACCESS_PERMISSION,
  WEB_APP_VERSION,
  supportRequestsApi,
  useSupportSession,
  type SupportCategory,
  type SupportRequest,
} from '@/lib/support/api';

const linkClass = 'text-primary-text underline underline-offset-2';

/**
 * Help and support (M6-TOPS-06, ED-83), opened from the user menu: the guides (links to the documentation site,
 * `${NEXT_PUBLIC_DOCS_URL}/guides/<slug>/`, or while it is not set to the public website,
 * `${NEXT_PUBLIC_SITE_URL}/help/<slug>/`, opening in a new tab; the list is `GUIDES` of @assettracker/schemas), the
 * support address, the Contact support form (`POST /v1/support/requests`: a subject, a message of 10 to 5000 characters; the reference
 * and "We reply by email" on success) and what happens when support needs to look into the organisation's data
 * (an Administrator grants support access in Settings, ED-82; anybody else is told to ask their Administrator).
 */
export function HelpScreen() {
  const { t } = useI18n();
  const supportEmail = useSupportEmail();
  const { can } = useAuth();
  const support = useSupportSession();
  const admin = can(SUPPORT_ACCESS_PERMISSION);
  const mail = (
    <a href={`mailto:${supportEmail}`} className={linkClass}>
      {supportEmail}
    </a>
  );
  const [emailBefore, emailAfter] = t('help.email.text', { email: '\u0000' }).split('\u0000');

  return (
    <>
      <PageTitle title={t('help.title')} />
      <PageHeader title={t('help.title')} description={t('help.intro')} />
      <div className="flex max-w-3xl flex-col gap-4">
        <Section id="help-contact" icon={LifeBuoy} title={t('help.contact.title')}>
          {support ? (
            <p className="text-base text-muted">{t('help.contact.notForSupport')}</p>
          ) : (
            <ContactForm />
          )}
        </Section>

        <Section id="help-email" icon={Mail} title={t('help.email.title')}>
          <p className="text-base text-text">
            {emailBefore}
            {mail}
            {emailAfter}
          </p>
        </Section>

        <Section id="help-data" icon={ShieldCheck} title={t('help.data.title')}>
          <p className="text-base text-text">{t('help.data.text')}</p>
          {admin ? (
            <p className="text-base text-text">
              {t('help.data.admin')}{' '}
              <Link href={routes.settings('support-access')} className={linkClass}>
                {t('help.data.openSettings')}
              </Link>
            </p>
          ) : (
            <p className="text-base text-text">{t('help.data.notAdmin')}</p>
          )}
        </Section>

        <Section id="help-guides" icon={BookOpen} title={t('help.guides.title')}>
          <p className="text-base text-muted">{t('help.guides.intro')}</p>
          <ul
            className="list-disc space-y-1 ps-5 text-base text-text"
            data-testid="help-guide-list"
          >
            {GUIDES.map((guide) => (
              <li key={guide.slug}>
                <ExternalAnchor href={helpGuideUrl(HELP_SITES, guide.slug)}>
                  {guide.title}
                </ExternalAnchor>
              </li>
            ))}
          </ul>
          <p className="text-base text-text">
            <ExternalAnchor href={helpGuidesIndexUrl(HELP_SITES)}>
              {t('help.guides.all')}
            </ExternalAnchor>
          </p>
        </Section>

        <Section id="help-legal" icon={Scale} title={t('help.legal.title')}>
          <p className="text-base text-muted">{t('help.legal.text')}</p>
          <LegalLinks className="text-base" linkClassName={linkClass} />
        </Section>
      </div>
    </>
  );
}

/** A link to the public website, opening in a new tab; the hint "(opens in a new tab)" is read by screen readers. */
function ExternalAnchor({ href, children }: { href: string; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`${linkClass} inline-flex min-h-6 items-center gap-1`}
    >
      {children} <span className="sr-only">{t('help.guides.newTab')}</span>
      <ExternalLink aria-hidden className="size-4 shrink-0" />
    </a>
  );
}

function Section({
  id,
  icon: Icon,
  title,
  children,
}: {
  id: string;
  icon: typeof Mail;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id={id} className="flex items-center gap-2 text-lg font-semibold text-text">
        <Icon aria-hidden className="size-5 shrink-0 text-muted" />
        {title}
      </h2>
      {children}
    </section>
  );
}

function ContactForm() {
  const { t } = useI18n();
  const supportEmail = useSupportEmail();
  const { toast } = useToast();
  const { me } = useAuth();
  const email = me?.user.email ?? '';
  const [category, setCategory] = useState<SupportCategory>('question');
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState<string | null>(null);
  const [error, setError] = useState<UiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<SupportRequest | null>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const sentRef = useRef<HTMLDivElement>(null);
  const length = message.trim().length;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    const text = message.trim();
    const problem =
      text.length < SUPPORT_MESSAGE_MIN
        ? t('help.contact.messageTooShort', { min: SUPPORT_MESSAGE_MIN })
        : text.length > SUPPORT_MESSAGE_MAX
          ? t('help.contact.messageTooLong', { max: SUPPORT_MESSAGE_MAX })
          : null;
    setMessageError(problem);
    if (problem) {
      messageRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const created = await supportRequestsApi.create({
        category,
        message: text,
        app_version: WEB_APP_VERSION,
      });
      setSent(created);
      setMessage('');
      setCategory('question');
      toast({
        variant: 'success',
        title: t('help.contact.sent', { reference: created.reference }),
      });
      requestAnimationFrame(() => sentRef.current?.focus());
    } catch (err) {
      const ui = getApi().toUiError(err);
      const field = ui.fieldErrors.find((f) => f.pointer === '/message');
      if (field) setMessageError(field.message);
      setError(ui);
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div
        ref={sentRef}
        tabIndex={-1}
        role="status"
        data-testid="help-sent"
        className="flex flex-col gap-2 rounded-md border border-success bg-success-subtle p-4 text-success-text outline-none"
      >
        <p className="flex items-center gap-2 text-base font-semibold">
          <CircleCheck aria-hidden className="size-5 shrink-0" />
          {t('help.contact.sentTitle', { reference: sent.reference })}
        </p>
        <p className="text-base">{t('help.contact.sentText', { email: sent.reply_to })}</p>
        <div>
          <Button onClick={() => setSent(null)}>{t('help.contact.another')}</Button>
        </div>
      </div>
    );
  }

  const failure = error
    ? error.status === 429 || error.code === 'too-many-requests'
      ? t('help.contact.tooMany', { email: supportEmail })
      : `${t('help.contact.failed')} ${uiErrorText(t, error)}`
    : null;

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-label={t('help.contact.title')}
      className="flex flex-col gap-4"
    >
      <p className="text-base text-muted">{t('help.contact.intro')}</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-base font-medium text-text">
          {t('help.contact.category')}
        </legend>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {SUPPORT_CATEGORIES.map((value) => (
            <label
              key={value}
              className="inline-flex min-h-6 cursor-pointer items-center gap-2 text-base"
            >
              <input
                type="radio"
                name="support-category"
                value={value}
                checked={category === value}
                onChange={() => setCategory(value)}
                className="size-4 accent-primary"
              />
              {t(`help.contact.categories.${value}`)}
            </label>
          ))}
        </div>
      </fieldset>
      <Field
        label={t('help.contact.message')}
        required
        hint={t('help.contact.messageHint', { min: SUPPORT_MESSAGE_MIN, max: SUPPORT_MESSAGE_MAX })}
        error={messageError}
      >
        {(control) => (
          <Textarea
            ref={messageRef}
            name="message"
            rows={6}
            maxLength={SUPPORT_MESSAGE_MAX}
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              if (messageError) setMessageError(null);
            }}
            {...control}
          />
        )}
      </Field>
      <p className="-mt-2 text-sm text-muted" aria-hidden>
        {t('help.contact.count', { count: length, max: SUPPORT_MESSAGE_MAX })}
      </p>
      <Field label={t('help.contact.replyTo')} hint={t('help.contact.replyToHint')} hideOptional>
        {(control) => <Input name="reply-to" value={email} readOnly {...control} />}
      </Field>
      <FormError message={failure} requestId={error?.requestId} />
      <div>
        <Button type="submit" variant="primary" loading={busy}>
          {t('help.contact.send')}
        </Button>
      </div>
    </form>
  );
}
