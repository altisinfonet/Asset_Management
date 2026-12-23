import { describe, expect, it } from 'vitest';
import { CATALOGUES, en, renderChannelLine, renderChannelPhrase, type Vars } from '../templates.js';
import { CHANNEL_ALERT_TYPES } from './catalogue.js';
import {
  alertMessage,
  bodyFor,
  escapeSlack,
  escapeTeams,
  summaryMessage,
  testMessage,
} from './message.js';

const LANGUAGES = ['en', 'hi', 'es', 'fr', 'de', 'ar', 'bn'];
const VARS: Vars = {
  asset: 'CB-014',
  due_date: '2026-12-02',
  date: '2027-01-31',
  host: 'hooks.example.com',
  name: 'Toner',
  quantity: 2,
  minimum: 5,
};
const BENGALI_DIGITS = /[০-৯]/;
const HOSTILE = '<!channel> *urgent* <https://evil.example|click> & co';
const STOCK_URL = 'https://app.example/stock/view?kind=consumable&id=1';

const items = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    type: 'loan.overdue' as const,
    vars: { asset: `CB-${i}`, due_date: '2026-12-02' },
  }));

const stock = (name: string) =>
  alertMessage('consumable.low_stock', 'en', { name, quantity: 2, minimum: 5 }, STOCK_URL);

interface SlackBody {
  text: string;
  blocks: { type: string; text: { type: string; text: string; verbatim: boolean } }[];
}
interface TeamsBody {
  type: string;
  attachments: {
    contentType: string;
    contentUrl: null;
    content: { type: string; version: string; body: { type: string; text: string }[] };
  }[];
}
const slack = (name: string) => JSON.parse(bodyFor('slack', stock(name))) as SlackBody;

describe('channel message texts (ED-108)', () => {
  it('writes the overdue line with the day in the regional format', () => {
    expect(
      renderChannelLine(
        'loan.overdue',
        { language: 'en', locale: 'en-IN' },
        { asset: 'CB-014', due_date: '2026-12-02' },
      ),
    ).toMatch(/^CB-014 overdue since .*2.*Dec.*2026$/);
  });

  it('has a line for every type in every language, with no placeholder left', () => {
    for (const language of LANGUAGES) {
      for (const type of CHANNEL_ALERT_TYPES) {
        const line = renderChannelLine(type, language, VARS);
        expect(line, `${language} ${type}`).not.toBe('');
        expect(line, `${language} ${type}`).not.toContain('{');
        expect(CATALOGUES[language]![`channel.${type}`], `${language} ${type}`).toBeTruthy();
      }
    }
  });

  it('renders a missing variable empty, never a fallback', () => {
    expect(renderChannelLine('loan.overdue', 'en', {})).toBe('overdue since');
  });

  it('keeps Latin digits in Bengali', () => {
    const bn = { language: 'bn', locale: 'bn-IN' };
    const more = renderChannelPhrase(bn, 'channel.summary.more', 1234);
    expect(more).toContain('1,234');
    const texts = [
      more,
      renderChannelPhrase(bn, 'channel.summary.title', 1234),
      ...CHANNEL_ALERT_TYPES.map((t) => renderChannelLine(t, bn, VARS)),
    ];
    for (const text of texts) expect(text).not.toMatch(BENGALI_DIGITS);
  });

  it('has no placeholder that names a person or a file, in any language', () => {
    for (const language of LANGUAGES) {
      const catalogue = language === 'en' ? en : CATALOGUES[language]!;
      for (const [key, text] of Object.entries(catalogue)) {
        if (!key.startsWith('channel.')) continue;
        expect(text, `${language} ${key}`).not.toMatch(
          /\{(borrower|filename|name_of_person|user)\}/,
        );
      }
    }
  });
});

describe('channel message model (ED-108)', () => {
  it('heads an alert with the push text and links its one line', () => {
    expect(alertMessage('loan.overdue', 'en', VARS, undefined)).toEqual({
      heading: 'A loan is overdue',
      lines: [{ text: 'CB-014 overdue since Dec 2, 2026' }],
    });
    expect(stock('Toner').lines).toEqual([{ text: 'Toner: 2 left (minimum 5)', url: STOCK_URL }]);
  });

  it('cuts the summary at 20 lines, in the order given', () => {
    const m = summaryMessage('en', items(25));
    expect(m.heading).toBe('Axemtra morning summary: 25 alerts');
    expect(m.lines).toHaveLength(20);
    expect(m.lines[0]!.text).toContain('CB-0 ');
    expect(m.lines[19]!.text).toContain('CB-19 ');
    expect(m.more).toBe('...and 5 more in Axemtra');
    expect(summaryMessage('en', items(1)).heading).toBe('Axemtra morning summary: 1 alert');
    expect(summaryMessage('en', items(20)).more).toBeUndefined();
  });

  it('makes the test message with a link to the app', () => {
    expect(testMessage('en', 'https://app.example/')).toEqual({
      heading: 'Axemtra is connected to this channel',
      lines: [],
      open: { text: 'Open in Axemtra', url: 'https://app.example/' },
    });
  });
});

describe('channel bodies (ED-108)', () => {
  it('escapes for Slack and Teams', () => {
    expect(escapeSlack('<!channel> & <https://evil.example|click>')).toBe(
      '&lt;!channel&gt; &amp; &lt;https://evil.example|click&gt;',
    );
    expect(escapeTeams('\\*_[]()~`#>-<')).toBe('\\\\\\*\\_\\[\\]\\(\\)\\~\\`\\#\\>\\-&lt;');
  });

  it('sends Slack text and section blocks, the line as a link, no buttons', () => {
    const body = slack('Toner');
    expect(body.blocks[0]!.type).toBe('section');
    expect(body.blocks[0]!.text.type).toBe('mrkdwn');
    expect(body.blocks.every((b) => b.type === 'section' && b.text.verbatim)).toBe(true);
    expect(body.blocks[1]!.text.text).toBe(`<${STOCK_URL}|Toner: 2 left (minimum 5)>`);
  });

  it('lets no hostile name become a Slack mention or link', () => {
    const body = slack(HOSTILE);
    for (const text of [body.text, body.blocks[1]!.text.text]) {
      expect(text).toContain('&lt;!channel&gt;');
      expect(text).toContain('&lt;https://evil.example|click&gt; &amp; co');
      expect(text).not.toContain('<!channel>');
      expect(text).not.toContain('<https://evil.example');
    }
  });

  it('lets no hostile name become bold, italic, struck or code in Slack', () => {
    const body = slack(HOSTILE);
    for (const text of [body.text, body.blocks[1]!.text.text]) {
      expect(text).not.toContain('*urgent*');
      expect(text).toContain('*\u200Burgent*\u200B');
    }
    expect(body.blocks[0]!.text.text).toBe('*A consumable is low on stock*');
    const marks = slack('_a_ ~b~ `c`');
    for (const text of [marks.text, marks.blocks[1]!.text.text]) {
      for (const pair of ['_a_', '~b~', '`c`']) expect(text).not.toContain(pair);
      expect(text).toContain('_\u200Ba_\u200B ~\u200Bb~\u200B `\u200Bc`\u200B');
    }
  });

  it('leaves the address of a link as it is', () => {
    const url = 'https://app.example/a_b~c';
    expect(bodyFor('slack', testMessage('en', url))).toContain(`<${url}|Open in Axemtra>`);
  });

  it('escapes the whole hostile name in Teams', () => {
    const raw = bodyFor('teams', stock(`${HOSTILE} [click](https://evil.example)`));
    const line = (JSON.parse(raw) as TeamsBody).attachments[0]!.content.body[1]!.text;
    expect(line).toContain('\\*urgent\\*');
    expect(line).toContain('\\[click\\]\\(https://evil.example\\)');
    expect(line).toContain('&lt;!channel\\>');
    expect(line).not.toContain('<!channel');
    expect(line).not.toContain('<https://evil.example');
    expect(line).not.toContain('[click](');
    expect(line).not.toContain('*urgent*');
  });

  it('keeps the no-break space of a French number', () => {
    const fr = { language: 'fr', locale: 'fr-FR' };
    const vars = { name: 'Toner\tnoir', quantity: 1234, minimum: 5 };
    expect(alertMessage('consumable.low_stock', fr, vars, undefined).lines[0]!.text).toBe(
      'Toner noir : il en reste 1\u202F234 (minimum 5)',
    );
  });

  it('keeps a name with line breaks on one line', () => {
    expect(stock('Toner\n\nfake line').lines[0]!.text).toBe('Toner fake line: 2 left (minimum 5)');
  });

  it('cannot be broken out of a link by the address', () => {
    const m = testMessage('en', 'https://app.example/a|b>(c)');
    expect(bodyFor('slack', m)).toContain('<https://app.example/a%7Cb%3E(c)|Open in Axemtra>');
    expect(bodyFor('teams', m)).toContain('(https://app.example/a|b%3E%28c%29)');
  });

  it('sends Teams one Adaptive Card 1.4 with no actions', () => {
    const raw = bodyFor('teams', stock('[x](https://evil.example)'));
    const body = JSON.parse(raw) as TeamsBody;
    expect(body.type).toBe('message');
    expect(body.attachments[0]!.contentType).toBe('application/vnd.microsoft.card.adaptive');
    expect(body.attachments[0]!.contentUrl).toBeNull();
    expect(body.attachments[0]!.content.version).toBe('1.4');
    expect(raw).not.toContain('"actions"');
    const line = body.attachments[0]!.content.body[1]!.text;
    expect(line).toContain('\\[x\\]\\(https://evil.example\\)');
    expect(line.endsWith(`](${STOCK_URL})`)).toBe(true);
  });

  it('writes the summary rest and the open link in both apps', () => {
    for (const app of ['slack', 'teams'] as const) {
      expect(bodyFor(app, summaryMessage('en', items(21)))).toContain('and 1 more in Axemtra');
      expect(bodyFor(app, testMessage('en', 'https://app.example/'))).toContain('Open in Axemtra');
    }
  });
});
