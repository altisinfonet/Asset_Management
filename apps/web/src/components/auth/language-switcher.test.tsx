import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginScreen } from '@/app/login/login-screen';
import { storedLanguage } from '@/lib/languages';
import { setMockLanguageAvailable } from '@/mocks/language-handlers';
import { resetMockState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

describe('the language of the pages before sign-in (ED-87)', () => {
  beforeEach(() => {
    resetMockState();
    resetRouter();
    window.localStorage.removeItem('assettracker.language');
  });

  it('offers English only while nothing else is switched on', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(<LoginScreen />);
    const picker = await screen.findByRole('combobox', { name: 'Language' });
    expect(picker).toHaveTextContent('English');
    await user.click(picker);
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['English']);
    await user.keyboard('{Escape}');
    expect(document.documentElement.lang).toBe('en');
    await expectNoA11yViolations(container);
  });

  it('remembers a choice in this browser and marks the page with its language (and direction)', async () => {
    setMockLanguageAvailable('ar', true);
    const user = userEvent.setup();
    renderApp(<LoginScreen />);
    const picker = await screen.findByRole('combobox', { name: 'Language' });
    await user.click(picker);
    await user.click(await screen.findByRole('option', { name: 'العربية (beta)' }));
    expect(storedLanguage()).toBe('ar');
    await waitFor(() => expect(document.documentElement.lang).toBe('ar'));
    expect(document.documentElement.dir).toBe('rtl');
    // the Arabic catalogue (0.8.2) loads on demand
    expect(await screen.findByRole('heading', { level: 1, name: 'تسجيل الدخول' })).toBeVisible();
  });
});
