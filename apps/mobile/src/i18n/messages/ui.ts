/** English messages: ui (the shared components' own texts). */
export const uiMessages = {
  ui: {
    searchPicker: {
      /** Shown when a search finds nothing (a screen may give its own). */
      empty: 'Nothing matches.',
      /** {label} is the field's name in lower case ("assignee"). */
      changeHint: 'Choose another {label}',
      remove: 'Remove',
      /** {value} is the chosen item. */
      removeLabel: 'Remove {value}',
      /** {label} is the field's name in lower case. */
      removeHint: 'Leaves {label} empty',
      /** {value} is the chosen item. */
      keep: 'Keep {value}',
      recent: 'Recent',
      /** Spoken label of a recent choice: {label}, then {detail} (or "Recent"). */
      recentItem: '{label}, {detail}',
      searching: 'Searching',
      failed: 'Could not search. Check the connection and try again.',
    },
  },
} as const;
