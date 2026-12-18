import type { TypedClient } from '@assettracker/api-client';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useI18n } from '@/i18n';
import { isOtherDone } from '@/lib/actions';
import {
  type Category,
  createDraft,
  listAssetCategories,
  type PhotoStep,
  searchModels,
  setNewAssetPhoto,
  tagShape,
} from '@/lib/create-api';
import { type Choice, type FileUploader, mainSite, searchLocations } from '@/lib/custody-api';
import type { OutboxValue } from '@/lib/outbox-context';
import { type Picture, pickFromGallery, preparePhoto } from '@/lib/photos';
import {
  classifyScannedCode,
  type CodeUse,
  createBody,
  explainCreateFailure,
  type FieldErrors,
  LABEL_NOT_CREATABLE,
  type ScannedCode,
  USE_LABELS,
  validateCreate,
} from '@/lib/quick-create';
import { Segmented } from '@/ui/controls';
import {
  alpha,
  BackLink,
  Banner,
  Button,
  Card,
  Icon,
  IconTile,
  Screen,
  Text,
  TextField,
} from '@/ui/kit';
import { PhotoField } from '@/ui/PhotoField';
import { SearchPicker } from '@/ui/SearchPicker';
import { useTheme } from '@/ui/theme';
import { usePhotos } from '@/ui/usePhotos';

/**
 * MOB-09, quick-create from a scan (M3-FLOW-06; ED-50): a code that matched no asset becomes a new
 * asset. The scanned code is offered as the **Asset tag**, the **Serial number**, or neither (a tag is
 * then made from the category's prefix), with a default from the code's shape (`quick-create.ts`); an
 * Asset Tracker label (QR URL) cannot be adopted. **Category** (required), **Model** (of that category;
 * choosing one sets its category), **Location**, **Name**, one optional **Photo**. **Create** sends
 * `POST /v1/assets` through the retry queue with the key made when the sheet opened; then the photo is
 * uploaded against the new asset, scanned and set as its picture (ED-46), and the new asset's card opens.
 * Only for roles with `asset:create` (the scanner offers it only to them; the server enforces it).
 */

type Step =
  | { kind: 'form' }
  | { kind: 'sending' }
  | { kind: 'photo'; asset: CreatedAsset; photo: PhotoStep }
  | { kind: 'done'; asset: CreatedAsset; photoProblem: string | null }
  | { kind: 'queued'; entryId: string; summary: string };

interface CreatedAsset {
  id: string;
  asset_tag: string;
  label_code?: string | null;
}

export function QuickCreateScreen({
  api,
  code,
  outbox,
  uploader,
  onClose,
  onOpenAsset,
  pickPicture = pickFromGallery,
  prepare = preparePhoto,
  takePicture,
  photoWaitMs,
}: {
  api: TypedClient | null;
  /** What was scanned (or typed). */
  code: string;
  outbox: OutboxValue;
  uploader: FileUploader;
  onClose: () => void;
  /** Opens the new asset's card (by its label code). */
  onOpenAsset: (labelCode: string) => void;
  pickPicture?: () => Promise<Picture | null>;
  prepare?: typeof preparePhoto;
  takePicture?: () => Promise<Picture | null>;
  photoWaitMs?: number;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [scanned, setScanned] = useState<ScannedCode>(() => classifyScannedCode(code));
  const [use, setUse] = useState<CodeUse>(scanned.kind === 'code' ? scanned.suggested : 'none');
  const useTouched = useRef(false);
  const [categories, setCategories] = useState<Category[] | null>(null);
  const [category, setCategory] = useState<Choice | null>(null);
  const [model, setModel] = useState<(Choice & { categoryId?: string }) | null>(null);
  const [location, setLocation] = useState<Choice | null>(null);
  const locationTouched = useRef(false);
  const [name, setName] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [failure, setFailure] = useState<{ title: string; body: string } | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'form' });
  const key = useRef(Crypto.randomUUID());
  const live = useRef(true);
  const photos = usePhotos({ api, uploader, assetId: null, ownsFile: outbox.ownsFile, prepare });

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    if (!api) return;
    void (async () => {
      try {
        const list = await listAssetCategories(api);
        if (!live.current) return;
        setCategories(list);
        const shape = await tagShape(api, list);
        if (!live.current) return;
        const again = classifyScannedCode(code, shape);
        setScanned(again);
        if (!useTouched.current && again.kind === 'code') setUse(again.suggested);
      } catch {
        if (live.current) setCategories([]);
      }
    })();
  }, [api, code]);

  // 0.8.6 (B.127): the location starts at the organisation's main site, unless the user already chose one
  useEffect(() => {
    if (!api) return;
    void mainSite(api).then((site) => {
      if (site && live.current && !locationTouched.current) setLocation(site);
    });
  }, [api]);

  const header = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[2] }}>
      <View style={{ flex: 1 }}>
        <BackLink label={i18n.t('common.cancel')} onPress={onClose} testID="create-cancel" />
      </View>
      <Text variant="title" testID="create-title">
        {i18n.t('assets.create.title')}
      </Text>
      {/* Balances the back link so the title sits in the middle. */}
      <View style={{ flex: 1 }} />
    </View>
  );

  const finish = async (asset: CreatedAsset) => {
    const [photo] = photos.sendable();
    if (!photo || !api) {
      setStep({ kind: 'done', asset, photoProblem: null });
      if (asset.label_code) onOpenAsset(asset.label_code);
      return;
    }
    let problem: string | null = null;
    setStep({ kind: 'photo', asset, photo: { state: 'uploading', progress: 0 } });
    const ok = await setNewAssetPhoto(
      api,
      uploader,
      asset.id,
      photo,
      (s) => {
        if (s.state === 'failed') problem = s.reason;
        if (live.current) setStep({ kind: 'photo', asset, photo: s });
      },
      photoWaitMs ? { waitMs: photoWaitMs } : {},
    );
    if (!live.current) return;
    setStep({ kind: 'done', asset, photoProblem: ok ? null : problem });
    if (ok && asset.label_code) onOpenAsset(asset.label_code);
  };

  const submit = async () => {
    if (scanned.kind !== 'code') return;
    setFailure(null);
    const form = {
      code: scanned.code,
      use,
      name,
      categoryId: category?.id ?? '',
      modelId: model?.id ?? '',
      locationId: location?.id ?? '',
    };
    const local = validateCreate(form);
    setErrors(local);
    if (Object.keys(local).length > 0) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => undefined);
      return;
    }
    const draft = createDraft({ body: createBody(form), code: scanned.code, key: key.current });
    setStep({ kind: 'sending' });
    let outcome;
    try {
      outcome = await outbox.submit(draft);
    } catch (err) {
      setStep({ kind: 'form' });
      setFailure(explainCreateFailure(err));
      return;
    }
    if (!live.current) return;
    if (outcome.status === 'done') {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      const asset = (isOtherDone(outcome.done) ? outcome.done.data : null) as CreatedAsset | null;
      if (asset) await finish(asset);
      return;
    }
    if (outcome.status === 'queued') {
      setStep({ kind: 'queued', entryId: outcome.entry.id, summary: draft.summary });
      return;
    }
    key.current = Crypto.randomUUID();
    setFailure(explainCreateFailure(outcome.error));
    const fields: FieldErrors = {};
    for (const e of (
      outcome.error as { body?: { errors?: Array<{ pointer?: string; message?: string }> } }
    ).body?.errors ?? []) {
      if (e.pointer)
        fields[e.pointer.replace(/^\//, '')] =
          e.message ?? i18n.t('assets.create.validation.field');
    }
    setErrors(fields);
    setStep({ kind: 'form' });
  };

  // ---- after the create -----------------------------------------------------------------------------

  if (step.kind === 'photo' || step.kind === 'done') {
    const { asset } = step;
    return (
      <Screen testID="create-done">
        <View style={{ alignItems: 'center', gap: t.space[2], marginTop: t.space[6] }}>
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={{
              width: 72,
              aspectRatio: 1,
              borderRadius: 36,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: alpha(t.colors.success.solid, 0.16),
              marginBottom: t.space[2],
            }}
          >
            <Icon name="check" size={36} color={t.colors.success.text} />
          </View>
          <Text variant="heading" testID="create-done-title">
            {i18n.t('assets.create.done.title')}
          </Text>
          <Text mono style={{ ...t.font.monoSemibold, fontSize: 18 }} testID="create-done-tag">
            {asset.asset_tag}
          </Text>
        </View>
        {step.kind === 'photo' ? (
          <Text muted testID="create-photo-step">
            {step.photo.state === 'uploading'
              ? i18n.t('assets.create.done.uploading', {
                  percent: i18n.formatNumber(Math.round(step.photo.progress * 100)),
                })
              : step.photo.state === 'scanning'
                ? i18n.t('assets.create.done.scanning')
                : step.photo.state === 'set'
                  ? i18n.t('assets.create.done.set')
                  : step.photo.reason}
          </Text>
        ) : null}
        {step.kind === 'done' && step.photoProblem ? (
          <Banner
            tone="warning"
            title={i18n.t('assets.create.done.photoProblem')}
            testID="create-photo-problem"
          >
            {step.photoProblem}
          </Banner>
        ) : null}
        {asset.label_code ? (
          <Button
            label={i18n.t('assets.create.done.open')}
            onPress={() => onOpenAsset(asset.label_code!)}
            testID="create-open"
          />
        ) : null}
        <Button
          label={i18n.t('common.done')}
          variant="secondary"
          onPress={onClose}
          testID="create-close"
        />
      </Screen>
    );
  }

  if (step.kind === 'queued') {
    const entry = outbox.snapshot.entries.find((e) => e.id === step.entryId);
    return (
      <Screen testID="create-queued">
        {!entry ? (
          <Banner
            tone="success"
            title={i18n.t('assets.create.queued.sent')}
            testID="create-queued-sent"
          >
            {i18n.t('assets.create.queued.sentLine', { summary: step.summary })}
          </Banner>
        ) : entry.state === 'failed' ? (
          <Banner tone="danger" title={entry.error?.title ?? i18n.t('assets.create.queued.failed')}>
            {entry.error?.body ?? ''}
          </Banner>
        ) : (
          <Banner
            tone="warning"
            title={i18n.t('common.offline.title')}
            testID="create-queued-banner"
          >
            {photos.photos.length > 0
              ? `${i18n.t('assets.create.queued.waiting', { summary: step.summary })} ${i18n.t('assets.create.queued.photoNote')}`
              : i18n.t('assets.create.queued.waiting', { summary: step.summary })}
          </Banner>
        )}
        {entry && entry.state !== 'failed' ? (
          <Button
            label={i18n.t('common.retryNow')}
            variant="secondary"
            onPress={() => void outbox.drain()}
            loading={outbox.snapshot.draining}
            testID="create-retry"
          />
        ) : null}
        <Button
          label={i18n.t('common.done')}
          variant="secondary"
          onPress={onClose}
          testID="create-close"
        />
      </Screen>
    );
  }

  // ---- the form -------------------------------------------------------------------------------------

  if (scanned.kind === 'label') {
    return (
      <Screen testID="create-screen">
        {header}
        <Banner tone="info" title={LABEL_NOT_CREATABLE.title} testID="create-label">
          {LABEL_NOT_CREATABLE.body}
        </Banner>
        <Button
          label={i18n.t('common.back')}
          variant="secondary"
          onPress={onClose}
          testID="create-back"
        />
      </Screen>
    );
  }

  const choices: Choice[] = (categories ?? []).map((c) => ({ id: c.id, label: c.name }));
  const sending = step.kind === 'sending';
  const useOptions = (['tag', 'serial', 'none'] as const)
    .filter((u) => u !== 'tag' || scanned.tagPossible)
    .map((u) => ({ value: u, label: USE_LABELS[u] }));

  return (
    <Screen testID="create-screen">
      {header}
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: t.space[3] }}>
        <IconTile name="maximize" color={t.colors.primary.text} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text muted variant="caption">
            {i18n.t('assets.create.scannedCode')}
          </Text>
          <Text mono style={{ ...t.font.monoSemibold, fontSize: 17 }} testID="create-code">
            {scanned.code}
          </Text>
        </View>
      </Card>
      {failure ? (
        <Banner tone="danger" title={failure.title} testID="create-error">
          {failure.body}
        </Banner>
      ) : null}
      <Segmented
        label={i18n.t('assets.create.useAs')}
        options={useOptions}
        value={use}
        onChange={(v) => {
          useTouched.current = true;
          setUse(v);
        }}
        testID="create-use"
      />
      {errors.asset_tag ? (
        <Text style={{ ...t.font.medium, color: t.colors.danger.text }} testID="create-tag-error">
          {errors.asset_tag}
        </Text>
      ) : null}
      {categories === null && api ? (
        <ActivityIndicator
          accessibilityLabel={i18n.t('assets.create.loadingCategories')}
          color={t.colors.primary.solid}
        />
      ) : null}
      <SearchPicker
        label={i18n.t('assets.create.category.label')}
        value={category}
        onChange={(v) => {
          setCategory(v);
          if (model && v && model.categoryId && model.categoryId !== v.id) setModel(null);
        }}
        search={async (q) =>
          choices.filter((c) => !q.trim() || c.label.toLowerCase().includes(q.trim().toLowerCase()))
        }
        placeholder={i18n.t('assets.create.category.placeholder')}
        error={errors.category_id ?? null}
        testID="create-category"
      />
      <SearchPicker
        key={category?.id ?? 'any'}
        label={i18n.t('assets.create.model.label')}
        value={model}
        onChange={(v) => {
          const m = v as (Choice & { categoryId?: string }) | null;
          setModel(m);
          if (m?.categoryId && m.categoryId !== category?.id) {
            const c = choices.find((x) => x.id === m.categoryId);
            if (c) setCategory(c);
          }
        }}
        search={(q) =>
          api ? searchModels(api, q, category?.id) : Promise.reject(new Error('offline'))
        }
        placeholder={
          category
            ? i18n.t('assets.create.model.placeholderOf', { category: category.label })
            : i18n.t('assets.create.model.placeholder')
        }
        clearable
        error={errors.model_id ?? null}
        testID="create-model"
      />
      <SearchPicker
        label={i18n.t('assets.create.location.label')}
        value={location}
        onChange={(next) => {
          locationTouched.current = true;
          setLocation(next);
        }}
        search={(q) => (api ? searchLocations(api, q) : Promise.reject(new Error('offline')))}
        placeholder={i18n.t('assets.create.location.placeholder')}
        clearable
        error={errors.location_id ?? null}
        testID="create-location"
      />
      <TextField
        label={i18n.t('assets.create.name')}
        value={name}
        onChangeText={setName}
        maxLength={200}
        error={errors.name ?? null}
        testID="create-name"
      />
      <PhotoField
        photos={photos.photos}
        max={1}
        onTake={(p) => void photos.add(p)}
        onPick={() => void pickPicture().then(photos.add)}
        onRemove={photos.remove}
        onRetry={() => undefined}
        {...(takePicture ? { takePicture } : {})}
      />
      <Button
        label={sending ? i18n.t('assets.create.creating') : i18n.t('assets.create.submit')}
        onPress={() => void submit()}
        loading={sending}
        disabled={photos.busy}
        testID="create-submit"
      />
    </Screen>
  );
}
