/** English messages: help (Help and support, from the Me tab). */
export const helpMessages = {
  help: {
    title: 'Help and support',
    intro:
      'Questions, something that does not work, or billing: write to the Asset Tracker team. We reply by email.',
    guides: {
      title: 'Guides',
      subtitle: 'Step-by-step help on our website',
      hint: 'Opens the guides in your browser',
    },
    email: {
      title: 'Email support',
      hint: 'Opens your email app',
    },
    contact: {
      title: 'Contact support',
      /** `{reference}` is the reference of the request, for example SUP-1234. */
      sentTitle: 'Sent: {reference}',
      /** `{replyTo}` is the email address the reply goes to; `{reference}` the reference of the request. */
      sentBody:
        'We reply by email to {replyTo}. Mention {reference} if you write to us about it again.',
      subject: 'Subject',
      message: 'Message',
      messageHint: 'What you need, in your own words. Never send passwords or keys.',
      replyTo: 'You may reply to',
      /** Shown when the phone does not know the person's email address. */
      yourEmail: 'Your email address',
      send: 'Send',
    },
    /** The subjects a message can be about. */
    categories: {
      question: 'Question',
      problem: 'Something is not working',
      billing: 'Billing',
      other: 'Other',
    },
    /** What the form says about a message before it is sent, and why a message was not sent. */
    problems: {
      empty: 'Write your message.',
      /** `{min}` is the fewest characters allowed. */
      tooShort: 'Write at least {min} characters, so we can help.',
      /** `{max}` is the most characters allowed, `{length}` how many there are now. */
      tooLong: 'Keep it under {max} characters (now {length}).',
      offline: 'Could not reach the server. Check the connection and send again.',
      /** `{email}` is the support email address. */
      rateLimited:
        'You have sent several messages in the last hour. Try again later, or email us at {email}.',
      refused: 'The message was refused. Check it and send again.',
      failed: 'Your message was not sent. Try again, or email us at {email}.',
    },
    lookIn: {
      title: 'If we need to look into your data',
      body: 'To look into a problem, support may ask an Administrator of your organisation to grant support access, in the web app under Settings > Support access. Nobody from our side can look in without it, and it ends by itself.',
      note: 'Support looks in through the web app only. The phone app has no support mode.',
    },
  },
} as const;
