/**
 * English messages of Switch organisation (M4-TOPS-02, ED-59): the user menu entry and its dialog.
 */
export const orgSwitchMessages = {
  orgSwitch: {
    menuItem: 'Switch organisation',
    currentOrganisation: 'Organisation: {name}',
    title: 'Switch organisation',
    description:
      'You are signed in to {name}. Choose the organisation to open. This tab starts again on its dashboard, and other tabs of this browser reload.',
    legend: 'Your organisations',
    asksCode: 'Asks for your authenticator code',
    switch: 'Switch',
    cancel: 'Cancel',
    codeTitle: 'Verify for {name}',
    codeDescription:
      '{name} uses two-step verification for your sign-in there. Enter the code of that sign-in.',
    methodLabel: 'Verify with',
    methodTotp: 'Authenticator code',
    methodRecovery: 'Recovery code',
    totpLabel: 'Authentication code',
    recoveryLabel: 'Recovery code',
    codeRequired: 'Enter the code.',
    codeWrong: 'That code is not right, or it was already used. Enter the current code.',
    verifyAndSwitch: 'Verify and switch',
    back: 'Back',
    gone: 'That organisation is no longer available to you. The list was refreshed.',
    already: 'You are already signed in to that organisation.',
    switching: 'Switching to {name}...',
  },
} as const;
