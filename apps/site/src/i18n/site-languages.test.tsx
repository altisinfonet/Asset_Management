import { readdirSync } from 'node:fs';
import path from 'node:path';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { siteConfig, siteUrl } from '@site/config';
import sitemap from '@/app/sitemap';
import { SiteShell } from '@/components/site-shell';
import { pageMetadata, STATIC_PATHS } from '@/lib/seo';
import { ContactView, contactMetadata } from '@/views/contact';
import { DeleteAccountView, deleteAccountMetadata } from '@/views/delete-account';
import { FeaturesView, featuresMetadata } from '@/views/features';
import { HelpView, helpMetadata } from '@/views/help';
import { HomeView, homeMetadata } from '@/views/home';
import { legalMetadata, PrivacyView, TermsView } from '@/views/legal';
import { PricingView, pricingMetadata } from '@/views/pricing';
import { SecurityView, securityMetadata } from '@/views/security';
// the languages of the product (packages/schemas): the site offers each one it has a translation for
import { intlLocale, LANGUAGES } from '../../../../packages/schemas/src/languages';
import {
  BETA_LANGUAGES,
  getTranslator,
  LANGUAGE_NAMES,
  languageDirection,
  NUMBER_LOCALES,
  RTL_LANGUAGES,
  localePath,
  pathInLanguage,
  SITE_LANGUAGES,
  splitLocalePath,
  type SiteLanguage,
} from '.';

type View = (props: { lang: SiteLanguage }) => ReactElement;

/** Every page of the site: its path, view, metadata and the catalogue key of its main heading. */
const PAGES: { path: string; View: View; meta: (lang: SiteLanguage) => unknown; h1: string }[] = [
  { path: '/', View: HomeView, meta: homeMetadata, h1: 'home.title' },
  { path: '/features/', View: FeaturesView, meta: featuresMetadata, h1: 'features.title' },
  { path: '/pricing/', View: PricingView, meta: pricingMetadata, h1: 'pricing.title' },
  { path: '/security/', View: SecurityView, meta: securityMetadata, h1: 'security.title' },
  { path: '/help/', View: HelpView, meta: helpMetadata, h1: 'help.title' },
  { path: '/contact/', View: ContactView, meta: contactMetadata, h1: 'contact.title' },
  {
    path: '/privacy/',
    View: PrivacyView,
    meta: (lang) => legalMetadata(lang, 'privacy'),
    h1: 'privacy.title',
  },
  {
    path: '/terms/',
    View: TermsView,
    meta: (lang) => legalMetadata(lang, 'terms'),
    h1: 'terms.title',
  },
  {
    path: '/delete-account/',
    View: DeleteAccountView,
    meta: deleteAccountMetadata,
    h1: 'deleteAccount.title',
  },
];

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const LOCALES = path.resolve(import.meta.dirname, 'locales');

describe('the website in every language (0.8.1)', () => {
  it('has a translation file for every language but English, and English is the source', () => {
    const files = readdirSync(LOCALES)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace('.json', ''))
      .sort();
    expect(files).toEqual(SITE_LANGUAGES.filter((l) => l !== 'en').sort());
    for (const lang of SITE_LANGUAGES) {
      // the same name the product's language lists show
      const known = LANGUAGES.find((l) => l.code === lang);
      expect(known?.name).toBe(LANGUAGE_NAMES[lang]);
    }
  });

  it('covers every page of the sitemap', () => {
    expect(PAGES.map((p) => p.path)).toEqual([...STATIC_PATHS]);
  });

  describe.each(SITE_LANGUAGES.map((lang) => [lang]))('%s', (lang) => {
    const { t } = getTranslator(lang);

    it.each(PAGES.map((p) => [p.path, p] as const))('%s renders in the language', (_p, page) => {
      const html = renderToStaticMarkup(<page.View lang={lang} />);
      expect(html).toContain(escape(t(page.h1)));
      // no placeholder left over, no catalogue key shown instead of a text
      expect(html).not.toMatch(/\{[a-zA-Z]+\}/);
      expect(html).not.toMatch(/>(common|home|features|pricing|plans|legal|faq)\.[a-zA-Z.]+</);
      if (lang !== 'en') {
        // the page's own words differ from English (it did not silently fall back to English)
        expect(t(page.h1) + t(`${page.h1.split('.')[0]}.lead`)).not.toBe(
          getTranslator('en').t(page.h1) + getTranslator('en').t(`${page.h1.split('.')[0]}.lead`),
        );
      }
    });

    it.each(PAGES.map((p) => [p.path, p] as const))(
      '%s: canonical URL in the language and hreflang alternates for every language',
      (_p, page) => {
        const meta = page.meta(lang) as {
          alternates: { canonical: string; languages: Record<string, string> };
          openGraph: { locale: string; url: string };
        };
        expect(meta.alternates.canonical).toBe(`${siteUrl}${localePath(lang, page.path)}`);
        expect(meta.openGraph.url).toBe(meta.alternates.canonical);
        expect(meta.openGraph.locale.startsWith(lang)).toBe(true);
        expect(meta.alternates.languages).toEqual({
          en: `${siteUrl}${page.path}`,
          hi: `${siteUrl}/hi${page.path}`,
          es: `${siteUrl}/es${page.path}`,
          fr: `${siteUrl}/fr${page.path}`,
          de: `${siteUrl}/de${page.path}`,
          ar: `${siteUrl}/ar${page.path}`,
          bn: `${siteUrl}/bn${page.path}`,
          'x-default': `${siteUrl}${page.path}`,
        });
      },
    );

    it('the document: <html lang>, the language menu, the review notice of a machine translation', () => {
      const html = renderToStaticMarkup(
        <SiteShell lang={lang}>
          <p>page</p>
        </SiteShell>,
      );
      expect(html).toContain(`<html lang="${lang}" dir="${languageDirection(lang)}"`);
      expect(html).toContain('data-testid="language-menu"');
      for (const other of SITE_LANGUAGES) {
        expect(html).toContain(`hrefLang="${other}"`);
      }
      expect(html.includes('data-testid="beta-notice"')).toBe(lang !== 'en');
      expect(html).toContain(escape(t('footer.privacy')));
    });

    it('the legal pages are published: no draft banner; the date; the binding note only outside English', () => {
      for (const View of [PrivacyView, TermsView, DeleteAccountView]) {
        const html = renderToStaticMarkup(<View lang={lang} />);
        expect(html).not.toContain('data-testid="draft-banner"');
        expect(html).not.toContain('DRAFT FOR THE LAWYER');
      }
      for (const View of [PrivacyView, TermsView]) {
        const html = renderToStaticMarkup(<View lang={lang} />);
        expect(html).toContain('data-testid="legal-updated"');
        const date = View === PrivacyView ? 'legal.privacyUpdatedDate' : 'legal.updatedDate';
        expect(html).toContain(escape(t('legal.lastUpdated', { date: t(date) })));
        expect(html.includes('data-testid="legal-binding-note"')).toBe(lang !== 'en');
        if (lang !== 'en') expect(html).toContain(escape(t('legal.bindingNote')));
        // every placeholder is filled, the CIN included
        expect(html).not.toMatch(/\{[a-zA-Z]+\}/);
      }
      expect(renderToStaticMarkup(<PrivacyView lang={lang} />)).toContain(siteConfig.companyCin);
    });

    it('the Security page says where to report a weakness (AUDIT B.166)', () => {
      const html = renderToStaticMarkup(<SecurityView lang={lang} />);
      expect(html).toContain(escape(t('security.report.title')));
      expect(html).toContain(`href="mailto:${siteConfig.securityEmail}"`);
      expect(html).not.toContain(siteConfig.supportEmail);
      expect(html).not.toMatch(/\{[a-zA-Z]+\}/);
    });

    it('the Privacy policy names Cloudflare for storage and DNS only, not as a network in front (AUDIT B.166)', () => {
      const text = t('privacy.sections.sharing.items.i2');
      expect(text).toContain('Cloudflare R2');
      expect(text).toContain('DNS');
    });

    it('Delete your account: linked from the Privacy policy, not from the footer (2026-12-29)', () => {
      const target = lang === 'en' ? '/delete-account' : `/${lang}/delete-account`;
      const privacy = renderToStaticMarkup(<PrivacyView lang={lang} />);
      expect(privacy).toContain(`href="${target}"`);
      expect(privacy).toContain(escape(t('footer.deleteAccount')));
      const shell = renderToStaticMarkup(
        <SiteShell lang={lang}>
          <p>page</p>
        </SiteShell>,
      );
      expect(shell).not.toContain('delete-account');
    });
  });

  it('Hindi pages are in Devanagari and keep the product name as it is', () => {
    const html = renderToStaticMarkup(<HomeView lang="hi" />);
    expect(html).toMatch(/[ऀ-ॿ]{3,}/);
    expect(getTranslator('hi').t('home.lead')).toContain(siteConfig.productName);
  });

  it('Bengali pages are in Bengali script, keep the product name and are marked beta (0.8.12)', () => {
    expect(SITE_LANGUAGES).toContain('bn');
    expect(BETA_LANGUAGES).toContain('bn');
    const html = renderToStaticMarkup(<HomeView lang="bn" />);
    expect(html).toMatch(/[\u0980-\u09FF]{3,}/);
    expect(getTranslator('bn').t('home.lead')).toContain(siteConfig.productName);
    expect(getTranslator('bn').t('footer.copyright', { year: 2026 })).toContain(
      siteConfig.companyName,
    );
    // plan names stay in Latin letters
    expect(getTranslator('bn').t('plans.pro.name')).toBe('Pro');
    expect(languageDirection('bn')).toBe('ltr');
    const shell = renderToStaticMarkup(
      <SiteShell lang="bn">
        <p>page</p>
      </SiteShell>,
    );
    expect(shell).toContain('<html lang="bn" dir="ltr"');
    expect(shell).toContain('data-testid="beta-notice"');
    expect(shell).toContain('বাংলা');
  });

  it('Bengali pages show no Bengali digits: numbers and the fallback prices are Latin', () => {
    // the locale is the one of the product (packages/schemas)
    expect(NUMBER_LOCALES.bn).toBe(intlLocale('bn-IN'));
    expect(getTranslator('bn').number(1234567)).toBe('12,34,567');
    expect(getTranslator('bn').inr(109990)).toMatch(/1,09,990/);
    for (const View of [HomeView, PricingView, SecurityView, FeaturesView]) {
      const html = renderToStaticMarkup(<View lang="bn" />);
      expect(html).not.toMatch(/[\u09E6-\u09EF]/);
    }
    // the pricing fallback price (the build-time rupee price) has Latin digits
    expect(renderToStaticMarkup(<PricingView lang="bn" />)).toMatch(/[₹][\s\u00a0]?\d/);
  });

  it('the help guides stay English only: their metadata has no other language', () => {
    const meta = pageMetadata({
      path: '/help/03-print-and-apply-labels/',
      title: 'x',
      description: 'y',
      languages: ['en'],
    });
    expect(Object.keys(meta.alternates?.languages ?? {})).toEqual(['en', 'x-default']);
  });

  it('the sitemap lists every page in every language with its alternates', () => {
    const entries = sitemap();
    for (const p of STATIC_PATHS) {
      for (const lang of SITE_LANGUAGES) {
        const entry = entries.find((e) => e.url === `${siteUrl}${localePath(lang, p)}`);
        expect(entry?.alternates?.languages).toMatchObject({ de: `${siteUrl}/de${p}` });
      }
    }
    expect(entries.some((e) => e.url.endsWith('/help/03-print-and-apply-labels/'))).toBe(true);
    expect(entries.some((e) => e.url.includes('/de/help/03-'))).toBe(false);
  });
});

describe('language paths', () => {
  it('prefixes every language but English', () => {
    expect(localePath('en', '/pricing/')).toBe('/pricing/');
    expect(localePath('fr', '/pricing/')).toBe('/fr/pricing/');
    expect(splitLocalePath('/de/pricing/')).toEqual(['de', '/pricing/']);
    expect(splitLocalePath('/de')).toEqual(['de', '/']);
    expect(splitLocalePath('/help/')).toEqual(['en', '/help/']);
  });

  it('switches a page to its other language; a guide goes to the guide list', () => {
    expect(pathInLanguage('/de/pricing/', 'hi')).toBe('/hi/pricing/');
    expect(pathInLanguage('/es', 'en')).toBe('/');
    expect(pathInLanguage('/help/03-print-and-apply-labels/', 'fr')).toBe('/fr/help/');
    expect(pathInLanguage('/help/03-print-and-apply-labels/', 'en')).toBe(
      '/help/03-print-and-apply-labels/',
    );
  });
});

describe('the translator', () => {
  it('fills the site placeholders and falls back to English key by key', () => {
    const de = getTranslator('de');
    expect(de.t('features.title')).not.toContain('{product}');
    expect(de.t('no.such.key')).toBe('no.such.key');
    // the hosting country in each language's own words
    expect(getTranslator('en').t('security.topics.hosting.points.p1')).toContain('India');
    expect(getTranslator('hi').t('security.topics.hosting.points.p1')).toContain('भारत');
    expect(de.t('security.topics.hosting.points.p1')).toContain('Indien');
  });

  it('picks the plural form of the language', () => {
    expect(getTranslator('en').t('plans.lines.audit', { count: 1 })).toBe(
      'Audit log kept for 1 month',
    );
    expect(getTranslator('en').t('plans.lines.audit', { count: 12 })).toBe(
      'Audit log kept for 12 months',
    );
    const fr = getTranslator('fr');
    expect(fr.t('plans.lines.audit', { count: 1 })).not.toBe(
      fr.t('plans.lines.audit', { count: 12 }),
    );
  });

  it('formats numbers and rupees per language', () => {
    expect(getTranslator('en').inr(109990)).toBe('₹1,09,990');
    expect(getTranslator('de').number(2500)).toBe('2.500');
  });
});

describe('right to left (step 3)', () => {
  it('knows the same right-to-left languages as the product', () => {
    expect([...RTL_LANGUAGES].sort()).toEqual(
      LANGUAGES.filter((l) => l.dir === 'rtl')
        .map((l) => l.code)
        .sort(),
    );
    expect(languageDirection('ar')).toBe('rtl');
    expect(languageDirection('en')).toBe('ltr');
  });

  it('the Arabic pages (0.8.2) say <html dir="rtl"> and are marked beta', () => {
    expect(SITE_LANGUAGES).toContain('ar');
    expect(BETA_LANGUAGES).toContain('ar');
    const html = renderToStaticMarkup(
      <SiteShell lang="ar">
        <p>page</p>
      </SiteShell>,
    );
    expect(html).toContain('<html lang="ar" dir="rtl"');
  });
});
