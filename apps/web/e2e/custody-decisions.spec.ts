import { expect, test } from './fixtures';
import { pick, readyAsset } from './m2-helpers';
import { api } from './w3-helpers';

/**
 * The founder's decisions of 2026-12-07 on the custody, inventory and data-integrity findings of the
 * external test report (ED-67 amendment): an open repair warns in the check-out dialog and never
 * blocks (AT-014), a repair can be edited and deleted (AT-029), a consumable with stock on hand is not
 * archived (AT-034). AT-036 (the import default for unknown locations) is in imports.spec.ts.
 */
test.describe('custody decisions of 2026-12-07', () => {
  test('the check-out dialog warns about an open repair, links to it, and still checks out (AT-014)', async ({
    page,
  }) => {
    const asset = await readyAsset(page);
    const repair = await api<{ id: string }>(page, 'POST', '/v1/repairs', {
      asset_id: asset.id,
      title: 'Sticky keyboard',
    });
    expect(repair.status).toBe(201);
    await page.goto(`/assets/view?id=${asset.id}`);
    await page.getByRole('button', { name: 'Check out', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: `Check out ${asset.asset_tag}` });
    const warning = dialog.getByTestId('custody-open-repair');
    await expect(warning).toContainText('This asset has an open repair (logged');
    await expect(warning).toContainText('Sticky keyboard). Check it out anyway?');
    await expect(warning.getByRole('link', { name: 'Open the repair' })).toHaveAttribute(
      'href',
      // the static export's trailing slash
      new RegExp(String.raw`^/repairs/?\?id=` + repair.json.id + '$'),
    );
    await pick(page, dialog.getByRole('combobox', { name: /Person/ }), 'Maria', /Maria Reyes/);
    await dialog.getByRole('button', { name: 'Check out', exact: true }).click();
    await expect(
      page.getByText(`${asset.asset_tag} checked out to Maria Reyes.`).first(),
    ).toBeVisible();
  });

  test('a closed repair is edited and deleted from its drawer (AT-029)', async ({ page }) => {
    await page.goto('/repairs');
    await page.getByRole('tab', { name: /Closed/ }).click();
    await page.getByRole('button', { name: 'Open repair Replace screen' }).click();
    const drawer = page.getByRole('dialog', { name: 'Replace screen' });
    await drawer.getByRole('button', { name: 'Edit' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit repair "Replace screen"' });
    await edit.getByRole('textbox', { name: /^Final cost/ }).fill('99.00');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByText('Repair saved.').first()).toBeVisible();
    await expect(drawer).toContainText('$99.00');

    await drawer.getByRole('button', { name: 'Delete' }).click();
    const confirm = page.getByRole('dialog', { name: 'Delete repair "Replace screen"?' });
    await confirm.getByRole('button', { name: 'Delete repair' }).click();
    await expect(page.getByText('Repair deleted.').first()).toBeVisible();
    await expect(page.getByRole('row', { name: /Replace screen/ })).toHaveCount(0);
  });

  test('a closed repair takes the late invoice and keeps its files (ED-67 amendment 2026-12-08)', async ({
    page,
  }) => {
    await page.goto('/repairs');
    await page.getByRole('tab', { name: /Closed/ }).click();
    await page.getByRole('button', { name: 'Open repair Replace screen' }).click();
    const drawer = page.getByRole('dialog', { name: 'Replace screen' });
    const files = drawer.getByRole('region', { name: 'Quotes, receipts and photos' });
    await expect(
      files.getByText('Files added now are kept with the closed repair; they cannot be removed.'),
    ).toBeVisible();
    await files.locator('input[type=file]').setInputFiles({
      name: 'final-invoice.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n%%EOF\n'),
    });
    const list = files.getByRole('list', { name: 'Attached files' });
    await expect(list).toContainText('final-invoice.pdf');
    await expect(files.getByRole('button', { name: /^Delete/ })).toHaveCount(0);
    // the API keeps it whatever the screen offers
    const [row] = (
      await api<{ data: { id: string; entity_id: string }[] }>(
        page,
        'GET',
        `/v1/attachments?entity_type=maintenance_record&entity_id=${new URL(page.url()).searchParams.get('id')}`,
      )
    ).json.data;
    const refused = await api<{ detail: string }>(page, 'DELETE', `/v1/attachments/${row!.id}`);
    expect(refused.status).toBe(409);
    expect(refused.json.detail).toBe(
      'The repair is closed: its files are kept. Add a corrected file instead.',
    );
  });

  for (const size of [
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    test(`an open repair's delete hint has its own line inside the drawer at ${size.width}px (founder report 2026-12-08)`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const asset = await readyAsset(page);
      const repair = await api<{ id: string }>(page, 'POST', '/v1/repairs', {
        asset_id: asset.id,
        title: 'Loose hinge',
      });
      expect(repair.status).toBe(201);
      await page.goto(`/repairs?id=${repair.json.id}`);
      const drawer = page.getByRole('dialog', { name: 'Loose hinge' });
      const hint = drawer.getByTestId('repair-delete-hint');
      await expect(hint).toBeVisible();
      const [h, d, edit, cancel, close] = await Promise.all([
        hint.boundingBox(),
        drawer.boundingBox(),
        drawer.getByRole('button', { name: 'Edit' }).boundingBox(),
        drawer.getByRole('button', { name: 'Cancel repair' }).boundingBox(),
        drawer.getByRole('button', { name: 'Close repair' }).boundingBox(),
      ]);
      // inside the drawer, never spilling onto the dimmed page
      expect(h!.x).toBeGreaterThanOrEqual(d!.x);
      expect(h!.x + h!.width).toBeLessThanOrEqual(d!.x + d!.width + 1);
      // its own line above the buttons, not a narrow column beside them
      expect(h!.y + h!.height).toBeLessThanOrEqual(cancel!.y + 1);
      expect(h!.width).toBeGreaterThan(d!.width * 0.6);
      // Edit sits by the title, above the details (founder 2026-12-08)
      expect(edit!.y).toBeLessThan(h!.y);
      if (size.width >= 1024) {
        // the actions fit on one line, Close repair on the right
        expect(Math.abs(close!.y - cancel!.y)).toBeLessThan(2);
        expect(close!.x).toBeGreaterThan(cancel!.x);
      }
      if (process.env.E2E_SHOTS) {
        await drawer.screenshot({
          path: `${process.env.E2E_SHOTS}/repair-drawer-${size.width}.png`,
        });
      }
    });
  }

  test('a consumable with stock on hand is not archived (AT-034)', async ({ page }) => {
    await page.goto('/stock');
    await page.getByRole('tab', { name: 'Consumables' }).click();
    await page.getByRole('link', { name: /Toner/ }).first().click();
    await page.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Archive' }).click();
    const dialog = page.getByRole('dialog', { name: /^Archive "/ });
    await dialog.getByRole('button', { name: 'Archive' }).click();
    await expect(dialog.getByRole('alert')).toContainText(
      'Write off or correct the stock to 0 first',
    );
  });
});
