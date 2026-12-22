/**
 * English messages of "Sign in with Google" and "Sign in with Microsoft" (ED-98): the buttons of the sign-in and
 * sign-up pages, the page the provider sends the browser back to (`/auth/callback/<provider>/`), the sign-up form after
 * the provider, and Account > Security. `{provider}` is the brand name (Google, Microsoft), never translated.
 */
export const federatedMessages = {
  federated: {
    or: 'or',
    signInWith: 'Sign in with {provider}',
    signUpWith: 'Sign up with {provider}',
    working: 'Signing you in with {provider}...',
    failedTitle: 'Could not sign in with {provider}',
    accountOf: 'Your {provider} account',
    backToLogin: 'Back to sign in',
    backToSignup: 'Back to sign up',
    backToSecurity: 'Back to Account security',
    /** ED-105: the page hands a sign-in started in the phone app back to the app. */
    app: {
      title: 'Return to the app',
      body: 'Your sign-in with {provider} continues in the app on this phone. If the app did not open by itself, tap the button.',
      open: 'Return to the app',
    },
    errors: {
      tooMany: 'Too many attempts. Wait a few minutes, then try again.',
      notLinked:
        'No account here uses this {provider} account. Sign in with your email and password, then link {provider} in Account > Security.',
      emailUnverified:
        '{provider} did not confirm the email address of this account, so it cannot be used to sign up. Sign up with your email address instead.',
      stateInvalid:
        'This sign-in timed out or was started in another browser or tab. Start again from the sign-in page.',
      tokenInvalid: '{provider} sent an answer that could not be checked. Try again.',
      providerError:
        '{provider} could not be reached or refused the sign-in. Try again in a moment.',
      cancelled: 'The sign-in with {provider} was cancelled.',
      alreadyLinked:
        'This {provider} account is already linked to another account here, or yours already has another {provider} account. Unlink that one first.',
    },
    details: {
      title: 'Finish signing up',
      description:
        '{provider} confirmed your email address {email}. Add your name and a password, then create your organisation.',
      passwordHint:
        'At least {min} characters. You keep a password: it confirms sensitive changes and still signs you in if you lose the {provider} account.',
      submit: 'Continue',
    },
    security: {
      heading: 'Google and Microsoft',
      description:
        'Sign in with a Google or Microsoft account instead of typing your password. Two-step verification is still asked when you have it on.',
      linked: 'Linked',
      notLinked: 'Not linked',
      linkedAs: '{email}, linked {date}',
      linkedOn: 'Linked {date}',
      link: 'Link',
      linkLabel: 'Link {provider}',
      unlink: 'Unlink',
      unlinkLabel: 'Unlink {provider}',
      linkTitle: 'Link {provider}',
      linkDescription:
        'Confirm it is you, then sign in to the {provider} account you want to use. From then on it signs in to this account.',
      linkConfirm: 'Continue to {provider}',
      linkedNow: '{provider} is linked. You can now sign in with it.',
      unlinkTitle: 'Unlink {provider}?',
      unlinkDescription:
        'You will no longer be able to sign in with {provider}. Your email and password still work.',
      unlinkConfirm: 'Unlink',
      unlinked: '{provider} was unlinked.',
      loadFailed: 'The linked accounts could not be loaded.',
    },
  },
};
