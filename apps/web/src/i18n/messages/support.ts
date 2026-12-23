/**
 * English messages of the support console (M6-TOPS-04, ED-82): Settings > Support access (the
 * organisation's consent), the support-mode banner in the customer app, and the operator console's
 * grant status, Start support session dialog and support sessions list.
 */
export const supportMessages = {
  support: {
    access: {
      title: 'Support access',
      description:
        'Let the Axemtra team look into your organisation to help you, for a limited time. Nobody from our side can look in without it.',
      canTitle: 'What support can and cannot do',
      can: 'Support sees what an Administrator sees in the web app, for the time you choose. With read-only access nothing can be changed; with "Allow changes" support can also change records (assets, people, locations, check-outs, stock, repairs, stocktakes, imports) as you would.',
      never:
        "Never, whatever you choose: personal and sign-in settings (passwords, two-step verification, sessions, notifications, saved views, switching or creating organisations, deleting an account), API keys, webhooks, Slack and Teams channels and connections to other systems, the notification rules, plan and billing, the data export and list exports, the audit log, licence keys, users and roles, the organisation's settings and support access itself.",
      notified:
        'Every support session lasts at most an hour and never beyond your grant. The Administrators get an email when a session starts, and everything support looks at or does is listed below and in the audit log. The phone app has no support mode: support looks in through the web app only.',
      activeTitle: 'Support access is on until {time}',
      activeLevel: {
        read_only: 'Read-only: support can look but not change anything.',
        allow_changes: 'Changes allowed: support can also change records.',
      },
      activeNote: 'Note: {note}',
      grantedBy: 'Granted by {name} on {time}.',
      revoke: 'Revoke support access',
      revokeTitle: 'Revoke support access?',
      revokeDescription:
        'Support access ends now, and any support session in progress ends with it.',
      revoked: 'Support access revoked.',
      off: 'Support access is off. Nobody from the Axemtra team can look into your organisation.',
      grantTitle: 'Grant support access',
      replaceTitle: 'Replace the grant',
      replaceHint: 'A new grant replaces the one in force; support sessions of the old grant end.',
      duration: 'For how long',
      durations: { '1h': '1 hour', '24h': '24 hours', '7d': '7 days' },
      level: 'Access',
      levels: {
        read_only: 'Read-only (recommended)',
        allow_changes: 'Allow changes',
      },
      levelHints: {
        read_only: 'Support can look at your data but change nothing.',
        allow_changes:
          'Support can also change records, as an Administrator would. Choose this only when you asked support to fix something for you.',
      },
      allowChangesWarning:
        "Support will be able to change your records. Every change is recorded in the audit log under the support person's name.",
      note: 'Note or ticket reference',
      noteHint: 'Up to 500 characters. Support sees it with the grant.',
      grant: 'Grant support access',
      replace: 'Replace grant',
      granted: 'Support access granted until {time}.',
      failed: 'Support access could not be changed.',
      loadFailed: 'Support access could not be loaded.',
      grantsTitle: 'Earlier grants',
      grantsEmpty: 'No support access was granted yet.',
      grantsTable: 'Support access grants',
      sessionsTitle: 'Support sessions',
      sessionsEmpty: 'Nobody from the Axemtra team has looked in yet.',
      sessionsTable: 'Support sessions',
      columns: {
        status: 'Status',
        access: 'Access',
        granted: 'Granted',
        ends: 'Ends',
        by: 'By',
        note: 'Note',
        who: 'Who',
        reason: 'Reason',
        started: 'Started',
        activity: 'Activity',
      },
      grantStatus: {
        active: 'Active',
        revoked: 'Revoked',
        replaced: 'Replaced',
        expired: 'Expired',
      },
      sessionStatus: { active: 'In progress', ended: 'Ended', expired: 'Expired' },
      levelShort: { read_only: 'Read-only', allow_changes: 'Changes allowed' },
      showActivity: 'Show activity',
      showActivityNamed: 'Show activity of {name} on {time}',
      hideActivity: 'Hide activity',
      activityTitle: 'What {name} did',
      activityTable: 'Activity of the support session',
      activityEmpty: 'Nothing recorded for this session.',
      activityFailed: 'The activity could not be loaded.',
      loadMore: 'Show more',
      activityColumns: {
        when: 'When',
        what: 'What',
        request: 'Request',
        answer: 'Answer',
      },
      refused: 'Refused ({code})',
      unknownPerson: 'Erased person',
    },
    banner: {
      label: 'Support session',
      text: 'Support session for {organisation} by {operator} — {level} — ends at {time}',
      level: { read_only: 'read-only', allow_changes: 'changes allowed' },
      reason: 'Reason: {reason}',
      end: 'End session',
      endFailed: 'The support session could not be ended.',
    },
    ended: {
      title: 'The support session ended',
      description:
        'Its time ran out, it was ended, or the organisation revoked support access. Start a new session from the operator console while the grant is in force.',
      back: 'Back to the operator console',
    },
    operator: {
      // the Support access column: one short badge, the full sentence and the note in its tooltip
      badgeUntil: 'until {time}',
      grantedUntil: 'Support access granted until {time} ({level})',
      grantNote: 'Note: {note}',
      // under the Support access header (founder 2026-12-14: the table fits a laptop screen)
      noGrant: 'None',
      // the row's Actions menu (founder 2026-12-11: no button in the Support access column)
      startItem: 'Start support session...',
      dialogTitle: 'Start a support session in {name}',
      dialogDescription:
        "Opens {name} in support mode, {level}. The session lasts at most 1 hour and never beyond the grant ({time}). The organisation's Administrators are emailed, and everything you look at or do is recorded in their audit log and ours.",
      reason: 'Reason or ticket',
      reasonHint: 'The organisation sees it.',
      reasonRequired: 'Enter the reason or ticket.',
      code: 'Authenticator code',
      codeHint: 'The current 6-digit code: a support session always asks for it again.',
      codeInvalid: 'Enter the 6-digit code.',
      codeWrong: 'The authenticator code is wrong or was already used.',
      notGranted: 'This organisation has no support access in force any more.',
      submit: 'Start session',
      sessionsTitle: 'Support sessions',
      sessionsDescription: 'The latest support sessions of every operator.',
      sessionsTable: 'Support sessions',
      sessionsEmpty: 'No support sessions yet.',
      sessionsFailed: 'The support sessions could not be loaded.',
      columns: {
        organisation: 'Organisation',
        operator: 'Operator',
        reason: 'Reason',
        access: 'Access',
        started: 'Started',
        ends: 'Ends',
        status: 'Status',
        actions: 'Actions',
      },
      end: 'End',
      endNamed: 'End the support session in {name}',
      endedToast: 'Support session ended.',
    },
    badge: 'Support',
    error: {
      readOnly: 'This is a read-only support session: nothing was changed.',
      notAllowed: 'A support session cannot do this.',
    },
  },
} as const;
