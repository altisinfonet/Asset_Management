import { MOCK_ACCOUNTS } from '../src/mocks/fixtures';
import { expect, gotoApp, test } from './fixtures';
import { wedge } from './m2-helpers';
import {
  api,
  heldAssets,
  loadApp,
  openStocktake,
  ROOM_101,
  ROOM_204,
  scan,
  shelfTags,
  startStocktake,
  todayText,
} from './stocktake-helpers';

/**
 * Web stocktakes (M3-STK-03, WEB-18) against the mock API: a stocktake of a room started from the
 * list, counted by typing, by a scanner and by hand, settled with per-item and bulk choices and
 * finished; cancelled; its variance exported; and the role rules (a Viewer has no entry, an Auditor
 * cannot mark lost or move). Then the page on a 375 px phone.
 */
test.describe('stocktakes', () => {
  test('starts a stocktake of a room, counts it and finishes with mark lost and move', async ({
    page,
  }) => {
    await loadApp(page);
    const tags = await shelfTags(page, ROOM_101);
    const [stray] = await shelfTags(page, ROOM_204, 1);

    // the sidebar entry, then New stocktake
    await page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Stocktakes' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Stocktakes' })).toBeVisible();
    await page.getByRole('button', { name: 'New stocktake' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'New stocktake' });
    await dialog.getByRole('combobox', { name: 'Place' }).fill('Room 101');
    await page.getByRole('option', { name: /^Room 101/ }).click();
    await dialog.getByLabel('Name').fill('Room 101 e2e');
    await dialog.getByRole('button', { name: 'Start stocktake' }).click();
    await expect(page).toHaveURL(/\/stocktakes\/view\/?\?id=/);
    await expect(page.getByRole('heading', { level: 1, name: 'Room 101 e2e' })).toBeVisible();
    await expect(page.getByText('Room 101 and everything in it')).toBeVisible();

    // typed: found; scanner burst: found; another room: unexpected; nonsense: unknown
    const field = page.getByRole('textbox', { name: 'Scan or type tag to confirm' });
    const result = page.getByTestId('stocktake-scan-result');
    await field.fill(tags[0]!);
    await field.press('Enter');
    await expect(result).toContainText(`Found ${tags[0]}`);
    await expect(field).toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await wedge(page, tags[1]!);
    await expect(result).toContainText(`Found ${tags[1]}`);
    await field.fill(stray!);
    await field.press('Enter');
    await expect(result).toContainText(`Not expected here: ${stray}`);
    await expect(result).toContainText('registered at Room 204');
    await field.fill('NOT-A-TAG-42');
    await field.press('Enter');
    await expect(result).toContainText('Unknown code: NOT-A-TAG-42');
    await expect(page.getByTestId('stocktake-counts')).toContainText('Found 2');
    await expect(page.getByRole('tab', { name: /Unexpected/ })).toContainText('1');

    // by hand: one missing, one found then taken back
    await page.getByRole('button', { name: `Mark ${tags[2]} missing` }).click();
    await expect(page.getByTestId('stocktake-counts')).toContainText('Missing 1');
    await page.getByRole('button', { name: `Mark ${tags[3]} found` }).click();
    await expect(page.getByTestId('stocktake-counts')).toContainText('Found 3');
    await page.getByRole('button', { name: `Undo the count of ${tags[3]}` }).click();
    await expect(page.getByTestId('stocktake-counts')).toContainText('Found 2');

    // what needs attention: the stray moved here, two not counted marked lost in bulk
    await page.getByRole('tab', { name: /Needs attention/ }).click();
    await expect(page).toHaveURL(/tab=variance/);
    await page.getByRole('combobox', { name: `When finishing, ${stray}` }).click();
    await page.getByRole('option', { name: 'Move here' }).click();
    await page.getByRole('checkbox', { name: `Select row ${tags[2]}` }).check();
    await page.getByRole('checkbox', { name: `Select row ${tags[3]}` }).check();
    await page.getByRole('button', { name: 'Mark lost', exact: true }).click();
    await expect(page.getByText('2 items set.', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Finish stocktake...' }).click();
    const finish = page.getByRole('dialog', { name: 'Finish Room 101 e2e' });
    await expect(finish.getByTestId('finish-plan')).toContainText('mark 2 lost, move 1');
    await finish.getByLabel('Note').fill('Counted by e2e');
    await finish.getByRole('button', { name: 'Complete stocktake' }).click();
    await expect(finish.getByTestId('finish-result')).toContainText('3 applied, 0 failed');
    await finish.getByRole('button', { name: 'Close' }).last().click();

    await expect(page.getByTestId('stocktake-resolutions')).toContainText('2 marked lost, 1 moved');
    await expect(page.getByRole('textbox', { name: 'Scan or type tag to confirm' })).toHaveCount(0);
    await expect(page.getByText('Completed', { exact: true }).first()).toBeVisible();

    // the moved asset says so in its history, opened from the stocktake
    await page.getByRole('link', { name: `Open the history of ${stray}` }).click();
    await expect(page).toHaveURL(/tab=history/);
    await expect(page.getByText(/Moved from Room 204 to Room 101/).first()).toBeVisible();

    // the list shows it as completed
    await page.goto('/stocktakes');
    await page.getByRole('tab', { name: 'Completed' }).click();
    await expect(page.getByRole('row', { name: /Room 101 e2e/ })).toContainText('Completed');
  });

  test('cancels a stocktake after a confirmation, without changing assets', async ({ page }) => {
    await loadApp(page);
    const s = await startStocktake(page, 'Cancel me');
    await openStocktake(page, s.id);
    await page.getByRole('button', { name: 'Cancel stocktake' }).click();
    const dialog = page.getByRole('dialog', { name: 'Cancel Cancel me?' });
    await dialog.getByLabel('Reason (optional)').fill('Wrong room');
    await dialog.getByRole('button', { name: 'Cancel stocktake' }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText('Note: Wrong room')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Finish stocktake...' })).toHaveCount(0);
    await page.goto('/stocktakes');
    await page.getByRole('tab', { name: 'Cancelled' }).click();
    await expect(page.getByRole('row', { name: /Cancel me/ })).toContainText('Cancelled');
  });

  test('exports the variance as a CSV file', async ({ page }) => {
    await loadApp(page);
    const s = await startStocktake(page, 'Export me');
    await scan(page, s.id, 'UNKNOWN-CSV-1');
    await openStocktake(page, s.id);
    await page.getByRole('button', { name: 'Export variance (CSV)' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export to CSV' });
    const download = dialog.getByRole('link', { name: 'Download CSV' });
    await expect(download).toBeVisible({ timeout: 15_000 });
    const href = await download.getAttribute('href');
    const csv = await page.evaluate(async (url) => (await fetch(url!)).text(), href);
    expect(csv).toContain('asset_tag,asset_name,code,expected,result');
    expect(csv).toContain('UNKNOWN-CSV-1');
  });
});

test.describe('checked out, found here (ED-54)', () => {
  test('shows the holder and Overdue, offers Check in here (never Move) and checks the asset in', async ({
    page,
  }) => {
    await loadApp(page);
    const held = await heldAssets(page, ROOM_101);
    const late = held.find((a) => (a.current_assignment.expected_return ?? '9') < todayText())!;
    const s = await startStocktake(page, 'Checked out e2e');
    await openStocktake(page, s.id);

    // typed at the scan field: checked out, not "registered elsewhere"
    const field = page.getByRole('textbox', { name: 'Scan or type tag to confirm' });
    await field.fill(late.asset_tag);
    await field.press('Enter');
    const result = page.getByTestId('stocktake-scan-result');
    await expect(result).toContainText(`Checked out, found here: ${late.asset_tag}`);
    await expect(result).toContainText(`checked out to ${late.current_assignment.target_name}`);

    const tab = page.getByRole('tab', { name: /Checked out, found here/ });
    await expect(tab).toContainText('1');
    await tab.click();
    await expect(page).toHaveURL(/tab=checked_out/);
    const row = page.getByRole('row', { name: new RegExp(late.asset_tag) });
    await expect(row).toContainText(`Checked out to ${late.current_assignment.target_name}`);
    await expect(row.getByText('Overdue')).toBeVisible();
    await expect(row).toContainText('Room 101');
    // it needs attention too
    await page.getByRole('tab', { name: /Needs attention/ }).click();
    await expect(page.getByRole('row', { name: new RegExp(late.asset_tag) })).toContainText(
      'Checked out to',
    );
    await tab.click();

    await page.getByRole('combobox', { name: `When finishing, ${late.asset_tag}` }).click();
    await expect(page.getByRole('option', { name: 'Check in here' })).toBeVisible();
    await expect(page.getByRole('option', { name: /Move here/ })).toHaveCount(0);
    await expect(page.getByRole('option', { name: /Mark lost/ })).toHaveCount(0);
    await page.getByRole('option', { name: 'Check in here' }).click();

    await page.getByRole('button', { name: 'Finish stocktake...' }).click();
    const finish = page.getByRole('dialog', { name: 'Finish Checked out e2e' });
    await expect(finish.getByTestId('finish-plan')).toContainText('move 0, check in 1');
    await expect(finish).toContainText('ignored unless you choose Check in here');
    await finish.getByRole('button', { name: 'Complete stocktake' }).click();
    await expect(finish.getByTestId('finish-result')).toContainText('1 applied, 0 failed');
    await finish.getByRole('button', { name: 'Close' }).last().click();
    await expect(page.getByTestId('stocktake-resolutions')).toContainText('1 checked in');

    // checked in now: it reads as registered here on the Unexpected tab, with what was done
    await page.getByRole('tab', { name: /^Unexpected/ }).click();
    const done = page.getByRole('row', { name: new RegExp(late.asset_tag) });
    await expect(done).toContainText('Checked in here');
    await expect(done).toContainText('done');
    const asset = await api<{ data: Array<{ current_assignment: unknown; location_id: string }> }>(
      page,
      'GET',
      `/v1/assets?tag=${encodeURIComponent(late.asset_tag)}`,
    );
    expect(asset.json.data[0]).toMatchObject({ current_assignment: null, location_id: ROOM_101 });
    await done.getByRole('link', { name: `Open the history of ${late.asset_tag}` }).click();
    await expect(page.getByText(/Checked in from/).first()).toBeVisible();
  });

  test('flags an item for review and clears the flag from the web', async ({ page }) => {
    await loadApp(page);
    const [tag] = await shelfTags(page, ROOM_101, 1);
    const s = await startStocktake(page, 'Flag e2e');
    await openStocktake(page, s.id);
    await page.getByRole('button', { name: `Flag ${tag} for review` }).click();
    await expect(page.getByRole('button', { name: `Unflag ${tag}` })).toBeVisible();
    const flaggedTab = page.getByRole('tab', { name: /Flagged/ });
    await expect(flaggedTab).toContainText('1');
    await flaggedTab.click();
    await expect(page).toHaveURL(/tab=flagged/);
    const row = page.getByRole('row', { name: new RegExp(tag!) });
    await expect(row).toContainText('Flagged');
    await page.getByRole('button', { name: `Unflag ${tag}` }).click();
    await expect(page.getByRole('row', { name: new RegExp(tag!) })).toHaveCount(0);
    await expect(flaggedTab).toContainText('0');
  });
});

test.describe('stocktakes and roles', () => {
  test.describe('a viewer', () => {
    test.use({ session: MOCK_ACCOUNTS.viewer });
    test('has no Stocktakes entry and is refused the page', async ({ page }) => {
      await gotoApp(page, '/');
      const nav = page.getByRole('navigation', { name: 'Primary' });
      await expect(nav.getByRole('link', { name: 'Assets' })).toBeVisible();
      await expect(nav.getByRole('link', { name: 'Stocktakes' })).toHaveCount(0);
      await page.goto('/stocktakes');
      await expect(page.getByTestId('access-denied')).toBeVisible();
    });
  });

  test.describe('an auditor', () => {
    test.use({ session: MOCK_ACCOUNTS.auditor });
    test('counts and completes with Ignore, but cannot mark lost or move', async ({ page }) => {
      await loadApp(page);
      const s = await startStocktake(page, 'Auditor count');
      const [stray] = await shelfTags(page, ROOM_204, 1);
      await scan(page, s.id, stray!);
      await openStocktake(page, s.id, 'unexpected');
      await expect(page.getByText(/You can finish with Ignore only/).first()).toBeVisible();
      // M5-RPT (ED-72): auditors export (export:run)
      await expect(page.getByRole('button', { name: 'Export variance (CSV)' })).toBeVisible();
      await page.getByRole('combobox', { name: `When finishing, ${stray}` }).click();
      await expect(
        page.getByRole('option', { name: 'Move here (needs asset editing)' }),
      ).toHaveAttribute('aria-disabled', 'true');
      await page.keyboard.press('Escape');
      await page.getByRole('checkbox', { name: `Select row ${stray}` }).check();
      await expect(page.getByRole('button', { name: 'Mark lost', exact: true })).toBeDisabled();
      await expect(page.getByRole('button', { name: 'Move here', exact: true })).toBeDisabled();

      await page.getByRole('button', { name: 'Finish stocktake...' }).click();
      const finish = page.getByRole('dialog', { name: 'Finish Auditor count' });
      await expect(finish.getByTestId('finish-plan')).toContainText('mark 0 lost, move 0');
      await finish.getByRole('button', { name: 'Complete stocktake' }).click();
      await expect(finish.getByTestId('finish-result')).toContainText('0 applied, 0 failed');
      // the asset stayed where it is registered
      const asset = await api<{ data: Array<{ location_id: string }> }>(
        page,
        'GET',
        `/v1/assets?tag=${encodeURIComponent(stray!)}`,
      );
      expect(asset.json.data[0]!.location_id).toBe(ROOM_204);
    });

    test('sees Check in here off with the reason for a checked-out asset found here', async ({
      page,
    }) => {
      await loadApp(page);
      const s = await startStocktake(page, 'Auditor check in');
      const [held] = await heldAssets(page, ROOM_101);
      await scan(page, s.id, held!.asset_tag);
      await openStocktake(page, s.id, 'checked_out');
      await expect(page.getByText(/checking them in here needs check-in permission/)).toBeVisible();
      await page.getByRole('combobox', { name: `When finishing, ${held!.asset_tag}` }).click();
      await expect(
        page.getByRole('option', { name: 'Check in here (needs check-in permission)' }),
      ).toHaveAttribute('aria-disabled', 'true');
      await expect(page.getByRole('option', { name: /Move here/ })).toHaveCount(0);
      await page.keyboard.press('Escape');
      await page.getByRole('checkbox', { name: `Select row ${held!.asset_tag}` }).check();
      await expect(page.getByRole('button', { name: 'Check in here', exact: true })).toBeDisabled();
    });
  });
});

test.describe('stocktakes on a phone (375 px)', () => {
  test.use({ viewport: { width: 375, height: 800 } });
  test('the list and a stocktake fit the screen, scanning works', async ({ page }) => {
    await loadApp(page);
    const s = await startStocktake(page, 'Phone count');
    const [tag] = await shelfTags(page, ROOM_101, 1);
    await page.goto('/stocktakes');
    await expect(page.getByRole('row', { name: /Phone count/ })).toBeVisible();
    const overflow = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
    expect(await overflow()).toBeLessThanOrEqual(0);
    await openStocktake(page, s.id);
    const field = page.getByRole('textbox', { name: 'Scan or type tag to confirm' });
    await field.fill(tag!);
    await field.press('Enter');
    await expect(page.getByTestId('stocktake-scan-result')).toContainText(`Found ${tag}`);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'Finish stocktake...' }).click();
    const box = (await page.getByRole('dialog').first().boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(375);
  });
});
