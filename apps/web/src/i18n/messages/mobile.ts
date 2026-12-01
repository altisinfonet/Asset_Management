/**
 * English messages of the mobile app's web side (M3-MOB-03, M3-AUTH-01; ED-44): the "Connect the
 * mobile app" panel of Settings > Organisation (the setup QR) and signed-in phones in the device lists.
 */
export const mobileMessages = {
  mobileApp: {
    heading: 'Connect the mobile app',
    description:
      'Technicians scan this code with the Asset Tracker app (on the first screen, "Scan setup QR") to connect their phone to this server. The code holds only the server address and the organisation, no password or key.',
    server: 'Server address the phones use',
    serverHint:
      'The address phones reach this server at, for example https://assets.example.org. On a development PC use its network address, such as http://192.168.1.101:3000.',
    serverInvalid: 'Enter a web address such as https://assets.example.org.',
    httpWarning:
      'Plain http:// works only with Expo Go and development builds. The store app needs an https:// address.',
    includeOrganisation: 'Preselect this organisation ({slug}) in the app',
    qrAlt: 'Setup QR code for the Asset Tracker app: server {server}',
    linkLabel: 'Setup link',
    steps:
      'On the phone: install the Asset Tracker app, open it, tap "Scan setup QR" and point the camera at this code. Then sign in with your usual email and password.',
  },
  devices: {
    mobile: '{name} · Mobile app',
    mobileUnnamed: 'Mobile app',
    platform: { ios: 'iPhone or iPad', android: 'Android', other: 'Phone' },
  },
} as const;
