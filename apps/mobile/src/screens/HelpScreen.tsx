import {
  SUPPORT_CATEGORIES,
  SUPPORT_EMAIL,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_MESSAGE_MIN,
  guidesIndexUrl,
  type SupportCategory,
} from '@assettracker/schemas';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { configuredSiteUrl } from '@/lib/config';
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

export const CATEGORY_LABELS: Record<SupportCategory, string> = {
  question: 'Question',
  problem: 'Something is not working',
  billing: 'Billing',
  other: 'Other',
};

/** What the form says about a message before it is sent (null: fine). */
export function messageError(message: string): string | null {
  const length = message.trim().length;
  if (length === 0) return 'Write your message.';
  if (length < SUPPORT_MESSAGE_MIN)
    return `Write at least ${SUPPORT_MESSAGE_MIN} characters, so we can help.`;
  if (length > SUPPORT_MESSAGE_MAX)
    return `Keep it under ${SUPPORT_MESSAGE_MAX} characters (now ${length}).`;
  return null;
}

/** The words for a message that was not sent. */
export function sendFailure(err: unknown): string {
  if (isOffline(err)) return 'Could not reach the server. Check the connection and send again.';
  const problem = problemOf(err);
  if (problem?.status === 429)
    return `You have sent several messages in the last hour. Try again later, or email us at ${SUPPORT_EMAIL}.`;
  if (problem?.status === 422)
    return problem.detail ?? 'The message was refused. Check it and send again.';
  return `Your message was not sent. Try again, or email us at ${SUPPORT_EMAIL}.`;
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
  onSend,
  onBack,
  openLink = (url: string) => void Linking.openURL(url).catch(() => undefined),
  guidesUrl = guidesIndexUrl(configuredSiteUrl()),
}: {
  /** The signed-in person's email: where support replies. */
  email: string | null;
  onSend: (input: { category: SupportCategory; message: string }) => Promise<SupportRequest>;
  onBack: () => void;
  openLink?: (url: string) => void;
  /** The guide index on the public website (`EXPO_PUBLIC_SITE_URL` or the Cloud website, `/help/`). */
  guidesUrl?: string;
}) {
  const t = useTheme();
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
      setFailure(sendFailure(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen testID="help-screen">
      <View style={{ gap: t.space[1] }}>
        <BackLink label="Back" accessibilityLabel="Back" onPress={onBack} testID="help-back" />
        <Text variant="heading">Help and support</Text>
      </View>
      <Text muted>
        Questions, something that does not work, or billing: write to the Asset Tracker team. We
        reply by email.
      </Text>

      <Card style={{ paddingVertical: 4 }}>
        <ListItem
          title="Guides"
          subtitle="Step-by-step help on our website"
          icon="book-open"
          iconColor={t.colors.info.text}
          onPress={() => openLink(guidesUrl)}
          accessibilityHint="Opens the guides in your browser"
          testID="help-guides"
        />
        <ListItem
          title="Email support"
          subtitle={SUPPORT_EMAIL}
          icon="mail"
          iconColor={t.colors.info.text}
          onPress={() => openLink(`mailto:${SUPPORT_EMAIL}`)}
          accessibilityHint="Opens your email app"
          last
          testID="help-email"
        />
      </Card>

      <SectionLabel>Contact support</SectionLabel>
      {sent ? (
        <Banner tone="success" title={`Sent: ${sent.reference}`} testID="help-sent">
          {`We reply by email to ${sent.reply_to}. Mention ${sent.reference} if you write to us about it again.`}
        </Banner>
      ) : null}
      <Card style={{ gap: t.space[4] }}>
        <Segmented
          label="Subject"
          options={SUPPORT_CATEGORIES.map((value) => ({ value, label: CATEGORY_LABELS[value] }))}
          value={category}
          onChange={setCategory}
          testID="help-category"
        />
        <TextField
          label="Message"
          value={message}
          onChangeText={(text) => {
            setMessage(text);
            if (error) setError(null);
          }}
          multiline
          maxLength={SUPPORT_MESSAGE_MAX}
          textAlignVertical="top"
          style={{ minHeight: 140 }}
          hint="What you need, in your own words. Never send passwords or keys."
          error={error}
          testID="help-message"
        />
        <View style={{ gap: t.space[1] }}>
          <Text muted variant="caption">
            You may reply to
          </Text>
          <Text testID="help-reply-to">{email ?? 'Your email address'}</Text>
        </View>
        {failure ? (
          <Banner tone="danger" testID="help-failed">
            {failure}
          </Banner>
        ) : null}
        <Button
          label="Send"
          icon="send"
          loading={busy}
          onPress={() => void send()}
          testID="help-send"
        />
      </Card>

      <SectionLabel>If we need to look into your data</SectionLabel>
      <Card style={{ gap: t.space[2] }}>
        <Text>
          To look into a problem, support may ask an Administrator of your organisation to grant
          support access, in the web app under Settings &gt; Support access. Nobody from our side
          can look in without it, and it ends by itself.
        </Text>
        <Text muted variant="caption">
          Support looks in through the web app only. The phone app has no support mode.
        </Text>
      </Card>
    </Screen>
  );
}
