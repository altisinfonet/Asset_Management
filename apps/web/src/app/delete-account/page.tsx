import { DeleteAccountInfoScreen } from './delete-account-info-screen';

/**
 * Public: how to delete an Asset Tracker account (M6-MOBL-02, ED-80; Google Play's account deletion web link). The
 * final public URL will be on the marketing site (`assettrack.com/delete-account`, F-03); this page stays in the app
 * for the store listings until then.
 */
export default function DeleteAccountInfoPage() {
  return <DeleteAccountInfoScreen />;
}
