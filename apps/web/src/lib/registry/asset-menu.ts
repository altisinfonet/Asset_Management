import type { LifecycleAction } from './lifecycle';
import type { Asset } from './types';

export type MoreMenuItem = 'copy_tag' | 'clone' | 'separator' | 'mark_lost' | 'dispose' | 'archive';

/**
 * The "More" menu of the asset page (layout of 2026-12-23), in its order: Copy tag, Clone, a
 * separator, Mark as lost or stolen, Dispose, Archive. Each action keeps the permission rule it had
 * as a button; an action the person may not use is left out, the separator only stands between two
 * non-empty groups, and an empty list means no menu. Restore of an archived asset is a visible
 * button, not an item here.
 */
export function moreMenuItems(
  asset: Pick<Asset, 'archived_at'>,
  can: (permission: string) => boolean,
  lifecycleOffered: readonly LifecycleAction[],
): MoreMenuItem[] {
  const everyday: MoreMenuItem[] = ['copy_tag'];
  if (can('asset:create')) everyday.push('clone');
  const rare: MoreMenuItem[] = [];
  if (lifecycleOffered.includes('mark_lost')) rare.push('mark_lost');
  if (lifecycleOffered.includes('dispose')) rare.push('dispose');
  if (can('asset:delete') && !asset.archived_at) rare.push('archive');
  if (everyday.length > 0 && rare.length > 0) return [...everyday, 'separator', ...rare];
  return [...everyday, ...rare];
}
