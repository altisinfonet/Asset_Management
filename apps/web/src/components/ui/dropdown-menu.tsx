'use client';

import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import { Check, Circle } from 'lucide-react';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';

/**
 * Menu button pattern: opens on click, arrow keys move, Esc and outside click close, focus
 * returns to the trigger. Non-modal on purpose: Radix's modal mode marks the whole page
 * `aria-hidden` while focusable controls stay in the tab order, which axe reports as
 * `aria-hidden-focus` (the menu closes on Tab or outside click, so nothing is trapped).
 */
export function DropdownMenu({
  modal = false,
  ...props
}: ComponentProps<typeof DropdownPrimitive.Root>) {
  return <DropdownPrimitive.Root modal={modal} {...props} />;
}
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;
export const DropdownMenuGroup = DropdownPrimitive.Group;
export const DropdownMenuRadioGroup = DropdownPrimitive.RadioGroup;

const itemBase =
  'relative flex min-h-(--size-control-dense) cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-base select-none ' +
  'data-[highlighted]:bg-sunken data-[highlighted]:outline-none data-[disabled]:cursor-not-allowed data-[disabled]:text-muted';

export function DropdownMenuContent({
  className,
  sideOffset = 4,
  align = 'end',
  ...props
}: ComponentProps<typeof DropdownPrimitive.Content>) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content
        sideOffset={sideOffset}
        align={align}
        className={cn(
          'z-(--z-popover) min-w-48 overflow-hidden rounded-lg border border-border bg-surface p-1 text-text shadow-md',
          'data-[state=open]:animate-[at-pop-in_100ms_ease-out]',
          className,
        )}
        {...props}
      />
    </DropdownPrimitive.Portal>
  );
}

export function DropdownMenuItem({
  className,
  variant = 'default',
  ...props
}: ComponentProps<typeof DropdownPrimitive.Item> & {
  /** `danger`: a destructive action (Archive, Dispose, Erase), in red at the end of a menu. */
  variant?: 'default' | 'danger';
}) {
  return (
    <DropdownPrimitive.Item
      className={cn(itemBase, variant === 'danger' && 'text-danger-text', className)}
      {...props}
    />
  );
}

export function DropdownMenuCheckboxItem({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownPrimitive.CheckboxItem>) {
  return (
    <DropdownPrimitive.CheckboxItem className={cn(itemBase, 'ps-8', className)} {...props}>
      <DropdownPrimitive.ItemIndicator className="absolute start-2 inline-flex">
        <Check aria-hidden className="size-4 text-primary-text" />
      </DropdownPrimitive.ItemIndicator>
      {children}
    </DropdownPrimitive.CheckboxItem>
  );
}

export function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: ComponentProps<typeof DropdownPrimitive.RadioItem>) {
  return (
    <DropdownPrimitive.RadioItem className={cn(itemBase, 'ps-8', className)} {...props}>
      <DropdownPrimitive.ItemIndicator className="absolute start-2.5 inline-flex">
        <Circle aria-hidden className="size-2 fill-current text-primary-text" />
      </DropdownPrimitive.ItemIndicator>
      {children}
    </DropdownPrimitive.RadioItem>
  );
}

export function DropdownMenuLabel({
  className,
  ...props
}: ComponentProps<typeof DropdownPrimitive.Label>) {
  return (
    <DropdownPrimitive.Label
      className={cn('px-2 py-1 text-xs font-medium text-muted', className)}
      {...props}
    />
  );
}

export function DropdownMenuSeparator({
  className,
  ...props
}: ComponentProps<typeof DropdownPrimitive.Separator>) {
  return (
    <DropdownPrimitive.Separator
      className={cn('-mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  );
}

export function DropdownMenuShortcut({ className, ...props }: ComponentProps<'span'>) {
  return <span className={cn('ms-auto text-xs text-muted', className)} {...props} />;
}
