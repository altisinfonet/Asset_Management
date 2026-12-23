'use client';

import { ChevronDown, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useI18n } from '@/i18n';

type ItemBase = {
  /** Stable key of the item. */
  id: string;
  label: string;
  icon: LucideIcon;
  /** A destructive action: red, and placed last by the page. */
  danger?: boolean;
};
/** An action of the More menu: it runs `onSelect`, or it opens `href`. */
export type MoreMenuItem =
  | (ItemBase & { onSelect: () => void; href?: undefined })
  | (ItemBase & { href: string; onSelect?: undefined });
/** An item, or a line between two groups. */
export type MoreMenuEntry = MoreMenuItem | 'separator';

/**
 * The entries as they are shown: no separator at the start or the end, and never two in a row (an
 * action the person may not use is simply left out by the page, which can leave a group empty).
 */
export function tidyMenu(entries: readonly MoreMenuEntry[]): MoreMenuEntry[] {
  const out: MoreMenuEntry[] = [];
  for (const entry of entries) {
    if (entry === 'separator' && (out.length === 0 || out[out.length - 1] === 'separator'))
      continue;
    out.push(entry);
  }
  while (out[out.length - 1] === 'separator') out.pop();
  return out;
}

/**
 * The header's **More** button of a detail page (layout of 2026-12-23): the actions that are not
 * used every day, each with an icon, separators between groups, destructive ones in red at the
 * end. Not shown without items. With exactly one item that item is a normal button instead, since a
 * menu that holds one item is a needless click (`singleAsButton={false}` keeps the menu: the asset
 * page, whose More always holds Copy tag).
 */
export function MoreMenu({
  entries,
  testId,
  singleAsButton = true,
}: {
  entries: readonly MoreMenuEntry[];
  testId?: string;
  singleAsButton?: boolean;
}) {
  const { t } = useI18n();
  const shown = tidyMenu(entries);
  const items = shown.filter((entry): entry is MoreMenuItem => entry !== 'separator');
  if (items.length === 0) return null;
  if (items.length === 1 && singleAsButton) {
    const { icon: Icon, label, href, onSelect } = items[0]!;
    return href ? (
      <Button asChild>
        <Link href={href}>
          <Icon aria-hidden className="size-4" />
          {label}
        </Link>
      </Button>
    ) : (
      <Button onClick={onSelect}>
        <Icon aria-hidden className="size-4" />
        {label}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-testid={testId}>
          {t('common.more')}
          <ChevronDown aria-hidden className="size-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {shown.map((entry, index) => {
          if (entry === 'separator') return <DropdownMenuSeparator key={`separator-${index}`} />;
          const { id, icon: Icon, label, href, onSelect, danger } = entry;
          const variant = danger ? 'danger' : 'default';
          return href ? (
            <DropdownMenuItem key={id} variant={variant} asChild>
              <Link href={href}>
                <Icon aria-hidden className="size-4" />
                {label}
              </Link>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem key={id} variant={variant} onSelect={onSelect}>
              <Icon aria-hidden className="size-4" />
              {label}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
