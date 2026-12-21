import { SUPPORT_EMAIL } from '@assettracker/schemas';
import { act, render, screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Brand } from '@/components/app-shell/sidebar';
import { AuthLayout } from '@/components/auth/auth-layout';
import { ToastProvider } from '@/components/ui/toast';
import { I18nProvider } from '@/i18n';
import { server } from '@/mocks/server';
import { resetRouter } from '@/test/navigation';
import {
  PUBLIC_SETTINGS_KEY,
  publicSettingsOf,
  PublicSettingsProvider,
  useSupportEmail,
} from './public-settings';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const url = (digit: string) => `/v1/public/images/${digit.repeat(64)}.png`;
const WIDE = { url: url('a'), width: 300, height: 100 };
const SQUARE = { url: url('b'), width: 120, height: 120 };
const ICON = { url: url('c'), width: 96, height: 96 };
const TOUCH = { url: url('d'), width: 180, height: 180 };
const answer = (body: object) =>
  server.use(http.get('/v1/public/settings', () => HttpResponse.json(body)));

function Address() {
  return <p data-testid="address">{useSupportEmail()}</p>;
}
const show = () =>
  render(
    <I18nProvider locale="en">
      <ToastProvider>
        <PublicSettingsProvider>
          <Address />
          <Brand tenantName="Acme" />
          <AuthLayout>{null}</AuthLayout>
        </PublicSettingsProvider>
      </ToastProvider>
    </I18nProvider>,
  );
const address = () => screen.getByTestId('address').textContent;
const icons = () =>
  [...document.head.querySelectorAll('link[rel="icon"]')].map((l) => l.getAttribute('href'));

describe('the public settings (ED-101)', () => {
  beforeEach(() => {
    window.localStorage.removeItem(PUBLIC_SETTINGS_KEY);
    resetRouter();
    document.head.innerHTML = '<link rel="icon" href="/favicon.ico">';
  });

  it("shows the operator's address, logo and tab icon, and keeps them for the next visit offline", async () => {
    answer({ support_email: 'help@acme.example', logo: WIDE, favicon: ICON });
    const first = show();
    await waitFor(() => expect(address()).toBe('help@acme.example'));
    const logos = screen.getAllByTestId('service-logo');
    expect(logos.map((l) => l.getAttribute('src'))).toEqual([WIDE.url, WIDE.url]);
    // the product's name stays next to it, also next to a wide logo (founder 2026-12-21)
    expect(screen.getAllByText('Axemtra')).toHaveLength(2);
    for (const name of screen.getAllByText('Axemtra')) expect(name).not.toHaveClass('sr-only');
    expect(icons()).toEqual([ICON.url]);
    first.unmount();
    expect(icons()).toEqual(['/favicon.ico']);

    server.use(http.get('/v1/public/settings', () => HttpResponse.error()));
    show();
    await waitFor(() => expect(address()).toBe('help@acme.example'));
    expect(screen.getAllByTestId('service-logo')).toHaveLength(2);
  });

  it('adds its tab icon anew after the framework put its own back (the browser takes the last one added)', async () => {
    answer({ support_email: SUPPORT_EMAIL, logo: null, favicon: ICON });
    show();
    await waitFor(() => expect(icons()).toEqual([ICON.url]));
    const before = document.head.querySelector('link[data-service-favicon]');
    const late = document.createElement('link');
    late.rel = 'icon';
    late.href = '/icon.svg';
    document.head.append(late);
    await waitFor(() => expect(icons()).toEqual([ICON.url]));
    const after = document.head.querySelector('link[data-service-favicon]');
    expect(after).not.toBe(before);
    expect(document.head.lastElementChild).toBe(after);
  });

  it("gives an iPhone's home screen the operator's icon, and the product's when there is none", async () => {
    document.head.innerHTML = '<link rel="apple-touch-icon" href="/apple-icon.png">';
    const touch = () =>
      [...document.head.querySelectorAll('link[rel="apple-touch-icon"]')].map((l) =>
        l.getAttribute('href'),
      );
    answer({ support_email: SUPPORT_EMAIL, logo: null, favicon: ICON, touch_icon: TOUCH });
    const first = show();
    await waitFor(() => expect(touch()).toEqual([TOUCH.url]));
    expect(icons()).toEqual([ICON.url]);
    first.unmount();
    expect(touch()).toEqual(['/apple-icon.png']);

    // an icon uploaded before 0.8.9 has no version for the home screen
    window.localStorage.removeItem(PUBLIC_SETTINGS_KEY);
    answer({ support_email: SUPPORT_EMAIL, logo: null, favicon: ICON });
    show();
    await waitFor(() => expect(icons()).toEqual([ICON.url]));
    expect(touch()).toEqual(['/apple-icon.png']);
  });

  it('keeps the product name next to a square logo, and its own mark when the logo cannot be loaded', async () => {
    answer({ support_email: SUPPORT_EMAIL, logo: SQUARE, favicon: null });
    show();
    const [inPanel] = await screen.findAllByTestId('service-logo');
    for (const name of screen.getAllByText('Axemtra')) expect(name).not.toHaveClass('sr-only');
    expect(icons()).toEqual(['/favicon.ico']);
    act(() => void inPanel!.dispatchEvent(new Event('error')));
    expect(screen.getAllByTestId('service-logo')).toHaveLength(1);
  });

  it('the operator console shows the logo and the tab icon the operator set', async () => {
    window.history.pushState({}, '', '/operator/login');
    answer({ support_email: 'help@acme.example', logo: WIDE, favicon: ICON });
    show();
    await waitFor(() => expect(address()).toBe('help@acme.example'));
    expect(screen.getAllByTestId('service-logo')).toHaveLength(2);
    expect(icons()).toEqual([ICON.url]);
  });

  it("without an answer: the product's own address and mark", async () => {
    server.use(http.get('/v1/public/settings', () => new HttpResponse(null, { status: 404 })));
    show();
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(address()).toBe(SUPPORT_EMAIL);
    expect(screen.queryByTestId('service-logo')).toBeNull();
  });

  it('takes nothing but our own images from an answer or a stored copy', () => {
    expect(publicSettingsOf(null)).toBeNull();
    expect(publicSettingsOf({ support_email: 'nothing' })).toBeNull();
    const elsewhere = { url: 'https://evil.example/x.png', width: 1, height: 1 };
    expect(publicSettingsOf({ support_email: 'a@b.example', logo: elsewhere })).toEqual({
      support_email: 'a@b.example',
      logo: null,
      favicon: null,
      touch_icon: null,
    });
  });
});
