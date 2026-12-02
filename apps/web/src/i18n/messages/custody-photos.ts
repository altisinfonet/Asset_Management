/**
 * English messages of the photos taken with a check-out, check-in or transfer (B.45): the thumbnails
 * under a History event and the "Check-out and check-in photos" section of the Attachments tab.
 */
export const custodyPhotosMessages = {
  custodyPhotos: {
    listLabel: 'Photos of this event',
    open: 'Open the photo {name}',
    alt: '{name}, {event}',
    loading: 'Loading the photos',
    scanning: 'Being checked',
    rejected: 'Rejected',
    notScanned: 'Not scanned',
    removed: 'Photo removed',
    noPreview: 'No preview',
    unavailable: 'Cannot be shown',
    title: 'Check-out and check-in photos',
    hint: 'Photos taken when the asset was checked out, checked in or transferred. They belong to that event, so they are shown here but not changed here.',
    none: 'No photos were taken when this asset was checked out, checked in or transferred.',
    noneYet: 'No photos in the events loaded so far.',
    sectionList: 'Check-out and check-in photos',
    events: {
      checked_out: 'Check-out to {name}',
      checked_in: 'Check-in from {name}',
      transferred: 'Transfer to {name}',
    },
    eventsUnnamed: {
      checked_out: 'Check-out',
      checked_in: 'Check-in',
      transferred: 'Transfer',
    },
    when: '{date}, by {name}',
  },
} as const;
