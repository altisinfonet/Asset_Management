'use client';

import * as TabsPrimitive from '@radix-ui/react-tabs';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/cn';
import { Badge } from './badge';

export const Tabs = TabsPrimitive.Root;

export function TabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border',
        className,
      )}
      {...props}
    />
  );
}

export interface TabsTriggerProps extends ComponentProps<typeof TabsPrimitive.Trigger> {
  /** Count badge ("History 14"). */
  count?: number;
}

/**
 * Arrow keys move between tabs (Radix); the active tab has a 2px primary underline. A tab keeps its
 * label on one line and never shrinks: when the tabs do not fit (a phone), the list scrolls sideways
 * instead of breaking labels apart (AT-040). The focus ring is
 * drawn inside the tab: the list scrolls sideways (overflow), which would clip a ring drawn outside it
 * to two stray vertical lines. A tab chosen with the mouse or a finger shows no ring (Radix focuses the
 * tab itself, which Chrome can treat as keyboard focus right after a keyboard action such as a reload);
 * the arrow keys and Tab still show it.
 */
export function TabsTrigger({
  className,
  children,
  count,
  onPointerDown,
  onKeyDown,
  onBlur,
  ...props
}: TabsTriggerProps) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'inline-flex min-h-(--size-control) shrink-0 items-center gap-2 border-b-2 whitespace-nowrap border-transparent px-3 text-sm font-medium text-muted',
        'rounded-sm focus-visible:-outline-offset-2 data-[pointer]:outline-none',
        'hover:text-text data-[state=active]:border-primary data-[state=active]:text-text',
        className,
      )}
      onPointerDown={(event) => {
        event.currentTarget.dataset.pointer = '';
        onPointerDown?.(event);
      }}
      onKeyDown={(event) => {
        delete event.currentTarget.dataset.pointer;
        onKeyDown?.(event);
      }}
      onBlur={(event) => {
        delete event.currentTarget.dataset.pointer;
        onBlur?.(event);
      }}
      {...props}
    >
      {children}
      {count === undefined ? null : <Badge>{count}</Badge>}
    </TabsPrimitive.Trigger>
  );
}

export function TabsContent({ className, ...props }: ComponentProps<typeof TabsPrimitive.Content>) {
  return <TabsPrimitive.Content className={cn('pt-4', className)} {...props} />;
}
