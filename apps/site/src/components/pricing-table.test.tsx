// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { appLinks } from '@site/config';
import { getTranslator } from '@/i18n';
import { pricingTableProps } from '@/lib/plans';
import { PricingTable } from './pricing-table';

describe('PricingTable', () => {
  it('switches between monthly and yearly prices, before GST', async () => {
    render(<PricingTable {...pricingTableProps(getTranslator('en'))} />);
    expect(screen.getByRole('button', { name: 'Monthly' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('price-starter')).toHaveTextContent('₹3,499 a month + GST');
    expect(screen.getByTestId('price-pro')).toHaveTextContent('₹10,999 a month + GST');
    await userEvent.click(screen.getByRole('button', { name: 'Yearly' }));
    expect(screen.getByTestId('price-starter')).toHaveTextContent('₹34,990 a year + GST');
    expect(screen.getByTestId('price-pro')).toHaveTextContent('₹1,09,990 a year + GST');
    expect(screen.getByTestId('price-enterprise')).toHaveTextContent('Contact us');
    expect(screen.getByRole('link', { name: 'Start free' })).toHaveAttribute(
      'href',
      appLinks.signup,
    );
    expect(screen.getByRole('link', { name: 'Contact us' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/contact\/?$/),
    );
  });
});

describe('PricingTable in another language', () => {
  it('shows the German labels, prices in rupees in German number format, the German contact page', async () => {
    render(<PricingTable {...pricingTableProps(getTranslator('de'))} />);
    const de = getTranslator('de');
    expect(screen.getByRole('button', { name: de.t('pricing.table.monthly') })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    // German grouping (3.499 ₹, the space a non-breaking one), still rupees before GST
    expect(screen.getByTestId('price-starter')).toHaveTextContent(/^3\.499\s₹\s/);
    expect(screen.getByTestId('price-starter')).toHaveTextContent(de.t('pricing.table.perMonth'));
    expect(screen.getByRole('link', { name: de.t('common.contactUs') })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/de\/contact\/?$/),
    );
  });
});
