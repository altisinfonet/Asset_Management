/**
 * English messages of the operator console's Support requests page (M6-TOPS-06 follow-up, ED-83): the Contact
 * support messages of every organisation, with filters and a drawer for the whole message.
 */
export const operatorSupportRequestsMessages = {
  operatorSupportRequests: {
    nav: 'Support requests',
    title: 'Support requests',
    description:
      'Contact support messages from every organisation, newest first: the same details as the email to the support address. Select one to read all of it.',
    tableLabel: 'Support requests',
    loadFailed: 'We could not load the support requests.',
    loadMore: 'Load more',
    emptyTitle: 'No support requests yet',
    emptyDescription: 'Messages sent with Contact support in the web or phone app appear here.',
    emptyFiltered: 'No support request matches these filters.',
    columns: {
      received: 'Received',
      organisation: 'Organisation',
      person: 'From',
      category: 'Subject',
      message: 'Message',
    },
    categories: {
      question: 'Question',
      problem: 'Something is not working',
      billing: 'Billing',
      other: 'Other',
    },
    noRole: 'No role',
    open: 'Read',
    openLabel: 'Read {reference} from {organisation}',
    filters: {
      heading: 'Filter support requests',
      organisation: 'Organisation',
      organisationPlaceholder: 'Any organisation',
      organisationEmpty: 'No organisation matches',
      clearOrganisation: 'Clear the organisation',
      category: 'Subject',
      anyCategory: 'Any subject',
      from: 'Received from',
      to: 'Received to',
      toBeforeFrom: 'The end date is before the start date.',
      clear: 'Clear filters',
    },
    drawer: {
      received: 'Received',
      organisation: 'Organisation',
      openOrganisation: 'Show {name} in Organisations',
      person: 'From',
      email: 'Reply to',
      roles: 'Roles',
      category: 'Subject',
      appVersion: 'App version',
      userAgent: 'Browser or app',
      message: 'Message',
      notGiven: 'Not given',
      onlyThisOrganisation: 'Only this organisation',
      replyByEmail: 'Reply by email',
    },
  },
} as const;
