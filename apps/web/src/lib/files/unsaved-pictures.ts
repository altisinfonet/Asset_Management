'use client';

import { useCallback, useEffect, useMemo, useRef } from 'react';
import { attachmentsApi } from './api';

/** What a form does with the pictures its Photo field uploaded (ED-48). */
export interface UnsavedPictures {
  /** An upload of this form session (`POST /v1/attachments` answered): not saved as the picture yet. */
  track: (attachmentId: string) => void;
  /** Deletes one upload of this session now (a pick removed, cancelled, or that failed). */
  discard: (attachmentId: string) => void;
  /** Deletes every upload of this session (a new pick replaces them, or Remove). */
  discardAll: () => void;
  /**
   * The form was saved: `savedId` (if any) is now the record's picture and is kept; every other
   * upload of this session is deleted.
   */
  saved: (savedId?: string | null) => void;
}

/**
 * ED-48: the uploads a Photo field made during one form session that are not the saved picture are
 * deleted, never left behind as ordinary attachments of the record. Replacing or removing a pick
 * deletes it at once; leaving the form without saving (Cancel, another page, a closed or reloaded tab)
 * deletes what is left: on unmount, and on `pagehide` with `keepalive` so the request survives the page
 * (the cookie and the in-memory CSRF token go with it, like any DELETE). Every request is best-effort:
 * what the browser could not delete (a crash, no network) is still marked `pending_picture` on the
 * server and the attachment sweep deletes it after 24 hours.
 */
export function useUnsavedPictures(): UnsavedPictures {
  const ids = useRef(new Set<string>());
  /** The form is gone: an upload whose row is created only now (it was in flight) is deleted at once. */
  const closed = useRef(false);

  const remove = useCallback((list: readonly string[], keepalive = false) => {
    for (const id of list) {
      ids.current.delete(id);
      // a 404 (already deleted, or rejected by the scan) is as good as a 204
      void attachmentsApi.archive(id, { keepalive }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    closed.current = false;
    const live = ids.current;
    const onPageHide = () => remove([...live], true);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      // the form went away without saving these (Cancel, a link, the browser's Back)
      closed.current = true;
      remove([...live], true);
    };
  }, [remove]);

  return useMemo<UnsavedPictures>(
    () => ({
      track: (id) => {
        if (closed.current) remove([id], true);
        else ids.current.add(id);
      },
      discard: (id) => remove([id]),
      discardAll: () => remove([...ids.current]),
      saved: (savedId) => {
        if (savedId) ids.current.delete(savedId);
        remove([...ids.current]);
      },
    }),
    [remove],
  );
}
