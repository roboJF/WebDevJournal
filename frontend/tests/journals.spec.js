import { readFile } from 'node:fs/promises';
import {
  test,
  expect,
  savedEntry,
  fillEntryForm,
  gotoUnlocked,
  unlockJournal,
  expectEncryptedPayload,
} from './helpers/fixtures.js';

const attachmentPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/r2cAAAAASUVORK5CYII=',
  'base64',
);

async function unlockEntry(page, password) {
  const unlockButton = page.getByRole('button', { name: 'Unlock entry', exact: true });
  await expect(unlockButton).toBeVisible();
  await page.getByLabel('Entry password', { exact: true }).fill(password);
  await unlockButton.click();
}

test('downloads the selected journal entry as a PDF', async ({ page, api }) => {
  const attachments = [
    { url: 'https://example.com/wide-photo.jpg', width: 320, height: 200 },
    { url: 'https://example.com/tall-photo.jpg', width: 200, height: 320 },
  ];
  api.entries.push({
    ...savedEntry,
    id: 'entry-2',
    title: 'An earlier memory',
    date: '2026-10-12',
    content: 'A note with a photo.',
    images: attachments.map(({ url }) => url),
  });
  for (const { url, width, height } of attachments) {
    await page.route(url, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="red"/></svg>`,
      }),
    );
  }
  await gotoUnlocked(page, '/');
  await page.getByRole('button', { name: 'Actions for An earlier memory' }).click();

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Download PDF' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('muse-2026-10-12-an-earlier-memory.pdf');

  const contents = (await readFile(await download.path())).toString('latin1');
  expect(contents.startsWith('%PDF-')).toBe(true);
  expect(contents).toContain('An earlier memory');
  expect(contents).toContain('A note with a photo.');
  expect(contents).toContain('/Subtype /Image');
  expect(contents).toContain('Image 1 of 2');
  expect(contents).toContain('Image 2 of 2');
  const pageSizes = [...contents.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)];
  expect(pageSizes.map(([, width, height]) => Number(width) > Number(height))).toEqual([
    false, true, false,
  ]);
  expect(contents).not.toContain(savedEntry.title);
  expect(contents).not.toContain(savedEntry.content);
});

test('the image gallery fits desktop and phone screens and supports zoom and navigation', async ({
  page,
  api,
}) => {
  const attachments = [
    { url: 'https://example.com/wide.jpg', width: 3200, height: 1600 },
    { url: 'https://example.com/tall.jpg', width: 1000, height: 3000 },
  ];
  api.entries[0].images = attachments.map(({ url }) => url);
  for (const { url, width, height } of attachments) {
    await page.route(url, (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
      }),
    );
  }

  await gotoUnlocked(page, `/entries/${savedEntry.id}`);
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 700 }]) {
    await page.setViewportSize(viewport);
    const firstThumbnail = page.getByRole('button', { name: 'View image 1 of 2' });
    await firstThumbnail.click();
    const viewer = page.getByRole('dialog');
    const stage = viewer.getByRole('region', { name: 'Image preview' });
    await expect(viewer.getByRole('button', { name: 'Close' })).toBeFocused();
    await expect(viewer.getByRole('button', { name: 'Previous image' })).toBeDisabled();
    for (const [index, { width, height }] of attachments.entries()) {
      await expect(viewer).toHaveAccessibleName(`Image ${index + 1} of 2`);
      const image = viewer.getByRole('img', { name: `Journal entry attachment ${index + 1}` });
      await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(width);
      const size = await image.boundingBox();
      const area = await stage.boundingBox();
      expect(size.width).toBeLessThanOrEqual(area.width);
      expect(size.height).toBeLessThanOrEqual(area.height);
      expect(size.width / size.height).toBeCloseTo(width / height, 2);

      if (index === 0) {
        await viewer.getByRole('button', { name: 'Actual size' }).click();
        expect((await image.boundingBox()).width).toBe(width);
        await viewer.getByRole('button', { name: 'Fit to window' }).click();
        if (viewport.width > 400) {
          await page.keyboard.press('ArrowRight');
        } else {
          await viewer.getByRole('button', { name: 'Next image' }).click();
        }
      }
    }
    await expect(viewer.getByRole('button', { name: 'Next image' })).toBeDisabled();
    await viewer.getByRole('button', { name: 'Previous image' }).click();
    await expect(viewer).toHaveAccessibleName('Image 1 of 2');
    await viewer.getByRole('img', { name: 'Journal entry attachment 1' }).click();
    await expect(viewer).toBeVisible();
    if (viewport.width > 400) {
      await page.keyboard.press('Escape');
    } else {
      await page.mouse.click(2, 2);
    }
    await expect(viewer).toHaveCount(0);
    await expect(firstThumbnail).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  }
});

test('previews show a short excerpt and open full plain-text entries with local modification time', async ({
  page,
  api,
}) => {
  api.entries[0].content = `  A memory\n\n${'🌻'.repeat(170)} <b>plain text</b>`;
  const originalContent = api.entries[0].content;
  await gotoUnlocked(page, '/');
  const preview = page.getByRole('link', { name: /A quiet morning/ });
  await expect(preview.locator('time')).toHaveText('October 14, 2026');
  // Nine characters of "A memory " plus 151 complete emoji, then an ellipsis.
  await expect(preview.locator('.entry-excerpt')).toHaveText(`A memory ${'🌻'.repeat(151)}…`);
  await preview.click();
  await expect(page).toHaveURL('/entries/entry-1');
  expect(await page.locator('.entry-content').textContent()).toBe(originalContent);
  expect(api.entries[0].content).toBeUndefined();
  expect(api.entries[0].encryptedPayload).toBeTruthy();
  await expect(page.locator('.entry-content b')).toHaveCount(0);
  await expect(page.locator('.entry-modified')).toHaveText('Last modified: Oct 13, 2026, 9:30 PM');
});

test('migrates legacy entries after unlock and sorts by decrypted date', async ({ page, api }) => {
  api.entries = [
    {
      ...savedEntry,
      id: 'legacy-older',
      title: 'Older journal date',
      date: '2026-10-10',
      createdAt: '2026-10-20T12:00:00Z',
      images: ['https://images.example.test/unencrypted.jpg'],
    },
    {
      ...savedEntry,
      id: 'legacy-newer',
      title: 'Newer journal date',
      date: '2026-10-20',
      createdAt: '2026-10-10T12:00:00Z',
    },
  ];
  api.respondNext('PUT', '/api/entries/legacy-older', {
    status: 500,
    body: { message: 'Migration failed.' },
  });

  await gotoUnlocked(page, '/');

  await expect(page.getByRole('alert')).toContainText('still stored as plaintext');
  const titles = await page.locator('.entry-preview h3').allTextContents();
  expect(titles).toEqual(['Newer journal date', 'Older journal date']);
  expect(api.entries.find((entry) => entry.id === 'legacy-older').content).toBe(savedEntry.content);
  expect(api.entries.find((entry) => entry.id === 'legacy-newer').content).toBeUndefined();
  const migration = api.calls('PUT', '/api/entries/legacy-newer')[0].body;
  expectEncryptedPayload(migration);
  expect(migration.images).toEqual([]);

  await page.reload();
  await unlockJournal(page);
  await expect(page.locator('.journal-list')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(api.entries.find((entry) => entry.id === 'legacy-older').content).toBeUndefined();
  expect(api.calls('PUT', '/api/entries/legacy-older')[1].body.images).toEqual([
    'https://images.example.test/unencrypted.jpg',
  ]);
});

test('a failed encryption migration leaves the legacy entry readable and retries on reopening', async ({
  page,
  api,
}) => {
  const endpoint = `/api/entries/${savedEntry.id}`;
  api.respondNext('PUT', endpoint, { status: 503, body: { message: 'Try again later.' } });
  await gotoUnlocked(page, '/');
  await expect(page.getByRole('alert')).toContainText('could not be encrypted');
  expect(api.entries[0].content).toBe(savedEntry.content);

  await page.getByRole('link', { name: new RegExp(savedEntry.title) }).click();
  await expect(page.locator('.entry-content')).toHaveText(savedEntry.content);
  const migrations = api.calls('PUT', endpoint);
  expect(migrations).toHaveLength(2);
  expect(migrations[1].body.migrateLegacy).toBe(true);
  expectEncryptedPayload(migrations[1].body);
  expect(api.entries[0].content).toBeUndefined();
  expect(api.entries[0].updatedAt).toBe(savedEntry.updatedAt);
});

test('an empty journal list offers the creation page', async ({ page, api }) => {
  api.entries = [];
  await gotoUnlocked(page, '/');
  await expect(page.getByRole('heading', { name: 'No journal entries yet' })).toBeVisible();
  await page.getByRole('link', { name: 'New entry' }).click();
  await expect(page).toHaveURL('/entries/new');
  await expect(page.getByRole('heading', { name: 'New journal entry' })).toBeVisible();
});

test('journal loading and server errors offer a working retry', async ({ page, api }) => {
  const release = api.pauseNext('GET', '/api/entries');
  await page.goto('/');
  await unlockJournal(page);
  await expect(page.getByRole('status')).toHaveText('Loading journal entries…');
  release();
  await expect(page.getByRole('heading', { name: savedEntry.title })).toBeVisible();
  api.respondNext('GET', '/api/entries', {
    status: 500,
    body: { message: 'Unable to load entries.' },
  });
  await page.reload();
  await unlockJournal(page);
  await expect(page.getByRole('alert')).toContainText('Unable to load entries.');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: savedEntry.title })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('creation validates required inputs and saves title, date, and multiline content', async ({
  page,
  api,
}) => {
  await gotoUnlocked(page, '/entries/new');
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toBeFocused();
  expect(api.calls('POST', '/api/entries')).toHaveLength(0);
  const form = await fillEntryForm(page);
  await expect(page.getByLabel('Title', { exact: true })).toHaveAttribute('maxlength', '200');
  await expect(page.getByLabel('Written content')).toHaveAttribute('maxlength', '100000');
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await expect(page).toHaveURL('/entries/created-entry');
  await expect(page.getByRole('heading', { name: form.title })).toBeVisible();
  const displayedContent = await page.locator('.entry-content').textContent();
  expect(displayedContent.replaceAll('\r\n', '\n')).toBe(form.content);
  expect(api.calls('POST', '/api/entries')).toHaveLength(1);
  expectEncryptedPayload(api.calls('POST', '/api/entries')[0].body);
  expect(api.calls('POST', '/api/entries')[0].body.images).toEqual([]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('the form explains the image limit and lets the user save with five images', async ({
  page,
  api,
}) => {
  await gotoUnlocked(page, '/entries/new');
  await fillEntryForm(page);
  const files = Array.from({ length: 6 }, (_, index) => ({
    name: `attachment-${index + 1}.png`,
    mimeType: 'image/png',
    buffer: attachmentPng,
  }));
  const upload = page.getByLabel('Upload Image');
  const save = page.getByRole('button', { name: 'Save entry', exact: true });
  await upload.setInputFiles(files.slice(0, 4));
  await upload.setInputFiles(files.slice(4));
  await save.click();
  await expect(page.getByText('Choose up to 5 images per save.')).toBeVisible();
  expect(api.calls('POST', '/api/entries')).toHaveLength(0);

  await page.getByRole('button', { name: 'Remove attachment-6.png' }).click();
  await save.click();
  await expect(page).toHaveURL('/entries/created-entry');
  const [request] = api.calls('POST', '/api/entries');
  expect(request.body.files).toHaveLength(5);
});

test('new entries preview selected images and upload only the images still selected', async ({
  page,
  api,
}) => {
  await gotoUnlocked(page, '/entries/new');
  await fillEntryForm(page);
  const picker = page.getByLabel('Upload Image');
  await picker.setInputFiles([
    { name: 'keep.png', mimeType: 'image/png', buffer: attachmentPng },
    { name: 'remove.png', mimeType: 'image/png', buffer: attachmentPng },
  ]);

  const previews = page.getByRole('region', { name: 'Selected images', exact: true });
  await expect(previews.locator('img')).toHaveCount(2);
  await expect
    .poll(() => previews.locator('img').first().evaluate((image) => image.naturalWidth))
    .toBe(1);
  await previews.getByRole('button', { name: 'Remove remove.png' }).click();
  await expect(previews.getByText('remove.png', { exact: true })).toHaveCount(0);
  await expect(previews.locator('img')).toHaveCount(1);
  const selectedNames = await picker.evaluate((input) =>
    Array.from(input.files, ({ name }) => name),
  );
  expect(selectedNames).toEqual(['keep.png']);

  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await expect(page).toHaveURL('/entries/created-entry');
  const [request] = api.calls('POST', '/api/entries');
  expect(request.body.files).toHaveLength(1);
});

test('clearing selected images on an entry with no attachments restores the original draft', async ({
  page,
  api,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await gotoUnlocked(page, '/entries/entry-1/edit');
  const picker = page.getByLabel('Upload Image');
  const file = { name: 'attachment.png', mimeType: 'image/png', buffer: attachmentPng };
  const previews = page.getByRole('region', { name: 'Selected images', exact: true });
  await picker.setInputFiles(file);
  await expect(previews.getByText(file.name, { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await previews.getByRole('button', { name: 'Clear selected images' }).click();
  await expect(previews).toHaveCount(0);
  expect(await picker.evaluate((input) => input.files.length)).toBe(0);

  await picker.setInputFiles(file);
  await expect(previews.getByText(file.name, { exact: true })).toBeVisible();
  await previews.getByRole('button', { name: 'Clear selected images' }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL('/entries/entry-1');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const edits = api.calls('PUT', '/api/entries/entry-1').filter(({ body }) => !body.migrateLegacy);
  expect(edits).toHaveLength(0);
});

test('editing appends images from separate picker selections and keeps existing attachments', async ({
  page,
  api,
}) => {
  const original = 'https://example.com/original.png';
  api.entries[0].images = [original];
  await page.route(original, (route) =>
    route.fulfill({ contentType: 'image/png', body: attachmentPng }),
  );
  await gotoUnlocked(page, '/entries/entry-1/edit');
  const picker = page.getByLabel('Upload Image');
  await picker.setInputFiles({ name: 'first.png', mimeType: 'image/png', buffer: attachmentPng });
  await picker.setInputFiles({ name: 'second.png', mimeType: 'image/png', buffer: attachmentPng });

  const previews = page.getByRole('region', { name: 'Selected images', exact: true });
  await expect(previews.locator('img')).toHaveCount(2);
  const selectedNames = await picker.evaluate((input) =>
    Array.from(input.files, ({ name }) => name),
  );
  expect(selectedNames).toEqual(['first.png', 'second.png']);

  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page).toHaveURL('/entries/entry-1');
  await expect(page.locator('.entry-images img')).toHaveCount(3);
  const edits = api.calls('PUT', '/api/entries/entry-1').filter(({ body }) => !body.migrateLegacy);
  expect(edits).toHaveLength(1);
  expect(edits[0].body.images).toEqual([original]);
  expect(edits[0].body.files).toHaveLength(2);
});

test('encrypts an uploaded image and decrypts it for display and PDF export', async ({
  page,
  api,
}) => {
  await gotoUnlocked(page, '/entries/new');
  await fillEntryForm(page);
  await page.getByLabel('Upload Image').setInputFiles({
    name: 'private.png',
    mimeType: 'image/png',
    buffer: attachmentPng,
  });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const unsavedDialog = page.getByRole('dialog', { name: 'Leave without saving?' });
  await expect(unsavedDialog).toBeVisible();
  await unsavedDialog.getByRole('button', { name: 'Stay' }).click();
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();

  await expect(page).toHaveURL('/entries/created-entry');
  const image = page.locator('.entry-images img');
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(1);

  const uploadedFile = api.calls('POST', '/api/entries')[0].body.files[0];
  expect(uploadedFile.fileName).toBe('encrypted-image-1.enc');
  expect(uploadedFile.mimeType).toBe('application/octet-stream');
  expect(Buffer.from(uploadedFile.bytes, 'base64').subarray(0, 8).toString()).toBe('MUSEIMG1');

  const imagePath = '/api/entries/created-entry/images/0';
  await page.getByRole('button', { name: 'View image 1 of 1' }).click();
  const viewer = page.getByRole('dialog', { name: 'Image 1 of 1' });
  await expect(viewer.getByRole('img')).toBeVisible();
  await viewer.getByRole('button', { name: 'Close' }).click();
  expect(api.calls('GET', imagePath)).toHaveLength(1);
  api.respondNext('GET', imagePath, {
    status: 503,
    body: { message: 'Could not retrieve this attachment.' },
  });

  const downloadButton = page.getByRole('button', { name: 'Download PDF' });
  await downloadButton.click();
  await expect(page.getByRole('alert')).toHaveText('Could not retrieve this attachment.');

  const [detailDownload] = await Promise.all([
    page.waitForEvent('download'),
    downloadButton.click(),
  ]);
  expect(detailDownload.suggestedFilename()).toBe('muse-2026-10-15-a-new-memory.pdf');
  expect((await readFile(await detailDownload.path())).toString('latin1')).toContain(
    '/Subtype /Image',
  );

  await page.getByRole('link', { name: /Back to entries/ }).click();
  await page.getByRole('button', { name: 'Actions for A new memory' }).click();
  const [menuDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Download PDF' }).click(),
  ]);
  expect(menuDownload.suggestedFilename()).toBe(detailDownload.suggestedFilename());
  expect((await readFile(await menuDownload.path())).toString('latin1')).toContain('/Subtype /Image');
  expect(api.calls('GET', imagePath)).toHaveLength(4);
});

test('entry passwords are optional and private entries stay locked in the list and calendar', async ({
  page,
  api,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-15T16:00:00Z'));
  await gotoUnlocked(page, '/entries/new');
  const { title, content } = await fillEntryForm(page);
  const protection = page.getByRole('checkbox', { name: 'Password protect this entry' });
  const password = page.getByLabel('Entry password', { exact: true });
  await expect(protection).not.toBeChecked();
  await expect(password).toHaveCount(0);
  await protection.check();
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  expect(api.calls('POST', '/api/entries')).toHaveLength(0);
  await password.fill('x');
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();

  await expect(page).toHaveURL('/entries/created-entry');
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(password).toHaveValue('');
  await expect(page.locator('.entry-content')).toHaveCount(0);
  const [{ body }] = api.calls('POST', '/api/entries');
  expectEncryptedPayload(body);
  expect(body.password).toBeUndefined();

  await page.getByRole('link', { name: /Back to entries/ }).click();
  const preview = page.getByRole('link', { name: new RegExp(title) });
  await expect(preview.locator('time')).toHaveText('October 15, 2026');
  await expect(preview.locator('.entry-excerpt')).toHaveCount(0);
  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await expect(page.getByRole('menuitem', { name: 'Unlock to download' })).toBeVisible();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Calendar view' }).click();
  await page
    .getByRole('button', { name: 'October 15, 2026, 1 entry, 0 words · 0 characters' })
    .click();
  await expect(page.getByRole('heading', { name: 'October 15, 2026' })).toBeVisible();
  await expect(preview.locator('.entry-excerpt')).toHaveCount(0);
  await preview.click();
  await unlockEntry(page, 'test-password');
  await expect(page.getByRole('alert')).toContainText('Could not unlock this entry');
  await expect(page.locator('.entry-content')).toHaveCount(0);
  await unlockEntry(page, 'x');
  await expect(page.locator('.entry-content')).toHaveText(content.replace(/\s+/g, ' '));

  await page.reload();
  await unlockJournal(page);
  await expect(password).toBeVisible();
  await expect(page.locator('.entry-content')).toHaveCount(0);
});

test('changing entry protection re-encrypts existing attachments and keeps them viewable', async ({
  page,
  api,
}) => {
  await gotoUnlocked(page, '/entries/new');
  await fillEntryForm(page);
  await page.getByLabel('Upload Image').setInputFiles({
    name: 'attachment.png',
    mimeType: 'image/png',
    buffer: attachmentPng,
  });
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  const image = page.getByRole('img', { name: 'Journal entry attachment 1' });
  await expect(image).toBeVisible();
  await page.getByRole('link', { name: 'Edit', exact: true }).click();

  const protection = page.getByRole('checkbox', { name: 'Password protect this entry' });
  await protection.check();
  await page.getByLabel('Entry password', { exact: true }).fill('x');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unlock entry' })).toBeVisible();
  await expect(image).toHaveCount(0);
  const editPath = '/api/entries/created-entry';
  expect(api.calls('PUT', editPath)[0].body.files).toHaveLength(1);
  await unlockEntry(page, 'x');
  await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(1);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download PDF' }).click(),
  ]);
  expect((await readFile(await download.path())).toString('latin1')).toContain('/Subtype /Image');

  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await unlockEntry(page, 'x');
  await expect(protection).toBeChecked();
  await page.getByLabel('Entry password', { exact: true }).fill('y');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await unlockEntry(page, 'x');
  await expect(page.getByRole('alert')).toContainText('Could not unlock this entry');
  await unlockEntry(page, 'y');
  await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(1);
  expect(api.calls('PUT', editPath)[1].body.files).toHaveLength(0);

  await page.getByRole('link', { name: 'Edit', exact: true }).click();
  await unlockEntry(page, 'y');
  await protection.uncheck();
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page).toHaveURL('/entries/created-entry');
  await expect.poll(() => image.evaluate((element) => element.naturalWidth)).toBe(1);
  expect(api.calls('PUT', editPath)[2].body.files).toHaveLength(1);
});

test('a failed creation links field errors to inputs and preserves the draft for retry', async ({
  page,
  api,
}) => {
  api.respondNext('POST', '/api/entries', {
    status: 400,
    body: { errors: { title: 'Choose a different title.' } },
  });
  await gotoUnlocked(page, '/entries/new');
  const form = await fillEntryForm(page);
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await expect(page.getByLabel('Title', { exact: true })).toHaveAccessibleDescription(
    'Choose a different title.',
  );
  await expect(page.getByLabel('Title', { exact: true })).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByLabel('Written content')).toHaveValue(form.content);
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await expect(page).toHaveURL('/entries/created-entry');
});

for (const source of ['menu', 'entry page']) {
  test(`editing from the ${source} prefills fields and saves the updated entry`, async ({
    page,
    api,
  }) => {
    if (source === 'menu') {
      await gotoUnlocked(page, '/');
      await page.getByRole('button', { name: `Actions for ${savedEntry.title}` }).click();
      await page.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    } else {
      await gotoUnlocked(page, '/entries/entry-1');
      await page.getByRole('link', { name: 'Edit', exact: true }).click();
    }
    await expect(page).toHaveURL('/entries/entry-1/edit');
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue(savedEntry.title);
    await expect(page.getByLabel('Date', { exact: true })).toHaveValue(savedEntry.date);
    await expect(page.getByLabel('Written content')).toHaveValue(savedEntry.content);
    const form = await fillEntryForm(page, { title: 'Updated memory' });
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page).toHaveURL('/entries/entry-1');
    await expect(page.getByRole('heading', { name: form.title })).toBeVisible();
    await expect(page.locator('.entry-modified')).toHaveText(
      'Last modified: Oct 14, 2026, 2:45 PM',
    );
    expect(api.calls('PUT', '/api/entries/entry-1')).toHaveLength(2);
    expectEncryptedPayload(api.calls('PUT', '/api/entries/entry-1').at(-1).body);
    expect(api.calls('PUT', '/api/entries/entry-1').at(-1).body.images).toEqual([]);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
}

test('editing failures preserve the draft and can be retried', async ({ page, api }) => {
  await gotoUnlocked(page, '/entries/entry-1/edit');
  const storedPayloadBeforeSave = structuredClone(api.entries[0].encryptedPayload);
  const form = await fillEntryForm(page);
  api.respondNext('PUT', '/api/entries/entry-1', {
    status: 500,
    body: { message: 'Could not save changes.' },
  });
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Could not save changes.');
  await expect(page.getByLabel('Written content')).toHaveValue(form.content);
  expect(api.entries[0].encryptedPayload).toEqual(storedPayloadBeforeSave);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect(page).toHaveURL('/entries/entry-1');
});

test('missing entries show a useful error without editing or deletion controls', async ({
  page,
}) => {
  await gotoUnlocked(page, '/entries/missing');
  await expect(page.getByRole('alert')).toHaveText('Journal entry not found.');
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: '← Back to entries' }).click();
  await expect(page).toHaveURL('/');
});

test('entry load failures can be retried', async ({ page, api }) => {
  api.respondNext('GET', '/api/entries/entry-1', {
    status: 500,
    body: { message: 'Could not load this entry.' },
  });
  await gotoUnlocked(page, '/entries/entry-1');
  await expect(page.getByRole('alert')).toContainText('Could not load this entry.');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: savedEntry.title })).toBeVisible();
});

test('entry menus support keyboard navigation, Escape, and outside clicks', async ({ page }) => {
  await gotoUnlocked(page, '/');
  const trigger = page.getByRole('button', { name: `Actions for ${savedEntry.title}` });
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Edit', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Download PDF', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toBeFocused();
  await page.keyboard.press('Home');
  await expect(page.getByRole('menuitem', { name: 'Edit', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitem', { name: 'Delete', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await page.getByRole('heading', { name: 'Journal entries', exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
});

// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Recovery flow assertions for deletion, list and calendar visibility, and
// restoration.
// Request context: Recently Deleted with automatic permanent deletion after 30 days.
// Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
test('deletion hides an entry from the list and calendar until the owner restores it', async ({
  page,
  api,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-14T16:00:00Z'));
  await gotoUnlocked(page, '/');
  const trigger = page.getByRole('button', { name: `Actions for ${savedEntry.title}` });
  async function openDelete() {
    await trigger.click();
    await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  }
  const confirmation = page.getByRole('dialog', { name: 'Delete journal entry?' });
  await openDelete();
  await expect(confirmation).toContainText(savedEntry.title);
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirmation).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(api.calls('DELETE', '/api/entries/entry-1')).toHaveLength(0);
  await openDelete();
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirmation).toHaveCount(0);
  expect(api.calls('DELETE', '/api/entries/entry-1')).toHaveLength(0);
  await openDelete();
  await confirmation.getByRole('button', { name: 'Delete entry', exact: true }).click();
  const success = page.getByRole('dialog', { name: 'Entry deleted' });
  await expect(success).toContainText(`${savedEntry.title} was moved to Recently Deleted.`);
  await expect(success.getByRole('button', { name: 'OK' })).toBeFocused();
  expect(api.calls('DELETE', '/api/entries/entry-1')).toHaveLength(1);
  // The list changes when the user acknowledges the success popup.
  await expect(page.getByRole('heading', { name: savedEntry.title })).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(success).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'No journal entries yet' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'New entry' })).toBeFocused();
  await page.getByRole('button', { name: 'Calendar view' }).click();
  await expect(page.getByRole('button', { name: 'October 14, 2026, no entries' })).toBeVisible();

  await page.getByRole('link', { name: 'Recently Deleted' }).click();
  await expect(page.getByText(/Expires/)).toBeVisible();
  await expect(page.locator('.entry-excerpt')).toHaveText(
    'First line. A second line, with a memory worth keeping.',
  );
  await page.getByRole('button', { name: `Restore ${savedEntry.title}` }).click();
  await expect(page).toHaveURL('/entries/entry-1');
  await expect(page.getByRole('heading', { name: savedEntry.title })).toBeVisible();
  await page.getByRole('link', { name: /Back to entries/ }).click();
  await expect(page.getByRole('heading', { name: savedEntry.title })).toBeVisible();
  await page.getByRole('button', { name: 'Calendar view' }).click();
  await expect(
    page.getByRole('button', { name: /October 14, 2026, 1 entry, .* words/ }),
  ).toBeVisible();
});

test('permanent deletion requires confirmation and only removes the selected deleted entry', async ({
  page,
  api,
}) => {
  const expiresAt = new Date(Date.now() + 60_000).toISOString();
  api.entries = [];
  api.deletedEntries = [
    { ...savedEntry, expiresAt },
    { ...savedEntry, id: 'entry-2', title: 'Keep this entry', expiresAt },
  ];
  const endpoint = '/api/entries/entry-1/permanent';
  await gotoUnlocked(page, '/entries/recently-deleted');
  const trigger = page.getByRole('button', { name: `Delete permanently: ${savedEntry.title}` });
  const confirmation = page.getByRole('dialog', { name: 'Permanently delete journal entry?' });

  await trigger.click();
  await expect(confirmation).toContainText(savedEntry.title);
  await expect(confirmation).toContainText('This cannot be undone.');
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await confirmation.getByRole('button', { name: 'Cancel' }).click();
  await expect(trigger).toBeFocused();
  expect(api.calls('DELETE', endpoint)).toHaveLength(0);

  await trigger.click();
  await confirmation.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  const success = page.getByRole('dialog', { name: 'Entry deleted' });
  await expect(success).toContainText(`${savedEntry.title} was permanently deleted.`);
  await success.getByRole('button', { name: 'OK' }).click();
  await expect(page).toHaveURL('/entries/recently-deleted');
  await expect(page.getByRole('button', { name: `Restore ${savedEntry.title}` })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Restore Keep this entry' })).toBeVisible();
  expect(api.calls('DELETE', endpoint)).toHaveLength(1);
});

test('a private entry stays locked through deletion and a retried restore', async ({ page, api }) => {
  await gotoUnlocked(page, '/entries/new');
  const { title, content } = await fillEntryForm(page);
  await page.getByRole('checkbox', { name: 'Password protect this entry' }).check();
  await page.getByLabel('Entry password', { exact: true }).fill('x');
  await page.getByRole('button', { name: 'Save entry', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Unlock entry' })).toBeVisible();
  await page.getByRole('link', { name: /Back to entries/ }).click();

  await page.getByRole('button', { name: `Actions for ${title}` }).click();
  await page.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await page
    .getByRole('dialog', { name: 'Delete journal entry?' })
    .getByRole('button', { name: 'Delete entry', exact: true })
    .click();
  await page
    .getByRole('dialog', { name: 'Entry deleted' })
    .getByRole('button', { name: 'OK' })
    .click();
  await page.getByRole('link', { name: 'Recently Deleted' }).click();

  const deletedEntry = page.getByRole('article').filter({ hasText: title });
  await expect(deletedEntry.locator('time').first()).toHaveText('October 15, 2026');
  await expect(deletedEntry.locator('.entry-excerpt')).toHaveCount(0);
  const endpoint = '/api/entries/created-entry/restore';
  api.respondNext('POST', endpoint, {
    status: 503,
    body: { message: 'Could not restore entry yet.' },
  });
  const restore = deletedEntry.getByRole('button', { name: `Restore ${title}` });
  await restore.click();
  await expect(page.getByRole('alert')).toHaveText('Could not restore entry yet.');
  await expect(restore).toBeEnabled();
  await restore.click();

  await expect(page).toHaveURL('/entries/created-entry');
  await expect(page.locator('.entry-content')).toHaveCount(0);
  await unlockEntry(page, 'x');
  await expect(page.locator('.entry-content')).toHaveText(content);
  expect(api.calls('POST', endpoint)).toHaveLength(2);
});

test('deletion errors stay in the dialog and busy requests cannot be repeated', async ({
  page,
  api,
}) => {
  api.respondNext('DELETE', '/api/entries/entry-1', {
    status: 500,
    body: { message: 'Could not delete entry.' },
  });
  await gotoUnlocked(page, '/entries/entry-1');
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Delete journal entry?' });
  await confirmation.getByRole('button', { name: 'Delete entry', exact: true }).click();
  await expect(confirmation.getByRole('alert')).toHaveText('Could not delete entry.');
  expect(api.entries).toHaveLength(1);
  const release = api.pauseNext('DELETE', '/api/entries/entry-1');
  await confirmation.getByRole('button', { name: 'Delete entry', exact: true }).click();
  await expect(confirmation.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
  await expect(confirmation.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(confirmation).toBeVisible();
  release();
  const success = page.getByRole('dialog', { name: 'Entry deleted' });
  await expect(success).toBeVisible();
  await expect(page).toHaveURL('/entries/entry-1');
  expect(api.calls('DELETE', '/api/entries/entry-1')).toHaveLength(2);
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'No journal entries yet' })).toBeVisible();
});
