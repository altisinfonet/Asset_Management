import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Archive, Copy, FileText, Trash2 } from 'lucide-react';
import { describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { expectNoA11yViolations } from '@/test/axe';
import { DetailCard } from './detail-card';
import { DetailColumns } from './detail-columns';
import { DetailList } from './detail-list';
import { MoreMenu, tidyMenu, type MoreMenuEntry } from './more-menu';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

const inI18n = (ui: React.ReactElement) => render(<I18nProvider locale="en">{ui}</I18nProvider>);

describe('DetailCard', () => {
  it('is a region named by its h2 heading', () => {
    render(
      <DetailCard title="Details" icon={FileText} testId="card">
        <p>body</p>
      </DetailCard>,
    );
    const region = screen.getByRole('region', { name: 'Details' });
    expect(within(region).getByRole('heading', { level: 2, name: 'Details' })).toBeVisible();
    expect(screen.getByTestId('card')).toBe(region);
  });
});

describe('DetailList', () => {
  it('leaves out a row without a value', () => {
    render(
      <DetailList
        rows={[
          { label: 'Email', value: 'sam@example.org' },
          { label: 'Phone', value: '' },
          { label: 'Job title', value: null },
          { label: 'Notes', value: undefined },
          { label: 'Seats', value: 0 },
        ]}
      />,
    );
    const terms = screen.getAllByRole('term').map((term) => term.textContent);
    expect(terms).toEqual(['Email', 'Seats']);
    expect(screen.queryByText('-')).not.toBeInTheDocument();
  });

  it('shows one muted line, with its link, when every row is empty', () => {
    render(
      <DetailList
        rows={[{ label: 'Cost', value: '' }]}
        empty="No purchase details yet."
        emptyLink={{ href: '/assets/edit?id=1', label: 'Add them' }}
        emptyTestId="empty"
      />,
    );
    expect(screen.queryByRole('term')).not.toBeInTheDocument();
    expect(screen.getByTestId('empty')).toHaveTextContent('No purchase details yet. Add them');
    expect(screen.getByRole('link', { name: 'Add them' })).toHaveAttribute(
      'href',
      '/assets/edit?id=1',
    );
  });

  it('shows nothing when every row is empty and there is no empty text', () => {
    const { container } = render(<DetailList rows={[{ label: 'Cost', value: '' }]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('MoreMenu', () => {
  const archive = vi.fn();
  const copy = vi.fn();
  const entries: MoreMenuEntry[] = [
    { id: 'copy', label: 'Copy tag', icon: Copy, onSelect: copy },
    'separator',
    { id: 'dispose', label: 'Dispose', icon: Trash2, danger: true, onSelect: () => {} },
    { id: 'archive', label: 'Archive', icon: Archive, danger: true, onSelect: archive },
  ];

  it('is not shown without items', () => {
    const { container } = inI18n(<MoreMenu entries={['separator']} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a single item as a plain button instead of a menu', async () => {
    const user = userEvent.setup();
    inI18n(<MoreMenu entries={['separator', entries[3]!, 'separator']} />);
    expect(screen.queryByRole('button', { name: 'More' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Archive' }));
    expect(archive).toHaveBeenCalledOnce();
  });

  it('keeps the menu for a single item when asked (the asset page)', () => {
    inI18n(<MoreMenu entries={[entries[0]!]} singleAsButton={false} />);
    expect(screen.getByRole('button', { name: 'More' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Copy tag' })).not.toBeInTheDocument();
  });

  it('opens from the keyboard, lists the items in order with destructive ones in red', async () => {
    const user = userEvent.setup();
    archive.mockClear();
    const { container } = inI18n(<MoreMenu entries={entries} testId="more" />);
    await expectNoA11yViolations(container);
    screen.getByTestId('more').focus();
    await user.keyboard('{Enter}');
    const menu = await screen.findByRole('menu');
    const items = within(menu).getAllByRole('menuitem');
    expect(items.map((item) => item.textContent)).toEqual(['Copy tag', 'Dispose', 'Archive']);
    expect(within(menu).getAllByRole('separator')).toHaveLength(1);
    expect(items[2]).toHaveClass('text-danger-text');
    expect(items[0]).not.toHaveClass('text-danger-text');
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(archive).toHaveBeenCalledOnce();
  });

  it('drops separators at the ends and doubled ones', () => {
    const item = entries[0]!;
    expect(tidyMenu(['separator', item, 'separator', 'separator', item, 'separator'])).toEqual([
      item,
      'separator',
      item,
    ]);
  });
});

describe('DetailColumns', () => {
  it('reads in one order: the first side cards, the main column, then the rest', () => {
    render(
      <DetailColumns
        testId="cols"
        sideBefore={1}
        main={<p>main</p>}
        side={[<p key="a">side a</p>, <p key="b">side b</p>]}
      />,
    );
    expect(
      Array.from(screen.getByTestId('cols').querySelectorAll('p')).map((p) => p.textContent),
    ).toEqual(['side a', 'main', 'side b']);
  });
});
