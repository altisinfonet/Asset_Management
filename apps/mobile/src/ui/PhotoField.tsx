import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Modal,
  Pressable,
  Text as RNText,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { t as translate, useI18n } from '@/i18n';
import type { Picture } from '@/lib/photos';
import { Button, Icon, type IconName, Text } from './kit';
import { Chip } from './controls';
import { useTheme } from './theme';

/**
 * Photos of a custody action (design system M7, wireframes MOB-04 / MOB-05 "[Photo +]"): take one with
 * the camera or choose one from the gallery, see each upload's progress and its virus scan, retry or
 * remove it. Optional: a photo that cannot be sent never blocks the action. Restyled in 0.3.6 (ED-55):
 * 64 pt photo tiles and dashed add tiles, as in the redesign's check-in.
 */
export type PhotoStatus =
  'preparing' | 'uploading' | 'scanning' | 'ready' | 'later' | 'kept' | 'failed' | 'rejected';

export interface SheetPhoto {
  /** Local id of the row. */
  id: string;
  uri: string;
  status: PhotoStatus;
  progress: number;
  attachmentId: string | null;
  error?: string;
}

export function photoStatusText(p: SheetPhoto): string {
  switch (p.status) {
    case 'preparing':
      return translate('photos.status.preparing');
    case 'uploading':
      return translate('photos.status.uploading', { percent: Math.round(p.progress * 100) });
    case 'scanning':
      return translate('photos.status.scanning');
    case 'ready':
      return translate('photos.status.ready');
    case 'kept':
      return translate('photos.status.kept');
    case 'later':
      return translate('photos.status.later');
    case 'rejected':
      return translate('photos.status.rejected');
    case 'failed':
      return p.error
        ? translate('photos.status.failedWith', { error: p.error })
        : translate('photos.status.failed');
  }
}

export function PhotoField({
  photos,
  max,
  onTake,
  onPick,
  onRemove,
  onRetry,
  takePicture,
}: {
  photos: SheetPhoto[];
  max: number;
  onTake: (picture: Picture) => void;
  onPick: () => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  /** Tests replace the camera's capture. */
  takePicture?: () => Promise<Picture | null>;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [camera, setCamera] = useState(false);
  return (
    <View style={{ gap: t.space[2] }}>
      <RNText style={[t.text.caption, t.font.medium, { color: t.colors.muted }]}>
        {i18n.t('photos.title')}
      </RNText>
      {photos.map((p, i) => (
        <View
          key={p.id}
          testID={`photo-${i}`}
          style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'center' }}
        >
          <Image
            source={{ uri: p.uri }}
            accessibilityLabel={i18n.t('photos.photoN', { n: i + 1 })}
            style={{
              width: TILE,
              height: TILE,
              borderRadius: t.radius.button,
              borderWidth: 1,
              borderColor: t.colors.borderStrong,
              backgroundColor: t.colors.raised,
            }}
          />
          <View style={{ flex: 1, gap: t.space[1] }}>
            <View
              accessible
              accessibilityLiveRegion="polite"
              accessibilityLabel={i18n.t('photos.photoStatus', {
                n: i + 1,
                status: photoStatusText(p),
              })}
            >
              <Text
                variant="caption"
                testID={`photo-${i}-status`}
                style={{
                  color:
                    p.status === 'failed' || p.status === 'rejected'
                      ? t.colors.danger.text
                      : p.status === 'later'
                        ? t.colors.warning.text
                        : t.colors.muted,
                }}
              >
                {photoStatusText(p)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: t.space[2], flexWrap: 'wrap' }}>
              {p.status === 'failed' ? (
                <Chip
                  label={i18n.t('common.retry')}
                  onPress={() => onRetry(p.id)}
                  testID={`photo-${i}-retry`}
                />
              ) : null}
              <Chip
                label={i18n.t('photos.remove')}
                onPress={() => onRemove(p.id)}
                testID={`photo-${i}-remove`}
              />
            </View>
          </View>
        </View>
      ))}
      {photos.length < max ? (
        <View style={{ flexDirection: 'row', gap: t.space[3], flexWrap: 'wrap' }}>
          <AddTile
            label={i18n.t('photos.take')}
            icon="camera"
            onPress={() => setCamera(true)}
            testID="photo-take"
          />
          <AddTile
            label={i18n.t('photos.chooseFromGallery')}
            icon="image"
            onPress={onPick}
            testID="photo-pick"
          />
        </View>
      ) : null}
      <CameraModal
        visible={camera}
        onClose={() => setCamera(false)}
        onPicture={(picture) => {
          setCamera(false);
          onTake(picture);
        }}
        {...(takePicture ? { takePicture } : {})}
      />
    </View>
  );
}

/** The 64 pt photo tile size of the design (CheckIn.dc.html). */
const TILE = 64;

/** A dashed 64 pt tile that adds a photo (the camera or the gallery). */
function AddTile({
  label,
  icon,
  onPress,
  testID,
}: {
  label: string;
  icon: IconName;
  onPress: () => void;
  testID: string;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      testID={testID}
      style={({ pressed }) => ({
        minWidth: TILE,
        minHeight: TILE,
        maxWidth: 140,
        paddingHorizontal: t.space[3],
        paddingVertical: t.space[2],
        borderRadius: t.radius.button,
        borderWidth: 1.5,
        borderStyle: 'dashed',
        borderColor: t.colors.borderStrong,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={20} color={t.colors.muted} />
      <RNText
        style={[
          t.text.caption,
          t.font.semibold,
          { color: t.colors.text, fontSize: 12, textAlign: 'center' },
        ]}
      >
        {label}
      </RNText>
    </Pressable>
  );
}

/** The camera full screen for one picture (expo-camera `takePictureAsync`), with its permission states. */
function CameraModal({
  visible,
  onClose,
  onPicture,
  takePicture,
}: {
  visible: boolean;
  onClose: () => void;
  onPicture: (picture: Picture) => void;
  takePicture?: () => Promise<Picture | null>;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [permission, requestPermission] = useCameraPermissions();
  const ref = useRef<CameraView>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const shoot = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const picture = takePicture
        ? await takePicture()
        : ((await ref.current?.takePictureAsync({ quality: 0.9, exif: false })) ?? null);
      if (picture) onPicture({ uri: picture.uri, width: picture.width, height: picture.height });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={onClose}
      presentationStyle="fullScreen"
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }} testID="photo-camera">
        {!permission?.granted ? (
          <View
            style={{
              flex: 1,
              padding: t.space[4],
              gap: t.space[4],
              justifyContent: 'center',
              backgroundColor: t.colors.bg,
            }}
          >
            <Text variant="title">{i18n.t('photos.camera.permissionTitle')}</Text>
            <Text>{i18n.t('photos.camera.permissionBody')}</Text>
            {permission && !permission.canAskAgain ? (
              <Button
                label={i18n.t('common.openSettings')}
                onPress={() => void Linking.openSettings()}
              />
            ) : (
              <Button
                label={i18n.t('photos.camera.allow')}
                onPress={() => void requestPermission()}
                testID="photo-allow"
              />
            )}
            <Button label={i18n.t('common.cancel')} variant="secondary" onPress={onClose} />
          </View>
        ) : (
          <View style={{ flex: 1 }}>
            <CameraView ref={ref} style={{ flex: 1 }} facing="back" mode="picture" />
            <View style={{ padding: t.space[4], gap: t.space[3], backgroundColor: '#000' }}>
              {failed ? (
                <RNText
                  style={[t.text.body, t.font.regular, { color: '#fff' }]}
                  accessibilityRole="alert"
                >
                  {i18n.t('photos.camera.failed')}
                </RNText>
              ) : null}
              <View style={{ flexDirection: 'row', gap: t.space[3], alignItems: 'center' }}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={i18n.t('common.cancel')}
                  onPress={onClose}
                  style={{
                    minHeight: t.size.touch,
                    minWidth: t.size.touch,
                    justifyContent: 'center',
                  }}
                >
                  <RNText style={[t.text.body, t.font.semibold, { color: '#fff' }]}>
                    {i18n.t('common.cancel')}
                  </RNText>
                </Pressable>
                <View style={{ flex: 1 }}>
                  <Button
                    label={i18n.t('photos.take')}
                    onPress={() => void shoot()}
                    loading={busy}
                    testID="photo-shutter"
                  />
                </View>
              </View>
              {busy ? <ActivityIndicator color="#fff" /> : null}
            </View>
          </View>
        )}
      </SafeAreaView>
    </Modal>
  );
}
