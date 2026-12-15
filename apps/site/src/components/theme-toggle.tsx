'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { applyTheme, readStoredTheme, type ThemePreference } from '@/lib/theme';

/** The toggle's texts in the page's language. */
export interface ThemeLabels {
  label: string;
  system: string;
  light: string;
  dark: string;
}

const OPTIONS: { value: ThemePreference; icon: ReactNode }[] = [
  {
    value: 'system',
    icon: (
      <path d="M3 5a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm4 12h6M10 14v3" />
    ),
  },
  {
    value: 'light',
    icon: (
      <>
        <circle cx="10" cy="10" r="3.5" />
        <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" />
      </>
    ),
  },
  {
    value: 'dark',
    icon: <path d="M16 12.5A6.5 6.5 0 0 1 7.5 4a6.5 6.5 0 1 0 8.5 8.5z" />,
  },
];

/** System / Light / Dark: three buttons, the chosen one pressed. */
export function ThemeToggle({ labels }: { labels: ThemeLabels }) {
  const [theme, setTheme] = useState<ThemePreference>('system');

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from localStorage after hydration
    setTheme(readStoredTheme());
  }, []);

  return (
    <div
      role="group"
      aria-label={labels.label}
      className="inline-flex items-center gap-0.5 rounded-full border border-border bg-surface p-0.5"
    >
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={theme === option.value}
          aria-label={labels[option.value]}
          title={labels[option.value]}
          data-theme-option={option.value}
          onClick={() => {
            applyTheme(option.value);
            setTheme(option.value);
          }}
          className="inline-flex size-8 items-center justify-center rounded-full text-muted hover:text-text aria-pressed:bg-primary-subtle aria-pressed:text-primary-text"
        >
          <svg
            viewBox="0 0 20 20"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            {option.icon}
          </svg>
        </button>
      ))}
    </div>
  );
}
