'use client';

import type { ReactNode } from 'react';
import { authLinkClass } from '@/components/auth/auth-layout';
import { Checkbox } from '@/components/ui/checkbox';
import { useI18n } from '@/i18n';
import { legalUrl } from '@/lib/legal';

/**
 * The required "I agree to the Terms of Service and the Privacy policy" checkbox (lawyer brief F-6): on the sign-up
 * (0.8.5) and on accepting an invitation (0.8.6). The two documents are linked on the website, in the reader's
 * language, in a new tab. The API refuses the form without it (`422`, `/accept_terms`) and keeps the time and the
 * version of the documents on the login. Never ticked for the person.
 */
export function AcceptTerms({
  id,
  checked,
  onChange,
  error,
}: {
  /** The checkbox's id (its label and error derive from it); the first wrong field is focused by it. */
  id: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string;
}) {
  const { t, language } = useI18n();
  const link = (href: string, text: string) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={authLinkClass}
      onClick={(e) => e.stopPropagation()}
    >
      {text}
      <span className="sr-only"> {t('legal.newTab')}</span>
    </a>
  );
  const terms = link(legalUrl('terms', language), t('legal.terms'));
  const privacy = link(legalUrl('privacy', language), t('legal.privacy'));
  // the two links go where the language puts {terms} and {privacy} (private-use markers)
  const label: ReactNode[] = t('signup.acceptTerms', { terms: '', privacy: '' })
    .split(/(|)/u)
    .map((part, i) =>
      part === '' ? (
        <span key={i}>{terms}</span>
      ) : part === '' ? (
        <span key={i}>{privacy}</span>
      ) : (
        part
      ),
    );
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-start gap-2">
        <Checkbox
          id={id}
          name="accept_terms"
          checked={checked}
          onCheckedChange={(v) => onChange(v === true)}
          aria-required
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          aria-labelledby={`${id}-label`}
          className="mt-1"
        />
        <label id={`${id}-label`} htmlFor={id} className="cursor-pointer text-base text-text">
          {label}
        </label>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-danger-text">
          {error}
        </p>
      ) : null}
    </div>
  );
}
