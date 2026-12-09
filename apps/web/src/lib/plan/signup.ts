'use client';

import { useEffect, useState } from 'react';
import { signupApi } from './api';

/**
 * Whether this server takes self-service sign-ups (`GET /v1/signup`, ED-78): the sign-in page shows
 * "Sign up" and "Finish creating your organisation", and the user menu "Create an organisation", only
 * then. False while unknown or when the call fails.
 */
export function useSignupOpen(): boolean {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    signupApi
      .status(controller.signal)
      .then((status) => setOpen(status.enabled))
      .catch(() => {
        // closed, unreachable or aborted: no link
      });
    return () => controller.abort();
  }, []);
  return open;
}

/** Shape check of an email address before it is sent (the server is the judge). */
export const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
