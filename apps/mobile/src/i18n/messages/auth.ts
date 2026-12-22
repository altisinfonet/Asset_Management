/** English messages: auth (sign-in, the sign-out notices, Update required, This workspace is not active). */
export const authMessages = {
  auth: {
    /** Words several sign-in forms share. */
    fields: {
      email: 'Email',
      password: 'Password',
      recoveryCode: 'Recovery code',
    },
    signIn: {
      title: 'Sign in',
      /** Under the title, in development builds only: `{server}` is the server address ("https://api.example.com"). */
      toServer: 'Signing in to {server}',
      submit: 'Sign in',
      or: 'or',
      /** ED-105: a button under the password form for each provider the server offers (`{provider}`: Google, Microsoft). */
      withProvider: 'Sign in with {provider}',
      withProviderHint:
        'Opens {provider} in a secure browser window. Sign in there, then you come back here.',
      organisation: {
        title: 'Choose your organisation',
        body: 'This email address belongs to more than one organisation.',
      },
      code: {
        title: 'Two-step sign-in',
        recoveryHint:
          'One of the codes you saved when you turned on two-step sign-in. Each works once.',
        verify: 'Verify',
        totpLabel: '6-digit code',
        totpHint: 'From your authenticator app. It is sent as soon as all six digits are in.',
        checking: 'Checking the code…',
        useTotp: 'Use the 6-digit code instead',
        useRecovery: 'Use a recovery code',
        startAgain: 'Not you? Start again',
        providerAccount: 'Your {provider} account',
      },
    },
    /** The sentence the sign-in screen (and the account sheets) show for a failed step. */
    problems: {
      generic: 'Something went wrong. Try again.',
      network: 'No connection to the server. Check the network and try again.',
      updateRequired: 'This server needs a newer version of the app. Update the app, then sign in.',
      invalidCredentials: 'The email or password is incorrect.',
      /** `{minutes}` is a whole number of minutes. */
      tooManyAttemptsIn: 'Too many attempts. Try again in {minutes} min.',
      tooManyAttemptsLater: 'Too many attempts. Try again later.',
      invalidCode: 'That code is not right, or it was already used. Enter the current code.',
      expired: 'The sign-in took too long. Start again.',
      providerRefused:
        'The sign-in was refused there. Try again, or sign in with your email and password.',
      invalidClient: 'This server does not accept this app. Check the server address.',
      tenantInactive: 'This workspace is not active. Contact your administrator.',
      failed: 'Sign-in failed. Try again.',
    },
    /** The default words of an error the app raises itself; the screens map them to the sentences above. */
    errors: {
      noConnection: 'No connection to the server.',
      updateRequired: 'This server needs a newer version of the app.',
      sessionChanged: 'This phone is now signed in to another organisation.',
      signedOut: 'Not signed in.',
      startAgain: 'Start the sign-in again.',
      unexpected: 'The server answered in a way this app does not know.',
      /** `{status}` is the HTTP status, for example 500. */
      serverAnswered: 'The server answered {status}.',
    },
    /** Shown once on the sign-in screen after the phone was signed out by the server. */
    notices: {
      revoked:
        'You were signed out on this phone (the sign-in was ended, for example from the Security page). Sign in again.',
      expired: 'Your sign-in on this phone expired. Sign in again.',
      reused:
        'For your safety this phone was signed out (a sign-in token was used twice). Sign in again.',
    },
    /** Shown over everything when the server no longer serves this app version. */
    updateRequired: {
      title: 'Update required',
      body: "Your organisation's server needs a newer version of Axemtra.",
      /** `{appVersion}` is the version on this phone, `{minVersion}` the oldest the server serves. */
      needed:
        'This phone has version {appVersion}. The server needs version {minVersion} or newer.',
      neededNoMinimum: 'This phone has version {appVersion}, which the server no longer accepts.',
      queueTitle: 'Nothing is lost',
      /** `{count}` is the number of actions waiting in the retry queue. */
      queueBody_one: '{count} action is kept on this phone and will be sent after you update.',
      queueBody_other: '{count} actions are kept on this phone and will be sent after you update.',
      update: 'Update the app',
      updateHint: "Opens the app's page in the store",
      howTitle: 'Update the app',
      expoGo:
        'This app runs in Expo Go. Ask for the newer version of the project, then close Expo Go completely and open the project again (or shake the phone and choose Reload).',
      store:
        'Install the newer version from the place you got the app (the App Store, Google Play or your organisation), then open it again.',
      checkAgain: 'Check again',
      checkAgainHint: 'Asks the server again which app version it needs',
    },
    /** The organisation of this sign-in is suspended. */
    workspaceInactive: {
      title: 'This workspace is not active',
      body: 'Contact your administrator.',
    },
  },
} as const;
