/** English messages: queue (the retry queue screen, its banner, and the texts of queued actions). */
export const queueMessages = {
  queue: {
    title: 'Waiting to send',
    /** How many actions wait: {count}. Also the spoken label of Home's queue button. */
    waiting_one: '{count} action waiting to send',
    waiting_other: '{count} actions waiting to send',
    /** A short reason used when the server gave none. */
    refused: 'refused',
    empty: {
      title: 'Nothing waiting',
      body: 'Every action has reached the server.',
    },
    intro:
      'These actions are saved on this phone and are sent by themselves when the connection is back. Sending one again never applies it twice.',
    /** The list heading: {count} is the number of actions. */
    section: 'Queue · {count}',
    item: {
      /** When the action was made. */
      savedJustNow: 'Saved just now',
      /** {minutes} is a number of minutes. */
      savedMinutesAgo: 'Saved {minutes} min ago',
      /** {time} is the time of day, in the person's time zone. */
      savedAt: 'Saved at {time}',
      photos_one: '{count} photo',
      photos_other: '{count} photos',
      /** {title} says why, {body} what to do. */
      failed: 'Failed: {title}. {body}',
      /** Waiting with the reason of the last try: {title}. */
      waitingBecause: 'Waiting to send: {title}.',
      waiting: 'Waiting to send.',
      confirmFailed: 'Discard this action? It was not applied.',
      confirmWaiting:
        'Discard this action? If it already reached the server before the connection dropped, it stays done there: check the asset.',
      openAsset: 'Open the asset',
    },
    banner: {
      failed_one: '{count} action failed',
      failed_other: '{count} actions failed',
      /** {summary} is the action, {reason} why it failed. */
      failedBody: '{summary}: {reason}.',
      sending_one: 'Sending {count} action…',
      sending_other: 'Sending {count} actions…',
      noConnection: 'No connection',
      /** The line under the title: {waiting} is the "N actions waiting to send" text. */
      waitingBody: '{waiting}.',
      sent: 'All sent.',
      view: 'View',
    },
    /** Kept with an action that cannot go yet. */
    entry: {
      behind: {
        title: 'Waiting for the action before it',
        body: 'Sent as soon as the earlier action has reached the server. Nothing is applied twice.',
      },
      updateRequired: {
        title: 'Waiting for the app update',
        body: 'This server needs a newer version of the app. The action is kept on this phone and sent after you update.',
      },
    },
    /** Notes shown after an action went through without one of its photos. */
    note: {
      photoRejected: 'A photo was rejected by the file check and was left out.',
      photoNotUploaded: 'A photo could not be uploaded and was left out.',
      photoRefused: 'A photo was refused by the server and was left out.',
    },
  },
} as const;
