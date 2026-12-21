import {
  SUPPORT_CATEGORIES,
  SUPPORT_EMAIL,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_MESSAGE_MIN,
  helpGuidesIndexUrl,
  type SupportCategory,
} from '@assettracker/schemas';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { i18n as translator, useI18n } from '@/i18n';
import { configuredDocsUrl, configuredSiteUrl } from '@/lib/config';
import { isOffline, problemOf } from '@/lib/problem';
import type { SupportRequest } from '@/lib/support-api';
import { Segmented } from '@/ui/controls';
import {
  BackLink,
  Banner,
  Button,
  Card,
  ListItem,
  Screen,
  SectionLabel,
  Text,
  TextField,
} from '@/ui/kit';
import { useTheme } from '@/ui/theme';

/** The subject names; read when they are shown (getters), so they follow the language. */
export const CATEGORY_LABELS: Record<SupportCategory, string> = {
  get question() {
    return translator().t('help.categories.question');
  },
  get problem() {
    return translator().t('help.categories.problem');
  },
  get billing() {
    return translator().t('help.categories.billing');
  },
  get other() {
    return translator().t('help.categories.other');
  },
};

/** What the form says about a message before it is sent (null: fine). */
export function messageError(message: string): string | null {
  const length = message.trim().length;
  if (length === 0) return translator().t('help.problems.empty');
  if (length < SUPPORT_MESSAGE_MIN)
    return translator().t('help.problems.tooShort', { min: SUPPORT_MESSAGE_MIN });
  if (length > SUPPORT_MESSAGE_MAX)
    return translator().t('help.problems.tooLong', { max: SUPPORT_MESSAGE_MAX, length });
  return null;
}

/** The words for a message that was not sent. */
export function sendFailure(err: unknown, supportEmail: string = SUPPORT_EMAIL): string {
  if (isOffline(err)) return translator().t('help.problems.offline');
  const problem = problemOf(err);
  if (problem?.status === 429)
    return translator().t('help.problems.rateLimited', { email: supportEmail });
  if (problem?.status === 422) return problem.detail ?? translator().t('help.problems.refused');
  return translator().t('help.problems.failed', { email: supportEmail });
}

/**
 * Help and support (M6-TOPS-06, ED-83), from the Me tab: the guides on the public website (`${site}/help/`, opened in
 * the browser), the support address (tap to write an email), the Contact
 * support form (a subject and a message; the reply goes to the signed-in person's email) and what happens when support
 * needs to look into the organisation's data (an Administrator grants support access on the web; support looks in
 * through the web app only, the phone app has no support mode).
 */
export function HelpScreen({
  email,
  supportEmail = SUPPORT_EMAIL,
  onSend,
  onBack,
  openLink = (url: string) => void Linking.openURL(url).catch(() => undefined),
  guidesUrl = helpGuidesIndexUrl({ siteUrl: configuredSiteUrl(), docsUrl: configuredDocsUrl() }),
}: {
  /** The signed-in person's email: where support replies. */
  email: string | null;
  /** Where people write for help: the operator's address (`useSupportEmail`), else the product's. */
  supportEmail?: string;
  onSend: (input: { category: SupportCategory; message: string }) => Promise<SupportRequest>;
  onBack: () => void;
  openLink?: (url: string) => void;
  /**
   * The guide index: the documentation site's `/guides/` (`EXPO_PUBLIC_DOCS_URL` or CLOUD_DOCS_URL, ADR 0013), else
   * the public website's `/help/` (`EXPO_PUBLIC_SITE_URL` or the Cloud website).
   */
  guidesUrl?: string;
}) {
  const t = useTheme();
  const i18n = useI18n();
  const [category, setCategory] = useState<SupportCategory>('question');
  const [message, setMessage] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<SupportRequest | null>(null);

  const send = async () => {
    const invalid = messageError(message);
    setError(invalid);
    setFailure(null);
    if (invalid) return;
    setBusy(true);
    try {
      const request = await onSend({ category, message: message.trim() });
      setSent(request);
      setMessage('');
      setCategory('question');
    } catch (err) {
      setFailure(sendFailure(err, supportEmail));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="help-screen">
      <View style={{ gap: t.space[1] }}>
        <BackLink
          label={i18n.t('common.back')}
          accessibilityLabel={i18n.t('common.back')}
          onPress={onBack}
          testID="help-back"
        />
        <Text variant="heading">{i18n.t('help.title')}</Text>
      </View>
      <Text muted>{i18n.t('help.intro')}</Text>

      <Card style={{ paddingVertical: 4 }}>
        <ListItem
          title={i18n.t('help.guides.title')}
          subtitle={i18n.t('help.guides.subtitle')}
          icon="book-open"
          iconColor={t.colors.info.text}
          onPress={() => openLink(guidesUrl)}
          accessibilityHint={i18n.t('help.guides.hint')}
          testID="help-guides"
        />
        <ListItem
          title={i18n.t('help.email.title')}
          subtitle={supportEmail}
          icon="mail"
          iconColor={t.colors.info.text}
          onPress={() => openLink(`mailto:${supportEmail}`)}
          accessibilityHint={i18n.t('help.email.hint')}
          last
          testID="help-email"
        />
      </Card>

      <SectionLabel>{i18n.t('help.contact.title')}</SectionLabel>
      {sent ? (
        <Banner
          tone="success"
          title={i18n.t('help.contact.sentTitle', { reference: sent.reference })}
          testID="help-sent"
        >
          {i18n.t('help.contact.sentBody', {
            replyTo: sent.reply_to,
            reference: sent.reference,
          })}
        </Banner>
      ) : null}
      <Card style={{ gap: t.space[4] }}>
        <Segmented
          label={i18n.t('help.contact.subject')}
          options={SUPPORT_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] }))}
          value={category}
          onChange={setCategory}
          testID="help-category"
        />
        <TextField
          label={i18n.t('help.contact.message')}
          value={message}
          onChangeText={(text) => {
            setMessage(text);
            if (error) setError(null);
          }}
          multiline
          maxLength={SUPPORT_MESSAGE_MAX}
          textAlignVertical="top"
          style={{ minHeight: 140 }}
          hint={i18n.t('help.contact.messageHint')}
          error={error}
          testID="help-message"
        />
        <View style={{ gap: t.space[1] }}>
          <Text muted variant="caption">
            {i18n.t('help.contact.replyTo')}
          </Text>
          <Text testID="help-reply-to">{email ?? i18n.t('help.contact.yourEmail')}</Text>
        </View>
        {failure ? (
          <Banner tone="danger" testID="help-failed">
            {failure}
          </Banner>
        ) : null}
        <Button
          label={i18n.t('help.contact.send')}
          icon="send"
          loading={busy}
          onPress={() => void send()}
          testID="help-send"
        />
      </Card>

      <SectionLabel>{i18n.t('help.lookIn.title')}</SectionLabel>
      <Card style={{ gap: t.space[2] }}>
        <Text>{i18n.t('help.lookIn.body')}</Text>
        <Text muted variant="caption">
          {i18n.t('help.lookIn.note')}
        </Text>
      </Card>
    </Screen>
  );
}
