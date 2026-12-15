// A failing fixture for scripts/check-i18n.mjs (src/i18n/check-i18n.test.ts): every marked line must be reported.
// Not part of the app (excluded from tsc and ESLint).
import { Alert, Text, View } from 'react-native';
import { t, useI18n } from '@/i18n';

export function Bad({ late }: { late: boolean }) {
  const i18n = useI18n();
  return (
    <View accessibilityLabel="Asset card">
      <Text>Check out</Text>
      <Text>{late ? 'Overdue' : i18n.t('common.done')}</Text>
      <Text placeholder={'Search assets'}>{i18n.t('common.nothingLikeThis')}</Text>
      <Text testID="ok-not-a-text">{t(`nowhere.${String(late)}`)}</Text>
      {/* i18n-ignore: a brand name the stores require */}
      <Text>Asset Tracker</Text>
      <Text>{t('common.back')} · 3</Text>
    </View>
  );
}

export const notice = { title: 'Saved on this phone' };

export function warn() {
  Alert.alert('Delete the asset?');
}
