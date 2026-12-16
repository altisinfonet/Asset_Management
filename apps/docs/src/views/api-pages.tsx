import Link from 'next/link';
import { docsConfig } from '@docs/config';
import { ApiReference } from '@/components/api-reference';
import { getTranslator, type DocsLanguage } from '@/i18n';
import { OPENAPI_FILE, PATHS } from '@/lib/routes';
import { pageMetadata } from '@/lib/seo';
import { operationsByTag, publicSpec } from '../../scripts/lib/openapi-public.mjs';

type Groups = ReturnType<typeof operationsByTag>;
let cached: Groups | null = null;

/** The public operations by tag (the contract is parsed once per build). */
export function publicOperations(): Groups {
  cached ??= operationsByTag(publicSpec(OPENAPI_FILE, { productName: docsConfig.productName }));
  return cached;
}

/** Redoc's anchor of an operation: `#tag/<tag, spaces as ->/operation/<operationId>`. */
export function redocAnchor(tag: string, operationId: string): string {
  return `#tag/${tag.trim().replace(/\s+/g, '-')}/operation/${operationId}`;
}

const METHOD_CLASS: Record<string, string> = {
  GET: 'bg-info-subtle text-info-text',
  POST: 'bg-success-subtle text-success-text',
  PUT: 'bg-warning-subtle text-warning-text',
  PATCH: 'bg-warning-subtle text-warning-text',
  DELETE: 'bg-danger-subtle text-danger-text',
};

function ApiLinks({ lang, operations }: { lang: DocsLanguage; operations: boolean }) {
  const { t, path } = getTranslator(lang);
  const link = 'text-primary-text underline underline-offset-2';
  return (
    <p className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-base">
      {operations ? (
        <Link href={path(PATHS.operations)} className={link}>
          {t('api.operations')}
        </Link>
      ) : (
        <Link href={path(PATHS.api)} className={link}>
          {t('api.title')}
        </Link>
      )}
      <a href={PATHS.openapi} download className={link}>
        {t('api.downloadSpec')}
      </a>
      <a href={PATHS.postman} download className={link}>
        {t('developers.postman')}
      </a>
    </p>
  );
}

// ------------------------------------------------------------------------------------------------ reference

export function apiMetadata(lang: DocsLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: PATHS.api,
    title: t('api.title'),
    description: t('api.lead'),
    translated: false,
  });
}

/** The API reference: a short header, then Redoc over the whole width (it has its own menu). */
export function ApiView({ lang }: { lang: DocsLanguage }) {
  const { t } = getTranslator(lang);
  return (
    <>
      <div className="border-b border-border bg-surface">
        <div className="mx-auto max-w-[90rem] px-4 py-8 sm:px-6">
          <h1 className="text-3xl font-semibold tracking-tight">{t('api.title')}</h1>
          <p className="mt-3 max-w-3xl text-lg text-muted">{t('api.lead')}</p>
          <p className="mt-3 max-w-3xl text-sm text-muted" data-testid="try-it-note">
            {t('api.tryIt')}
          </p>
          <ApiLinks lang={lang} operations />
          <noscript>
            <p className="mt-3 text-base">{t('api.noScript')}</p>
          </noscript>
        </div>
      </div>
      <ApiReference loadingText={t('api.loading')} failedText={t('api.failed')} />
    </>
  );
}

// ------------------------------------------------------------------------------------------------ operations

export function operationsMetadata(lang: DocsLanguage) {
  const { t } = getTranslator(lang);
  return pageMetadata({
    lang,
    path: PATHS.operations,
    title: t('api.operations'),
    description: t('api.operationsLead'),
    translated: false,
  });
}

/**
 * Every public operation on one static page, by tag: works without script, is found by the site search, and
 * links each operation to its place in the reference.
 */
export function OperationsView({ lang }: { lang: DocsLanguage }) {
  const { t, path, number } = getTranslator(lang);
  const groups = publicOperations();
  const total = groups.reduce((n, g) => n + g.operations.length, 0);
  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <article data-pagefind-body>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{t('api.operations')}</h1>
        <p className="mt-4 max-w-2xl text-lg text-muted">{t('api.operationsLead')}</p>
        <p className="mt-2 text-base text-muted" data-testid="operation-count" data-pagefind-ignore>
          {t('api.count')}: {number(total)}
        </p>
        <div data-pagefind-ignore>
          <ApiLinks lang={lang} operations={false} />
        </div>
        <div className="mt-8 flex flex-col gap-10" lang="en">
          {groups.map((group) => (
            <section key={group.tag} aria-labelledby={`tag-${group.tag.replace(/\s+/g, '-')}`}>
              <h2 id={`tag-${group.tag.replace(/\s+/g, '-')}`} className="text-xl font-semibold">
                {group.tag}
              </h2>
              <ul className="mt-3 flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
                {group.operations.map((op) => (
                  <li key={op.id}>
                    <a
                      href={`${path(PATHS.api)}${redocAnchor(op.tag, op.id)}`}
                      className="flex flex-col gap-1 px-4 py-3 hover:bg-sunken sm:flex-row sm:items-baseline sm:gap-3"
                    >
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span
                          className={`inline-block w-16 shrink-0 rounded px-1.5 py-0.5 text-center font-mono text-xs font-semibold ${METHOD_CLASS[op.method] ?? 'bg-sunken text-text'}`}
                        >
                          {op.method}
                        </span>{' '}
                        <code className="min-w-0 break-all font-mono text-sm">{op.path}</code>
                      </span>{' '}
                      {/* the spaces and the full stop keep the search excerpts readable */}
                      <span
                        className={`text-base text-muted ${op.deprecated ? 'line-through' : ''}`}
                      >
                        {op.summary}
                        <span className="sr-only">.</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </article>
    </div>
  );
}
