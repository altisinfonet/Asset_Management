/** English messages: app (the shell: the tabs, launch, the organisation switch, the app update banner). */
export const appMessages = {
  app: {
    tabs: {
      home: 'Home',
      assets: 'Assets',
      scan: 'Scan',
      loaners: 'Loaners',
      me: 'Me',
    },
    launch: {
      /** Read out once by a screen reader while the app starts; {name} is the product name. */
      loading: '{name}, loading',
    },
    /** Spoken label of the spinner shown while the stored sign-in is read. */
    loading: 'Loading',
    switching: {
      /** Shown (and spoken) while the phone switches to another organisation. */
      title: 'Switching organisation',
    },
    update: {
      available: {
        title: 'A newer version is available',
        /** {latest} is the newer release, {current} the version on this phone. */
        body: 'Version {latest} is out; this phone has {current}.',
        /** The same, in Expo Go (there is no store page to open). */
        bodyExpoGo:
          'Version {latest} is out; this phone has {current}. Load the newer version of the project in Expo Go.',
        update: 'Update',
        notNow: 'Not now',
        /** {latest} is the release the banner is hidden for. */
        notNowHint: 'Hides this until a version newer than {latest} is out',
      },
    },
  },
} as const;
