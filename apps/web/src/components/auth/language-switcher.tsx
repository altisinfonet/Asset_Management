'use client';

import { Languages } from 'lucide-react';
import { LanguageSelect } from '@/components/language-select';
import { useT } from '@/i18n';
import { useAuth } from '@/lib/auth/auth-context';
import { useAnonymousRegional, useLanguages } from '@/lib/languages';

/**
 * ED-87: the language of the pages before sign-in (sign-in, sign-up, password reset...): the browser's by default; a
 * choice here is remembered in this browser. Once signed in, the person's own language (Account) or the
 * organisation's applies instead, so the switcher is not shown then.
 */
export function LanguageSwitcher() {
  const t = useT();
  const { me } = useAuth();
  const languages = useLanguages(!me);
  const { language, choose } = useAnonymousRegional(!me);
  if (me) return null;
  return (
    <div className="flex items-center gap-1.5" data-testid="auth-language">
      <Languages aria-hidden className="size-4 text-muted" />
      <LanguageSelect
        aria-label={t('language.signIn.label')}
        size="sm"
        languages={languages}
        value={language}
        onChange={choose}
      />
    </div>
  );
}
