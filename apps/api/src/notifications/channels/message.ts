/**
 * The message of a Slack or Teams post (V1.1-3, ED-108): one model, two bodies. Every text is escaped for its app, so
 * that a record's name can neither mention a channel nor pose as a link.
 */
import {
  type Recipient,
  renderChannelLine,
  renderChannelPhrase,
  renderPush,
  type Vars,
} from '../templates.js';
import { CHANNEL_SUMMARY_MAX_LINES, type ChannelAlertType, type ChannelApp } from './catalogue.js';

export interface ChannelLine {
  text: string;
  url?: string;
}

export interface ChannelMessage {
  heading: string;
  lines: ChannelLine[];
  more?: string;
  open?: ChannelLine;
}

/** A record's name may hold line breaks, which would pose as further lines of the post. */
function line(type: ChannelAlertType, regional: Recipient, vars: Vars, url?: string): ChannelLine {
  const text = renderChannelLine(type, regional, vars)
    .replace(/[\r\n\u2028\u2029\t]+/g, ' ')
    .trim();
  return url === undefined ? { text } : { text, url };
}

export function alertMessage(
  type: ChannelAlertType,
  regional: Recipient,
  vars: Vars,
  url: string | undefined,
): ChannelMessage {
  return {
    heading: renderPush(type, regional).title,
    lines: [line(type, regional, vars, url)],
  };
}

export function summaryMessage(
  regional: Recipient,
  items: ReadonlyArray<{ type: ChannelAlertType; vars: Vars; url?: string }>,
): ChannelMessage {
  const rest = items.length - CHANNEL_SUMMARY_MAX_LINES;
  return {
    heading: renderChannelPhrase(regional, 'channel.summary.title', items.length),
    lines: items
      .slice(0, CHANNEL_SUMMARY_MAX_LINES)
      .map((i) => line(i.type, regional, i.vars, i.url)),
    ...(rest > 0 ? { more: renderChannelPhrase(regional, 'channel.summary.more', rest) } : {}),
  };
}

export function testMessage(regional: Recipient, appUrl: string): ChannelMessage {
  return {
    heading: renderChannelPhrase(regional, 'channel.test'),
    lines: [],
    open: { text: renderChannelPhrase(regional, 'channel.open'), url: appUrl },
  };
}

/**
 * Slack's three control characters (without `<` there is no mention and no `<url|text>` link), then a zero-width
 * space after each formatting mark: Slack has no escape for those, and a name must not turn bold, italic or code.
 * For texts only, never an address.
 */
export function escapeSlack(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/[*_~`]/g, '$&\u200B');
}

/** The Markdown of an Adaptive Card's `TextBlock`. */
export function escapeTeams(text: string): string {
  return text.replace(/[\\*_[\]()~`#>-]/g, '\\$&').replace(/</g, '&lt;');
}

const percent = (c: string) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`;

function slackLine({ text, url }: ChannelLine): string {
  const label = escapeSlack(text);
  // `|` and `>` would end the address inside `<url|text>`
  return url === undefined ? label : `<${url.replace(/[<>|]/g, percent)}|${label}>`;
}

function teamsLine({ text, url }: ChannelLine): string {
  const label = escapeTeams(text);
  // brackets would end the address inside `[text](url)`
  return url === undefined ? label : `[${label}](${url.replace(/[<>()]/g, percent)})`;
}

function slackBody(m: ChannelMessage): object {
  const texts = [
    m.heading,
    ...m.lines.map((l) => l.text),
    ...(m.more === undefined ? [] : [m.more]),
    ...(m.open === undefined ? [] : [m.open.text]),
  ];
  // one block per line: a section holds at most 3000 characters
  const sections = [
    `*${escapeSlack(m.heading)}*`,
    ...m.lines.map(slackLine),
    ...(m.more === undefined ? [] : [escapeSlack(m.more)]),
    ...(m.open === undefined ? [] : [slackLine(m.open)]),
  ];
  return {
    // what a notification shows
    text: escapeSlack(texts.join('\n')),
    blocks: sections.map((text) => ({
      type: 'section',
      // verbatim: Slack makes no link or mention of its own out of a name
      text: { type: 'mrkdwn', text, verbatim: true },
    })),
  };
}

function teamsBody(m: ChannelMessage): object {
  const block = (text: string) => ({ type: 'TextBlock', text, wrap: true });
  return {
    type: 'message',
    attachments: [
      {
        contentType: 'application/vnd.microsoft.card.adaptive',
        contentUrl: null,
        content: {
          $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
          type: 'AdaptiveCard',
          version: '1.4',
          body: [
            { ...block(escapeTeams(m.heading)), weight: 'Bolder' },
            ...m.lines.map((l) => block(teamsLine(l))),
            ...(m.more === undefined ? [] : [block(escapeTeams(m.more))]),
            ...(m.open === undefined ? [] : [block(teamsLine(m.open))]),
          ],
        },
      },
    ],
  };
}

/** The JSON that is posted to the channel's link. */
export function bodyFor(app: ChannelApp, m: ChannelMessage): string {
  return JSON.stringify(app === 'slack' ? slackBody(m) : teamsBody(m));
}
