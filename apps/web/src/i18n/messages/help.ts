/**
 * English messages of Help and support (M6-TOPS-06, ED-83): the page under the user menu (`/help`) with the
 * guides, the support address, the Contact support form and what happens when support needs to look into the
 * organisation's data (the support console, ED-82).
 */
export const helpMessages = {
  help: {
    title: 'Help and support',
    intro: 'Find your way in the guides, or write to the Asset Tracker team. We answer by email.',
    menuItem: 'Help and support',
    palette: 'Help and support',
    guides: {
      title: 'Guides',
      intro:
        'Step-by-step guides for the people who set up and run Asset Tracker, on our website. Each opens in a new tab.',
      all: 'All guides on the website',
      newTab: '(opens in a new tab)',
    },
    email: {
      title: 'Email us',
      text: 'Write to {email} at any time. Mention your organisation and, if you have one, the reference of an earlier message.',
    },
    contact: {
      title: 'Contact support',
      intro:
        'Send us a message from here: we get your organisation and the app version with it, so you do not have to.',
      category: 'Subject',
      categories: {
        question: 'Question',
        problem: 'Something is not working',
        billing: 'Billing',
        other: 'Other',
      },
      message: 'Message',
      messageHint:
        'What you were doing, what you expected and what happened. {min} to {max} characters. Never send passwords or keys.',
      messageTooShort: 'Write at least {min} characters.',
      messageTooLong: 'Keep it to {max} characters.',
      count: '{count} / {max}',
      replyTo: 'Your email address',
      replyToHint: 'We reply to this address, the one you sign in with.',
      send: 'Send message',
      sent: 'Message sent: {reference}',
      sentTitle: 'We received your message {reference}',
      sentText:
        'We reply by email to {email}. You will get a confirmation email with the same reference.',
      another: 'Send another message',
      failed: 'The message could not be sent.',
      tooMany:
        'You have sent several messages in the last hour. Try again later, or email us at {email}.',
      notForSupport:
        'You are in a support session: Contact support is for the people of the organisation.',
    },
    data: {
      title: 'If we need to look into your data',
      text: 'To help, support may ask an Administrator of your organisation to grant support access for a limited time, in Settings > Support access. Nobody from our side can look in without it, and everything support looks at is listed there and in the audit log. Support looks in through the web app only.',
      admin: 'You are an Administrator: you grant and revoke support access in Settings.',
      openSettings: 'Open Settings > Support access',
      notAdmin: 'Only an Administrator can grant it: if support asks, ask your Administrator.',
    },
    legal: {
      title: 'Terms and privacy',
      text: 'The terms you agreed to and how we handle personal data, on our website.',
    },
  },
  /** 0.8.5 (lawyer brief F-6): the Terms of Service and the Privacy policy on the website. */
  legal: {
    terms: 'Terms of Service',
    privacy: 'Privacy policy',
    newTab: '(opens in a new tab)',
    menuItem: 'Terms and privacy',
  },
} as const;
