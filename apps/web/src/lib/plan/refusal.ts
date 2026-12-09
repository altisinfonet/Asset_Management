'use client';

import { useEffect, useSyncExternalStore } from 'react';

/**
 * Whether a plan refusal (`403 plan-limit-reached` / `plan-feature`, ED-77) is on screen right now. While one
 * is, the plan banner stays out of the way: the page shows ONE message about the limit (the refusal, with its
 * link), not the same sentence twice.
 */
let shown = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Marks a plan refusal as shown while `active` is true and the calling component is mounted. */
export function usePlanRefusalShown(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    shown += 1;
    emit();
    return () => {
      shown -= 1;
      emit();
    };
  }, [active]);
}

/** True while any plan refusal is on screen. */
export function usePlanRefusalOnScreen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => shown > 0,
    () => false,
  );
}
