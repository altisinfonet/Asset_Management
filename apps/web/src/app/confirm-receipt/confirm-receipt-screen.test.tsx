import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/mocks/server';
import { renderApp } from '@/test/render';
import { ConfirmReceiptScreen } from './confirm-receipt-screen';
import { metadata } from './page';

vi.mock('next/navigation', async () => (await import('@/test/navigation')).navigationMock);

/** The bodies of the answers posted to the mock API. */
let answers: unknown[] = [];
beforeEach(() => {
  answers = [];
  window.localStorage.clear();
  server.events.removeAllListeners();
  server.events.on('request:start', ({ request }) => {
    if (request.url.endsWith('/v1/receipt-links/answer')) {
      void request
        .clone()
        .json()
        .then((body) => answers.push(body));
    }
  });
});

function open(token: string) {
  window.history.pushState({}, '', `/confirm-receipt?token=${token}`);
  return renderApp(<ConfirmReceiptScreen />);
}

const received = () => screen.findByRole('button', { name: 'I received it' });

describe('/confirm-receipt', () => {
  it('shows the hand-over and two buttons, and answers nothing on load', async () => {
    open('demo-open');
    expect(await received()).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "This isn't right" })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Acme Corporation' })).toBeInTheDocument();
    expect(screen.getByText('LAP-00042')).toBeInTheDocument();
    expect(screen.getByTestId('handed-over')).toHaveTextContent(
      /Rahul Das handed this to you on .*2026/,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument();
    expect(answers).toEqual([]);
  });

  it('posts one confirmation, however often it is pressed, and then thanks', async () => {
    open('demo-open');
    const button = await received();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText(/your confirmation is recorded/i)).toBeInTheDocument();
    expect(answers).toEqual([{ token: 'demo-open', answer: 'confirmed' }]);
    expect(screen.queryByRole('button', { name: /received|isn't right|send/i })).toBeNull();
  });

  it('reports what is wrong, in at most 500 characters', async () => {
    const user = userEvent.setup();
    open('demo-open');
    await user.click(await screen.findByRole('button', { name: "This isn't right" }));
    const words = screen.getByRole('textbox', { name: /What's wrong\?/ });
    expect(words).toHaveAttribute('maxlength', '500');
    fireEvent.change(words, { target: { value: '  The charger is missing.  ' } });
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByText(/your report was sent/i)).toBeInTheDocument();
    expect(answers).toEqual([
      { token: 'demo-open', answer: 'not_right', comment: 'The charger is missing.' },
    ]);
  });

  it.each([
    ['demo-expired', 'This link has expired. Ask Rahul Das for a new one.'],
    ['demo-used', 'This link was already used. Ask Rahul Das if something needs to change.'],
    ['demo-ended', 'This hand-over has ended. Ask Rahul Das if you have a question.'],
    ['nope', 'This link is not valid. Ask the person who handed you the item.'],
    ['', 'This link is not valid. Ask the person who handed you the item.'],
  ])('says why the link "%s" does not work', async (token, sentence) => {
    open(token);
    expect(await screen.findByText(sentence)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'I received it' })).toBeNull();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('names a hand-over answered meanwhile, on sending', async () => {
    server.use(
      http.post('/v1/receipt-links/answer', () =>
        HttpResponse.json(
          { code: 'receipt-link-closed', reason: 'answered', ask: 'Rahul Das', status: 410 },
          { status: 410 },
        ),
      ),
    );
    open('demo-open');
    fireEvent.click(await received());
    expect(
      await screen.findByText(
        'This hand-over was already answered. Ask Rahul Das if something needs to change.',
      ),
    ).toBeInTheDocument();
  });

  it('says to wait after too many tries', async () => {
    server.use(
      http.get('/v1/receipt-links/:token', () =>
        HttpResponse.json({ code: 'too-many-requests', status: 429 }, { status: 429 }),
      ),
    );
    open('demo-open');
    expect(
      await screen.findByText('Too many tries. Try again in a few minutes.'),
    ).toBeInTheDocument();
  });

  it('writes a Bengali date with Latin digits', async () => {
    open('demo-open-bn');
    const line = await screen.findByTestId('handed-over');
    await waitFor(() => expect(line).not.toHaveTextContent('handed this to you'));
    expect(screen.getByTestId('handed-over').textContent).toMatch(/2026/);
    expect(screen.getByTestId('handed-over').textContent).not.toMatch(/[০-৯]/);
    expect(document.documentElement.lang).toBe('bn');
  });

  it("keeps the organisation's language when the visitor's own arrives later", async () => {
    window.localStorage.setItem('assettracker.language', 'de');
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    server.use(
      http.get('/v1/languages', async () => {
        await gate;
        await delay(0);
        return HttpResponse.json({
          data: ['en', 'de'].map((code) => ({
            code,
            name: code,
            english_name: code,
            dir: 'ltr',
            default_locale: code,
            available: true,
            beta: false,
          })),
        });
      }),
    );
    open('demo-open-ar');
    await screen.findByTestId('handed-over');
    await waitFor(() => expect(document.documentElement.dir).toBe('rtl'));
    release();
    await delay(100);
    expect(document.documentElement.lang).toBe('ar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  describe('the token never leaves in a Referer (the API logs request headers)', () => {
    it('the whole page sends no referrer', () => {
      expect(metadata.referrer).toBe('no-referrer');
    });

    it('both calls of the link say so too', async () => {
      const spy = vi.spyOn(globalThis, 'fetch');
      open('demo-open');
      fireEvent.click(await received());
      await screen.findByText(/your confirmation is recorded/i);
      const calls = spy.mock.calls
        .map(([input]) => input as Request)
        .filter((request) => request.url.includes('/v1/receipt-links/'));
      expect(calls.map((request) => request.referrerPolicy)).toEqual([
        'no-referrer',
        'no-referrer',
      ]);
      spy.mockRestore();
    });
  });
});
