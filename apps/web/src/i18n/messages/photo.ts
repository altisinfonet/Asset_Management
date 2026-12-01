/**
 * English messages of the asset's main photo (`image_attachment_id`, ED-46): the Photo field of the
 * asset form, the picture on the asset page and the delete refusal of a file that is the photo.
 */
export const photoMessages = {
  assetPhoto: {
    legend: 'Photo',
    hint: 'The main picture of the asset, shown on its page and on the phone card. JPEG, PNG, WebP or GIF; it is checked for viruses before it is used.',
    hintWithSize:
      'The main picture of the asset, shown on its page and on the phone card. JPEG, PNG, WebP or GIF up to {limit}; it is checked for viruses before it is used.',
    add: 'Add photo',
    drop: 'or drag a photo here',
    replace: 'Replace photo',
    remove: 'Remove photo',
    keep: 'Keep the photo',
    current: 'Current photo',
    chosen: 'Chosen photo',
    removedNote:
      'The photo is removed from the asset when you save. The file stays under Attachments.',
    uploadOnSave: 'Uploaded and checked for viruses when you save.',
    readyNote: 'Ready. It becomes the asset photo when you save.',
    notImage: 'Choose a picture: JPEG, PNG, WebP or GIF.',
    preview: 'Preview of {name}',
    alt: 'Photo of {name}',
    open: 'Open the photo of {name}',
    dialogTitle: 'Photo of {name}',
    openOriginal: 'Open the original in a new tab',
    loading: 'Loading the photo',
    unavailable: 'The photo cannot be shown right now.',
    uploading: 'Uploading the photo',
    createdWithoutPhoto: 'Created {tag}, but the photo was not added. {reason} Add it with Edit.',
    timedOut: 'The virus check took too long.',
    isPicture:
      'This file is the photo of the asset. Remove it as the photo first (Edit, then Remove photo), then delete it.',
    badge: 'Asset photo',
  },
} as const;
