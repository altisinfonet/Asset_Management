/** English messages: photos (the photo field of the custody and repair sheets, the camera). */
export const photosMessages = {
  photos: {
    title: 'Photos (optional)',
    /** The tile's accessibility label; `{n}` is its position (1, 2, 3). */
    photoN: 'Photo {n}',
    /** The accessibility label of a photo with its state; `{n}` is its position, `{status}` one of `status.*`. */
    photoStatus: 'Photo {n}: {status}',
    remove: 'Remove',
    take: 'Take photo',
    chooseFromGallery: 'Choose from gallery',
    /** The state of one photo. */
    status: {
      preparing: 'Preparing…',
      /** `{percent}` is a whole number from 0 to 100. */
      uploading: 'Uploading {percent}%',
      scanning: 'Uploaded, being checked for viruses',
      ready: 'Ready',
      kept: 'Uploaded and set as the photo once the asset is created',
      later: 'No connection: sent with the action when the connection is back',
      rejected: 'Rejected by the file check: it will be left out',
      failed: 'Could not upload',
      /** `{error}` is the reason. */
      failedWith: 'Could not upload: {error}',
    },
    /** Reasons a photo could not be uploaded (shown after "Could not upload:"). */
    error: {
      unreadable: 'the picture could not be read',
      /** `{status}` is the HTTP status of the file storage. */
      storageAnswered: 'The file storage answered {status}.',
      uploadFailed: 'The upload failed.',
      rejected: 'The photo was rejected by the file check.',
      inFlight: 'Still being processed.',
    },
    camera: {
      permissionTitle: 'Camera access needed',
      permissionBody: 'To photograph the asset, allow Asset Tracker to use the camera.',
      allow: 'Allow camera',
      failed: 'The picture could not be taken. Try again.',
    },
  },
} as const;
