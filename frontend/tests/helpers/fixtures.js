import { test as base, expect } from '@playwright/test';
import { previewEntryContent } from '../../src/utils/entries.js';

export const savedEntry = {
  id: 'entry-1',
  title: 'A quiet morning',
  date: '2026-10-14',
  content: 'First line.\n\nA second line, with a memory worth keeping.',
  images: [],
  createdAt: '2026-10-13T12:00:00Z',
  updatedAt: '2026-10-14T01:30:00Z',
};

async function readRequestBody(request) {
  const contentType = request.headers()['content-type'];
  if (!contentType?.startsWith('multipart/form-data;')) return request.postDataJSON();

  const form = await new Response(request.postDataBuffer(), {
    headers: { 'content-type': contentType },
  }).formData();
  const files = await Promise.all(
    [...form]
      .filter(([, value]) => typeof value !== 'string')
      .map(async ([name, file]) => ({
        name,
        fileName: file.name,
        mimeType: file.type,
        bytes: Buffer.from(await file.arrayBuffer()).toString('base64'),
      })),
  );
  // The retained image list is a text field, separate from any files with the same name.
  const fields = Object.fromEntries([...form].filter(([, value]) => typeof value === 'string'));
  if (fields.images !== undefined) fields.images = JSON.parse(fields.images);
  if (fields.encryptedPayload !== undefined) {
    fields.encryptedPayload = JSON.parse(fields.encryptedPayload);
  }
  if (fields.migrateLegacy !== undefined) {
    fields.migrateLegacy = fields.migrateLegacy === 'true';
  }
  return { ...fields, files };
}

export const test = base.extend({
  api: [
    async ({ context, baseURL }, use) => {
      const queued = new Map();
      const requests = [];
      const unexpected = [];
      const state = {
        signedIn: true,
        user: { id: 'test-user', username: 'journaler' },
        entries: [structuredClone(savedEntry)],
        // AI source: OpenAI Codex, prompted by Mario Scotto.
        // Generated contribution: Browser test state and mock responses for soft delete, list and
        // restore.
        // Request context: Recently Deleted with automatic permanent deletion after 30 days.
        // Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
        deletedEntries: [],
        encryptionSetup: null,
        encryptedImages: new Map(),
        calls: (method, path) =>
          requests.filter((request) => request.method === method && request.path === path),
        respondNext(method, path, response) {
          const key = `${method} ${path}`;
          queued.set(key, [...(queued.get(key) || []), response]);
        },
        pauseNext(method, path) {
          let release;
          const wait = new Promise((resolve) => {
            release = resolve;
          });
          this.respondNext(method, path, { wait });
          return release;
        },
      };

      // Block every external request, so a bad URL cannot reach production services.
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== new URL(baseURL).origin) {
          unexpected.push(request.url());
          return route.abort();
        }
        if (!url.pathname.startsWith('/api/')) return route.continue();

        const method = request.method();
        const path = url.pathname;
        const body = await readRequestBody(request);
        requests.push({ method, path, body });
        const reply = (status, data) =>
          route.fulfill({
            status,
            ...(status === 204
              ? {}
              : { contentType: 'application/json', body: JSON.stringify(data) }),
          });
        const response = queued.get(`${method} ${path}`)?.shift();
        if (response?.wait) await response.wait;
        if (response?.status) return reply(response.status, response.body);

        if (method === 'GET' && path === '/api/auth/me') {
          return reply(
            state.signedIn ? 200 : 401,
            state.signedIn ? { user: state.user } : { message: 'You need to log in.' },
          );
        }
        if (method === 'POST' && path === '/api/auth/login') {
          if (body.username !== 'journaler' || body.password !== 'test-password') {
            return reply(401, { message: 'Invalid username or password.' });
          }
          state.signedIn = true;
          return reply(200, { user: state.user });
        }
        if (method === 'POST' && path === '/api/auth/register') {
          state.signedIn = true;
          state.user.username = body.username;
          return reply(201, { user: state.user });
        }
        if (method === 'POST' && path === '/api/auth/logout') {
          state.signedIn = false;
          return reply(200, {});
        }
        if (!state.signedIn) return reply(401, { message: 'You need to log in.' });
        if (method === 'POST' && path === '/api/auth/encryption') {
          state.encryptionSetup = body;
          return reply(200, { message: 'Encryption setup saved.' });
        }
        if (method === 'GET' && path === '/api/auth/encryption') {
          if (!state.encryptionSetup) {
            return reply(404, { message: 'Encryption setup has not been created.' });
          }
          return reply(200, { ...state.encryptionSetup, encryptionVersion: 1 });
        }
        if (method === 'GET' && path === '/api/entries') {
          return reply(200, { entries: state.entries });
        }
        if (method === 'GET' && path === '/api/entries/recently-deleted') {
          const entries = state.deletedEntries.map(
            ({ id, title, date, expiresAt, content, encryptedPayload }) =>
              encryptedPayload
                ? { id, expiresAt, encryptedPayload }
                : {
                    id,
                    title,
                    date,
                    expiresAt,
                    preview: previewEntryContent(content),
                  },
          );
          return reply(200, { entries });
        }
        const imageMatch = path.match(/^\/api\/entries\/([^/]+)\/images\/(\d+)$/);
        if (imageMatch && method === 'GET') {
          const entry = state.entries.find((item) => item.id === decodeURIComponent(imageMatch[1]));
          const imageUrl = entry?.images?.[Number(imageMatch[2])];
          const bytes = state.encryptedImages.get(imageUrl);
          if (!bytes) return reply(404, { message: 'Journal image not found.' });
          return route.fulfill({
            status: 200,
            contentType: 'application/octet-stream',
            body: bytes,
          });
        }
        if (method === 'POST' && path === '/api/entries') {
          const images = body.files.map((file) => {
            const imageUrl = `https://res.cloudinary.com/test/raw/upload/v1/muse/entries/${state.encryptedImages.size}.bin`;
            state.encryptedImages.set(imageUrl, Buffer.from(file.bytes, 'base64'));
            return imageUrl;
          });
          const { files, ...fields } = body;
          const entry = {
            ...fields,
            images,
            id: 'created-entry',
            createdAt: '2026-10-14T12:00:00Z',
            updatedAt: '2026-10-14T12:00:00Z',
          };
          state.entries.unshift(entry);
          return reply(201, { entry });
        }
        const restore = path.match(/^\/api\/entries\/([^/]+)\/restore$/);
        if (restore && method === 'POST') {
          const id = decodeURIComponent(restore[1]);
          const deleted = state.deletedEntries.find((entry) => entry.id === id);
          if (!deleted) return reply(404, { message: 'Deleted journal entry not found.' });
          const { expiresAt, ...entry } = deleted;
          state.deletedEntries = state.deletedEntries.filter((item) => item.id !== id);
          state.entries.push(entry);
          return reply(200, { entry });
        }
        const permanent = path.match(/^\/api\/entries\/([^/]+)\/permanent$/);
        if (permanent && method === 'DELETE') {
          const id = decodeURIComponent(permanent[1]);
          if (!state.deletedEntries.some((entry) => entry.id === id)) {
            return reply(404, { message: 'Deleted journal entry not found.' });
          }
          state.deletedEntries = state.deletedEntries.filter((entry) => entry.id !== id);
          return reply(204);
        }
        const match = path.match(/^\/api\/entries\/([^/]+)$/);
        if (match && ['GET', 'PUT', 'DELETE'].includes(method)) {
          const entry = state.entries.find((item) => item.id === decodeURIComponent(match[1]));
          if (!entry) return reply(404, { message: 'Journal entry not found.' });
          if (method === 'PUT') {
            const { migrateLegacy, files, ...update } = body;
            Object.assign(entry, update);
            if (files.length) {
              const addedImages = files.map((file) => {
                const imageUrl = `https://res.cloudinary.com/test/raw/upload/v1/muse/entries/${state.encryptedImages.size}.bin`;
                state.encryptedImages.set(imageUrl, Buffer.from(file.bytes, 'base64'));
                return imageUrl;
              });
              entry.images = [...(update.images || entry.images), ...addedImages];
            }
            if (!migrateLegacy) entry.updatedAt = '2026-10-14T18:45:00Z';
            if (body.encryptedPayload) {
              delete entry.title;
              delete entry.date;
              delete entry.content;
            }
          }
          if (method === 'DELETE') {
            state.entries = state.entries.filter((item) => item.id !== entry.id);
            state.deletedEntries.push({
              ...entry,
              expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
            });
            return reply(204);
          }
          return reply(200, { entry });
        }
        unexpected.push(`${method} ${path}`);
        return reply(500, { message: 'Unexpected test request.' });
      });

      await use(state);
      expect(
        unexpected,
        'All API requests must be mocked; external requests are forbidden',
      ).toEqual([]);
    },
    { auto: true },
  ],
  browserErrors: [
    async ({ page }, use) => {
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await use();
      expect(errors, 'The UI should not throw browser errors').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export async function unlockJournal(page, passphrase = 'test-password') {
  await page.getByLabel('Password', { exact: true }).fill(passphrase);
  await page.getByRole('button', { name: 'Unlock journal', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Unlock your journal' })).toHaveCount(0);
}

export function expectEncryptedPayload(body) {
  expect(body.encryptedPayload).toMatchObject({
    version: 1,
    algorithm: 'AES-GCM',
  });
  expect(body.encryptedPayload.iv).toEqual(expect.any(String));
  expect(body.encryptedPayload.ciphertext).toEqual(expect.any(String));
  expect(body.title).toBeUndefined();
  expect(body.date).toBeUndefined();
  expect(body.content).toBeUndefined();
}

export async function gotoUnlocked(page, path) {
  await page.goto(path);
  await unlockJournal(page);
  if (path === '/') {
    await expect(page.locator('.journal-list, .journal-empty')).toBeVisible();
  } else if (path === '/entries/new') {
    await expect(page.getByRole('heading', { name: 'New journal entry' })).toBeVisible();
  } else if (path === '/entries/recently-deleted') {
    await expect(page.getByRole('heading', { name: 'Recently Deleted' })).toBeVisible();
  } else if (/\/edit$/.test(path)) {
    await expect(page.getByRole('heading', { name: 'Edit journal entry' })).toBeVisible();
  } else if (/^\/entries\/[^/]+$/.test(path)) {
    await expect(page.locator('.entry-detail, [role="alert"]')).toBeVisible();
  }
}

export async function fillEntryForm(
  page,
  {
    title = 'A new memory',
    date = '2026-10-15',
    content = 'The first paragraph.\n\nThe second paragraph.',
  } = {},
) {
  await page.getByLabel('Title', { exact: true }).fill(title);
  await page.getByLabel('Date', { exact: true }).fill(date);
  await page.getByLabel('Written content').fill(content);
  return { title, date, content };
}

export function unsavedDialog(page) {
  return page.getByRole('dialog', { name: 'Leave without saving?' });
}
