import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentsApi, putToStorage } from '@/lib/files/api';
import { photoUpdate } from '@/lib/registry/asset-form';
import { assetsApi } from '@/lib/registry/api';
import type { Attachment } from '@/lib/registry/types';
import { MOCK_ACCOUNTS } from '@/mocks/fixtures';
import { setMockScanDelay } from '@/mocks/m2-handlers';
import { uid } from '@/mocks/registry-fixtures';
import { expectNoA11yViolations } from '@/test/axe';
import { resetRouter, router } from '@/test/navigation';
import { renderApp, seedSession } from '@/test/render';
import { AssetFormScreen } from './asset-form-screen';
import { AssetView } from './view/asset-view';

vi.mock('next/navigation', () => import('@/test/navigation').then((m) => m.navigationMock));

/**
 * The asset's main photo (ED-46): the Photo field of the form (new and edit: add, replace, remove)
 * and the picture at the top of the asset page, against the mock API's rules of `image_attachment_id`.
 */
const png = (name = 'front.png') => new File([new Uint8Array(2048)], name, { type: 'image/png' });

const photoGroup = () => screen.getByRole('group', { name: 'Photo (optional)' });
const photoInput = () => photoGroup().querySelector<HTMLInputElement>('input[type=file]')!;

async function pick(label: RegExp | string, option: RegExp | string) {
  await userEvent.click(await screen.findByRole('combobox', { name: label }));
  await userEvent.click(await screen.findByRole('option', { name: option }));
}

/** Uploads a clean picture against the asset and sets it as its photo, as the form does. */
async function givePhoto(assetId: string, name = 'set.png') {
  const created = await attachmentsApi.create({
    entity_type: 'asset',
    entity_id: assetId,
    kind: 'photo',
    filename: name,
    content_type: 'image/png',
    size_bytes: 4,
  });
  await putToStorage(created.upload, new Blob([new Uint8Array(4)]));
  await attachmentsApi.complete(created.attachment.id);
  await assetsApi.update(assetId, { image_attachment_id: created.attachment.id });
  return created.attachment.id;
}

describe('photoUpdate', () => {
  it('sends the photo only when it changes', () => {
    expect(photoUpdate({ kind: 'keep' })).toEqual({});
    expect(photoUpdate({ kind: 'file', file: png() })).toEqual({});
    expect(photoUpdate({ kind: 'remove' })).toEqual({ image_attachment_id: null });
    expect(
      photoUpdate({
        kind: 'uploaded',
        file: png(),
        attachment: { id: 'a1' } as Attachment,
      }),
    ).toEqual({ image_attachment_id: 'a1' });
  });
});

describe('asset photo: new asset', () => {
  beforeEach(() => {
    resetRouter();
    window.history.pushState({}, '', '/assets/new/');
    seedSession(MOCK_ACCOUNTS.owner);
    setMockScanDelay(0);
  });

  it('a photo chosen in the new-asset form is uploaded once the asset exists and becomes its photo', async () => {
    const user = userEvent.setup();
    const { container } = renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    await user.type(await screen.findByRole('spinbutton', { name: 'Lamp hours (optional)' }), '10');
    await user.upload(photoInput(), png('projector.png'));

    const group = photoGroup();
    expect(within(group).getByText('projector.png')).toBeVisible();
    expect(
      within(group).getByText('Uploaded and checked for viruses when you save.'),
    ).toBeVisible();
    expect(within(group).getByRole('button', { name: 'Replace photo' })).toBeVisible();
    await expectNoA11yViolations(container);

    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled(), { timeout: 5000 });
    const id = new URL(String(router.push.mock.calls[0]![0]), 'http://x').searchParams.get('id')!;
    const created = (await assetsApi.get(id)).value;
    expect(created.image_attachment_id).toBeTruthy();
    const picture = await attachmentsApi.get(created.image_attachment_id!);
    expect(picture).toMatchObject({
      entity_type: 'asset',
      entity_id: id,
      filename: 'projector.png',
      scan_status: 'clean',
    });
  });

  it('Remove drops a chosen photo before saving; the asset is created without one', async () => {
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    await user.type(await screen.findByRole('spinbutton', { name: 'Lamp hours (optional)' }), '10');
    await user.upload(photoInput(), png());
    await user.click(within(photoGroup()).getByRole('button', { name: 'Remove photo' }));
    expect(within(photoGroup()).getByRole('button', { name: 'Add photo' })).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const id = new URL(String(router.push.mock.calls[0]![0]), 'http://x').searchParams.get('id')!;
    expect((await assetsApi.get(id)).value.image_attachment_id ?? null).toBeNull();
  });

  it('a photo cannot be set on create: the API takes it only once the asset exists', async () => {
    const category = uid('category', 1);
    await expect(
      assetsApi.create({ category_id: category, image_attachment_id: uid('asset', 1) } as never),
    ).rejects.toMatchObject({ status: 422 });
  });
});

describe('asset photo: edit and asset page', () => {
  const id = uid('asset', 6);
  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
    setMockScanDelay(0);
  });

  it('adds a photo while editing: uploaded and scanned at once, set on save', async () => {
    window.history.pushState({}, '', `/assets/edit/?id=${id}`);
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="edit" />);
    await screen.findByRole('group', { name: 'Photo (optional)' });
    await user.upload(photoInput(), png('desk.png'));
    expect(
      await within(photoGroup()).findByText(
        'Ready. It becomes the asset photo when you save.',
        {},
        {
          timeout: 5000,
        },
      ),
    ).toBeVisible();
    // nothing is set before the form saves
    expect((await assetsApi.get(id)).value.image_attachment_id ?? null).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/assets/view?id=${id}`));
    const saved = (await assetsApi.get(id)).value;
    expect((await attachmentsApi.get(saved.image_attachment_id!)).filename).toBe('desk.png');
  });

  it('replaces and removes the photo on save; the old file stays an attachment', async () => {
    const first = await givePhoto(id, 'first.png');
    window.history.pushState({}, '', `/assets/edit/?id=${id}`);
    const user = userEvent.setup();
    const view = renderApp(<AssetFormScreen kind="edit" />);
    expect(
      await within(await screen.findByRole('group', { name: 'Photo (optional)' })).findByText(
        'Current photo',
      ),
    ).toBeVisible();
    await user.upload(photoInput(), png('second.png'));
    await within(photoGroup()).findByText(
      'Ready. It becomes the asset photo when you save.',
      {},
      {
        timeout: 5000,
      },
    );
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    const replaced = (await assetsApi.get(id)).value.image_attachment_id!;
    expect(replaced).not.toBe(first);
    expect((await attachmentsApi.get(first)).filename).toBe('first.png');
    view.unmount();

    resetRouter();
    window.history.pushState({}, '', `/assets/edit/?id=${id}`);
    renderApp(<AssetFormScreen kind="edit" />);
    await within(await screen.findByRole('group', { name: 'Photo (optional)' })).findByText(
      'Current photo',
    );
    await user.click(within(photoGroup()).getByRole('button', { name: 'Remove photo' }));
    expect(
      within(photoGroup()).getByText(
        'The photo is removed from the asset when you save. The file stays under Attachments.',
      ),
    ).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled());
    expect((await assetsApi.get(id)).value.image_attachment_id).toBeNull();
  });

  it('shows the photo at the top of the asset page and opens the full picture', async () => {
    await givePhoto(id);
    window.history.pushState({}, '', `/assets/view/?id=${id}`);
    const user = userEvent.setup();
    const { container } = renderApp(<AssetView />, { workflows: true });
    const button = await screen.findByRole('button', { name: /^Open the photo of AT-00006/ });
    await expectNoA11yViolations(container);
    await user.click(button);
    const dialog = await screen.findByRole('dialog', { name: /^Photo of AT-00006/ });
    expect(within(dialog).getByRole('img', { name: /^Photo of AT-00006/ })).toBeVisible();
    expect(
      within(dialog).getByRole('link', { name: 'Open the original in a new tab' }),
    ).toHaveAttribute('target', '_blank');
  });

  it('an asset without a photo shows no picture and no placeholder', async () => {
    window.history.pushState({}, '', `/assets/view/?id=${uid('asset', 7)}`);
    renderApp(<AssetView />, { workflows: true });
    await screen.findByTestId('asset-tag');
    expect(screen.queryByTestId('asset-photo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Open the photo/ })).not.toBeInTheDocument();
  });

  it('the photo file is marked under Attachments and its delete is refused with what to do', async () => {
    await givePhoto(id, 'main.png');
    window.history.pushState({}, '', `/assets/view/?id=${id}&tab=attachments`);
    const user = userEvent.setup();
    renderApp(<AssetView />, { workflows: true });
    const list = await screen.findByRole('list', { name: 'Attached files' });
    const row = within(list)
      .getAllByRole('listitem')
      .find((r) => r.textContent?.includes('main.png'))!;
    expect(row).toHaveTextContent('Asset photo');
    await user.click(within(row).getByRole('button', { name: 'Delete main.png' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete main.png?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(
      await within(dialog).findByText(
        /This file is the photo of the asset. Remove it as the photo first/,
      ),
    ).toBeVisible();
  });
});

describe('a picked photo that is not saved is deleted (ED-48)', () => {
  const id = uid('asset', 4);
  const READY = 'Ready. It becomes the asset photo when you save.';
  const names = async () =>
    (await attachmentsApi.list('asset', id)).data.map((attachment) => attachment.filename);

  beforeEach(() => {
    resetRouter();
    seedSession(MOCK_ACCOUNTS.owner);
    setMockScanDelay(0);
    vi.restoreAllMocks();
    window.history.pushState({}, '', `/assets/edit/?id=${id}`);
  });

  it('uploads a pick as a pending picture, and deletes it when the form is left without saving', async () => {
    const create = vi.spyOn(attachmentsApi, 'create');
    const archive = vi.spyOn(attachmentsApi, 'archive');
    const user = userEvent.setup();
    const view = renderApp(<AssetFormScreen kind="edit" />);
    await screen.findByRole('group', { name: 'Photo (optional)' });
    await user.upload(photoInput(), png('left.png'));
    await within(photoGroup()).findByText(READY, {}, { timeout: 5000 });
    expect(create.mock.calls[0]![0]).toMatchObject({ kind: 'photo', purpose: 'picture' });
    expect(await names()).toContain('left.png');

    view.unmount(); // Cancel or any other way out of the form
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive.mock.calls[0]![1]).toEqual({ keepalive: true });
    await waitFor(async () => expect(await names()).not.toContain('left.png'));
  });

  it('closing or reloading the tab deletes the pick too (pagehide, keepalive)', async () => {
    const archive = vi.spyOn(attachmentsApi, 'archive');
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="edit" />);
    await screen.findByRole('group', { name: 'Photo (optional)' });
    await user.upload(photoInput(), png('tab.png'));
    await within(photoGroup()).findByText(READY, {}, { timeout: 5000 });
    window.dispatchEvent(new Event('pagehide'));
    expect(archive).toHaveBeenCalledTimes(1);
    expect(archive.mock.calls[0]![1]).toEqual({ keepalive: true });
    await waitFor(async () => expect(await names()).not.toContain('tab.png'));
  });

  it('a pick replaced before saving is deleted at once; Save keeps only the saved one, and leaving then deletes nothing', async () => {
    const archive = vi.spyOn(attachmentsApi, 'archive');
    const user = userEvent.setup();
    const view = renderApp(<AssetFormScreen kind="edit" />);
    await screen.findByRole('group', { name: 'Photo (optional)' });
    await user.upload(photoInput(), png('one.png'));
    await within(photoGroup()).findByText(READY, {}, { timeout: 5000 });
    await user.upload(photoInput(), png('two.png'));
    await waitFor(async () => expect(await names()).not.toContain('one.png'));
    await within(photoGroup()).findByText(READY, {}, { timeout: 5000 });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(`/assets/view?id=${id}`));
    view.unmount();
    expect(archive).toHaveBeenCalledTimes(1);
    const saved = (await assetsApi.get(id)).value.image_attachment_id!;
    expect((await attachmentsApi.get(saved)).filename).toBe('two.png');
    expect(await names()).toEqual(['two.png']);
  });

  it('a new asset whose photo cannot be set does not keep the uploaded file', async () => {
    window.history.pushState({}, '', '/assets/new/');
    const archive = vi.spyOn(attachmentsApi, 'archive');
    const update = vi
      .spyOn(assetsApi, 'update')
      .mockRejectedValueOnce(new TypeError('network down'));
    const user = userEvent.setup();
    renderApp(<AssetFormScreen kind="new" />);
    await pick(/^Category/, 'Projector');
    await user.type(await screen.findByRole('spinbutton', { name: 'Lamp hours (optional)' }), '10');
    await user.upload(photoInput(), png('lost.png'));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(router.push).toHaveBeenCalled(), { timeout: 5000 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(archive).toHaveBeenCalledTimes(1);
    const created = new URL(String(router.push.mock.calls[0]![0]), 'http://x').searchParams.get(
      'id',
    )!;
    await waitFor(async () =>
      expect((await attachmentsApi.list('asset', created)).data).toHaveLength(0),
    );
  });
});
