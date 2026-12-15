/** English messages: licences (the seats of software licences an asset or a person holds). */
export const licencesMessages = {
  licences: {
    /** The heading of the section and the name of the borrower's button on the loan desk. */
    title: 'Licences',
    expiry: {
      expired: 'Expired',
      soon: 'Expiring soon',
    },
    /** "40 of 60 seats used": `{used}` seats in use, `{count}` seats in all. */
    seatsUsed_one: '{used} of {count} seat used',
    seatsUsed_other: '{used} of {count} seats used',
    /** The reason a licence cannot be chosen, shown on its disabled row. */
    pickable: {
      alreadyHolds: 'Already holds a seat',
      archived: 'Archived',
      overAssigned: 'Over-assigned: more seats in use than it has',
      full: 'Full: every seat is in use',
    },
    /** The queue's one-line summary of a licence action saved on the phone. `{licence}` is the product, `{holder}` the asset tag or the person. */
    summary: {
      assign: 'Give a seat of {licence} to {holder}',
      free: 'Free the seat of {licence} held by {holder}',
    },
    /** What the sheet, the card and the queue say about a seat that could not be given or freed. */
    failure: {
      generic: { title: 'Something went wrong', body: 'Try again.' },
      noFreeSeat: { title: 'No free seat', body: 'Every seat of this licence is in use.' },
      conflict: {
        title: 'Not possible now',
        body: 'It already holds a seat of this licence, the seat was already freed, or the licence is archived.',
      },
      forbidden: {
        title: 'Not allowed',
        body: 'Your role does not allow giving or freeing licence seats. Ask an administrator if you need it.',
      },
      notFound: {
        title: 'Not found',
        body: 'This licence, seat, asset or person does not exist or is outside your locations.',
      },
      changed: {
        title: 'Changed meanwhile',
        body: 'Someone changed this meanwhile. The list has been read again; try again.',
      },
      unprocessable: { title: 'Not possible', body: 'The server could not do this.' },
    },
    /** The Undo of a seat just given or freed. */
    undo: {
      offline:
        'Could not reach the server, so this was not undone. Undo it in the web app if needed.',
      /** `{detail}` is the server's own explanation. */
      failedWith: 'Could not be undone: {detail}',
      noFreeSeat: 'every seat of this licence is in use now.',
      failed: 'Could not be undone.',
      /** `{licence}` is the product. */
      freedAgain: 'The seat of {licence} was freed again.',
      givenBack: 'The seat of {licence} was given back.',
      /** The button: `{seconds}` is what is left to undo. */
      label: 'Undo ({seconds}s)',
      action: 'Undo',
      hint_one: 'You can undo this for {count} second',
      hint_other: 'You can undo this for {count} seconds',
    },
    /** The Licences section of an asset card or a person view. */
    section: {
      sent: 'Sent',
      notPossible: 'Not possible',
      queueNotOpen: 'The queue is not open yet.',
      queueNotOpenRetry: 'The queue is not open yet. Try again.',
      savedTitle: 'Saved on this phone',
      /** `{summary}` is the queue's line of the action. */
      savedBody: '{summary}: sent when the connection is back. Nothing is applied twice.',
      given: {
        title: 'Seat given',
        /** `{licence}` is the product, `{holder}` the asset tag or the person. */
        body: '{licence} to {holder}.',
      },
      freed: {
        title: 'Seat freed',
        body: '{licence} is no longer held by {holder}.',
      },
      undone: 'Undone',
      notUndone: 'Not undone',
      pending_one: '{count} licence action is waiting to send.',
      pending_other: '{count} licence actions are waiting to send.',
      loading: 'Loading the licences',
      failed: 'The licences could not be read. Pull down to try again.',
      none: 'No licences',
      addHint: 'Gives {holder} a seat of a licence',
      /** `{date}` is the day the seat was given. */
      since: 'since {date}',
    },
    /** One seat held. */
    seat: {
      free: 'Free seat',
      /** `{licence}` is the product. */
      freeOf: 'Free seat of {licence}',
      confirm: 'Free this seat of {licence}? It goes back to the licence; the history keeps it.',
      freeYes: 'Yes, free the seat of {licence}',
    },
    /** The Add licence sheet. */
    add: {
      title: 'Add licence',
      close: 'Close',
      closeHint: 'Closes Add licence',
      /** `{holder}` is the asset tag. */
      seatForAsset: 'A seat for the asset {holder}',
      /** `{holder}` is the person's name. */
      seatFor: 'A seat for {holder}',
      search: 'Search licences',
      searchPlaceholder: 'Product, order number or licensed to',
      searchFailed: 'The licences could not be searched. Check the connection and try again.',
      searching: 'Searching the licences',
      noMatch: 'No licence matches.',
      give: 'Give a seat to {holder}',
      choose: 'Choose a licence',
      giveHint: 'Gives {holder} one seat of {licence}',
      chooseHint: 'Chooses this licence',
    },
  },
} as const;
