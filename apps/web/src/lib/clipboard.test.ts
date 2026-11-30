import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from './clipboard';

const secure = (value: boolean) =>
  Object.defineProperty(window, 'isSecureContext', { value, configurable: true });
const clipboard = (value: unknown) =>
  Object.defineProperty(navigator, 'clipboard', { value, configurable: true });

describe('copyText', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(window, 'isSecureContext');
    Reflect.deleteProperty(navigator, 'clipboard');
    Reflect.deleteProperty(document, 'execCommand');
  });

  it('uses the Clipboard API on a secure page', async () => {
    secure(true);
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await expect(copyText('LAP00012')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('LAP00012');
  });

  it('copies through a text area on a plain-HTTP page (a LAN address), and leaves nothing behind', async () => {
    secure(false);
    const writeText = vi.fn();
    clipboard({ writeText });
    let selected = '';
    const execCommand = vi.fn(() => {
      selected = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
    const before = document.body.childElementCount;
    await expect(copyText('CHR-00010')).resolves.toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    expect(execCommand).toHaveBeenCalledWith('copy');
    expect(selected).toBe('CHR-00010');
    expect(document.body.childElementCount).toBe(before);
  });

  it('falls back when the Clipboard API refuses, and reports a failure when both fail', async () => {
    secure(true);
    clipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    Object.defineProperty(document, 'execCommand', { value: () => false, configurable: true });
    await expect(copyText('X')).resolves.toBe(false);
  });
});
