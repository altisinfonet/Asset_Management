import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_BREACHED_PASSWORD, MOCK_SIGNUP_TOKENS, MOCK_SIGNUP_TOO_MANY } from '@/mocks/fixtures';
import { loadState } from '@/mocks/state';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter } from '@/test/navigation';
import { renderApp } from '@/test/render';
import { LoginScreen } from '../login/login-screen';
import { SignupScreen } from './signup-screen';
import { VerifyScreen } from './verify/verify-screen';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const PASSWORD = 'a long enough passphrase';

async function fill(email = 'ana.silva@example.org', password = PASSWORD) {
  const user = userEvent.setup();
  await user.type(await screen.findByLabelText(/^Your name/), 'Ana Silva');
  await user.type(screen.getByLabelText(/^Work email/), email);
  await user.type(screen.getByLabelText(/^Password/), password);
  await user.type(screen.getByLabelText(/^Organisation name/), 'Oak Valley School');
  await user.click(screen.getByRole('button', { name: 'Create organisation' }));
}

describe('SignupScreen (ED-78)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('is accessible, has a hidden honeypot, and answers "Check your email" with Send again', async () => {
    const { container } = renderApp(<SignupScreen />);
    await screen.findByLabelText(/^Your name/);
    await expectNoA11yViolations(container);
    const honeypot = container.querySelector<HTMLInputElement>('input[name="website"]')!;
    expect(honeypot).toHaveAttribute('tabindex', '-1');
    expect(honeypot.closest('[aria-hidden]')).not.toBeNull();
    await fill();
    expect(await screen.findByRole('heading', { name: 'Check your email' })).toBeVisible();
    expect(screen.getByText(/We sent a link to ana\.silva@example\.org/)).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Send again' }));
    expect(await screen.findByText('We sent the link again.')).toBeVisible();
  });

  it('checks the fields first, and shows the server password error at the field', async () => {
    renderApp(<SignupScreen />);
    await screen.findByLabelText(/^Your name/);
    await userEvent.click(screen.getByRole('button', { name: 'Create organisation' }));
    expect(await screen.findByText('Enter your name.')).toBeVisible();
    expect(screen.getByLabelText(/^Your name/)).toHaveFocus();
    await fill('ana.silva@example.org', MOCK_BREACHED_PASSWORD);
    expect(await screen.findByText(/appeared in a data breach/)).toBeVisible();
  });

  it('too many sign-ups say so; a closed sign-up says to ask us', async () => {
    const { unmount } = renderApp(<SignupScreen />);
    await fill(MOCK_SIGNUP_TOO_MANY);
    expect(await screen.findByText(/Too many sign-ups from here today/)).toBeVisible();
    unmount();
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ signupClosed: true }));
    renderApp(<SignupScreen />);
    expect(
      await screen.findByText('Sign-up is closed. Ask us to create your organisation.'),
    ).toBeVisible();
  });

  it('the sign-in page links to it only while sign-up is open', async () => {
    const { unmount } = renderApp(<LoginScreen />);
    expect(await screen.findByRole('link', { name: 'Create an organisation' })).toHaveAttribute(
      'href',
      '/signup',
    );
    unmount();
    window.localStorage.setItem('at-mock-plan', JSON.stringify({ signupClosed: true }));
    renderApp(<LoginScreen />);
    await screen.findByRole('button', { name: 'Sign in' });
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole('link', { name: 'Create an organisation' })).not.toBeInTheDocument();
  });
});

describe('VerifyScreen (ED-78)', () => {
  beforeEach(() => {
    resetRouter();
    window.localStorage.clear();
  });

  it('a valid link creates the organisation and signs its owner in', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.valid}`);
    renderApp(<VerifyScreen />);
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
  });

  it('an expired link and an unknown one say so, with Sign up again', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.expired}`);
    const { unmount } = renderApp(<VerifyScreen />);
    expect(await screen.findByRole('heading', { name: 'This link has expired' })).toBeVisible();
    unmount();
    window.history.pushState({}, '', '/signup/verify/?token=nope');
    renderApp(<VerifyScreen />);
    expect(await screen.findByRole('heading', { name: 'This link is not valid' })).toBeVisible();
    expect(screen.getByRole('link', { name: 'Sign up again' })).toHaveAttribute('href', '/signup');
  });

  it('a second Free organisation: a paid plan or our approval', async () => {
    window.history.pushState({}, '', `/signup/verify/?token=${MOCK_SIGNUP_TOKENS.second}`);
    const { container } = renderApp(<VerifyScreen />);
    expect(
      await screen.findByRole('heading', { name: 'You already have a Free organisation' }),
    ).toBeVisible();
    expect(screen.getByText(/To create Hillside Primary as well/)).toBeVisible();
    expect(screen.getByText(/Placeholder checkout: no payment is taken/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Create on Starter' })).toBeVisible();
    await expectNoA11yViolations(container);
    await userEvent.click(screen.getByRole('button', { name: 'Ask for approval' }));
    expect(
      await screen.findByText('We have asked. You will get an email when it is approved.'),
    ).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Approval requested' })).toBeVisible();
    // a paid plan instead: the placeholder checkout creates it and signs in
    await userEvent.click(screen.getByRole('button', { name: 'Create on Pro' }));
    await waitFor(() => expect(loadState().session?.email).toBe('new.owner@example.org'));
  });
});
