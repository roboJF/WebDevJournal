import assert from 'node:assert/strict';
import { once } from 'node:events';
import { webcrypto } from 'node:crypto';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import { Entry } from '../src/models/Entry.js';
import { User } from '../src/models/User.js';

// Exercise the HTTP routes without connecting to or changing a real database.
Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/muse_test',
  JWT_SECRET: 'test-only-secret-for-journal-entry-route-checks',
  CLIENT_ORIGIN: 'http://localhost:5173',
  COOKIE_NAME: 'muse_test_token',
  TRUST_PROXY: '0',
  BCRYPT_ROUNDS: '4',
});

const { default: app } = await import('../src/app.js');
const { signToken } = await import('../src/utils/token.js');
// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Recovery test fixtures and checks for soft deletion, ownership,
// restoration and expiry.
// Request context: Recently Deleted with automatic permanent deletion after 30 days.
// Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
const { purgeExpiredEntries } = await import('../src/controllers/entries.controller.js');
const { cloudinary } = await import('../src/middleware/upload.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}/api/entries`;
const owner = '111111111111111111111111';
const otherUser = '222222222222222222222222';
const validEntry = {
  title: 'A good day',
  date: '2026-10-13',
  content: 'Some thoughts.\nAnother line.',
};
const testEncryptionKey = await webcrypto.subtle.generateKey(
  { name: 'AES-GCM', length: 256 },
  false,
  ['encrypt'],
);

async function encryptTestEntry(body) {
  const { title, date, content, ...metadata } = body;
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await webcrypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    testEncryptionKey,
    new TextEncoder().encode(JSON.stringify({ title, date, content })),
  );
  return {
    ...metadata,
    encryptedPayload: {
      version: 1,
      algorithm: 'AES-GCM',
      iv: Buffer.from(iv).toString('base64'),
      ciphertext: Buffer.from(ciphertext).toString('base64'),
    },
  };
}
let stored;

function matches(entry, query) {
  return (
    (!query._id || entry.id === query._id.toString()) &&
    (!query.user || entry.user.toString() === query.user) &&
    (query.expiresAt === null ? !entry.expiresAt : true) &&
    (!query.expiresAt?.$gt || entry.expiresAt > query.expiresAt.$gt) &&
    (!query.expiresAt?.$lte || (entry.expiresAt && entry.expiresAt <= query.expiresAt.$lte)) &&
    (!(query.expiresAt instanceof Date) || +entry.expiresAt === +query.expiresAt) &&
    (query['encryptedPayload.ciphertext']?.$exists !== false ||
      !entry.encryptedPayload?.ciphertext) &&
    (!query.purging?.$ne || !entry.purging) &&
    (query.purging !== true || entry.purging === true)
  );
}

beforeEach(() => {
  stored = [];
  mock.method(cloudinary.uploader, 'destroy', async () => ({ result: 'ok' }));
  mock.method(User, 'findById', async (id) => ({ id }));
  mock.method(Entry, 'create', async (data) => {
    const timestamp = new Date();
    const entry = new Entry({ ...data, createdAt: timestamp, updatedAt: timestamp });
    await entry.validate();
    stored.push(entry);
    return entry;
  });
  mock.method(Entry, 'find', (query) => {
    let order = {};
    const results = () => {
      const found = stored.filter((entry) => matches(entry, query));
      return found.sort((left, right) => {
        for (const [field, direction] of Object.entries(order)) {
          const a = left[field];
          const b = right[field];
          if (a === b) continue;
          if (a === undefined) return 1;
          if (b === undefined) return -1;
          if (a < b) return -direction;
          if (a > b) return direction;
        }
        return 0;
      });
    };
    return {
      sort(value) {
        order = value;
        return this;
      },
      select() {
        return this;
      },
      lean() {
        return Promise.resolve(results());
      },
      cursor: results,
      then(resolve, reject) {
        return Promise.resolve(results()).then(resolve, reject);
      },
    };
  });
  mock.method(
    Entry,
    'findOne',
    async (query) => stored.find((entry) => matches(entry, query)) ?? null,
  );
  mock.method(Entry, 'findOneAndUpdate', (query, update, options) => {
    const execute = async () => {
      const index = stored.findIndex((entry) => matches(entry, query));
      if (index === -1) return null;
      const previous = stored[index];
      const data = { ...previous.toObject(), ...update.$set };
      for (const field of Object.keys(update.$unset ?? {})) delete data[field];
      const updated = new Entry(data);
      if (options.runValidators) await updated.validate();
      if (options.timestamps !== false) updated.updatedAt = new Date();
      stored[index] = updated;
      return options.returnDocument === 'after' ? updated : previous;
    };
    const result = execute();
    result.select = () => result;
    return result;
  });
  mock.method(Entry, 'deleteOne', async (query) => {
    const index = stored.findIndex((entry) => matches(entry, query));
    if (index !== -1) stored.splice(index, 1);
  });
});

afterEach(() => mock.restoreAll());
after(() => new Promise((resolve) => server.close(resolve)));

async function request({ method = 'GET', body, rawBody = false, user = owner, path = '' } = {}) {
  const requestBody =
    body && !rawBody && ['title', 'date', 'content'].some((field) => field in body)
      ? await encryptTestEntry(body)
      : body;
  return fetch(`${base}${path}`, {
    method,
    headers: {
      ...(user ? { Cookie: `muse_test_token=${signToken(user)}` } : {}),
      ...(requestBody !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: requestBody === undefined ? undefined : JSON.stringify(requestBody),
  });
}

async function uploadRequest({ path = '', images = [], fileCount = 1, method = 'POST' } = {}) {
  const form = new FormData();
  const { encryptedPayload } = await encryptTestEntry(validEntry);
  form.append('encryptedPayload', JSON.stringify(encryptedPayload));
  form.append('images', JSON.stringify(images));
  const imageBytes = Buffer.concat([Buffer.from('MUSEIMG1'), Buffer.alloc(40, 1)]);
  const blob = new Blob([imageBytes], { type: 'application/octet-stream' });
  for (let index = 0; index < fileCount; index++) {
    form.append('images', blob, `image-${index}.enc`);
  }
  return fetch(`${base}${path}`, {
    method,
    headers: { Cookie: `muse_test_token=${signToken(owner)}` },
    body: form,
  });
}

function mockUploadedImage(imageUrl) {
  return mock.method(cloudinary.uploader, 'upload_stream', (_options, callback) => ({
    end() {
      callback(null, { secure_url: imageUrl });
    },
  }));
}

test('all entry operations require login', async () => {
  assert.equal((await request({ user: null })).status, 401);
  assert.equal((await request({ user: null, path: `/${owner}` })).status, 401);
  assert.equal((await request({ user: null, path: `/${owner}/images/0` })).status, 401);
  assert.equal((await request({ method: 'POST', user: null, body: validEntry })).status, 401);
  assert.equal(
    (await request({ method: 'PUT', user: null, path: `/${owner}`, body: validEntry })).status,
    401,
  );
  assert.equal(stored.length, 0);
  assert.equal((await request({ method: 'DELETE', user: null, path: `/${owner}` })).status, 401);
  assert.equal((await request({ user: null, path: '/recently-deleted' })).status, 401);
  assert.equal(
    (await request({ method: 'POST', user: null, path: `/${owner}/restore` })).status,
    401,
  );
  assert.equal(
    (await request({ method: 'DELETE', user: null, path: `/${owner}/permanent` })).status,
    401,
  );
});

test('encrypted image bytes are fetched only for the owning user', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const saved = (await created.json()).entry;
  const imageUrl =
    'https://res.cloudinary.com/demo/raw/upload/v123/muse/entries/encrypted-image.bin';
  const imageBytes = Buffer.concat([Buffer.from('MUSEIMG1'), Buffer.alloc(40, 1)]);
  stored[0].images = [imageUrl];
  const originalFetch = globalThis.fetch;
  let cloudinaryFetchCount = 0;
  mock.method(globalThis, 'fetch', async (url, ...args) => {
    if (url === imageUrl) {
      cloudinaryFetchCount += 1;
      return new Response(imageBytes, { status: 200 });
    }
    return originalFetch(url, ...args);
  });

  const response = await request({ path: `/${saved.id}/images/0` });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/octet-stream/);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), imageBytes);

  const unauthorized = await request({
    user: otherUser,
    path: `/${saved.id}/images/0`,
  });
  assert.equal(unauthorized.status, 404);
  assert.deepEqual(await unauthorized.json(), { message: 'Journal image not found.' });
  assert.equal(cloudinaryFetchCount, 1);
});

test('rejects plaintext and malformed encrypted image uploads before storage', async () => {
  for (const [mimeType, bytes] of [
    ['image/png', 'plaintext image'],
    ['application/octet-stream', 'not an encrypted image'],
  ]) {
    const form = new FormData();
    const payload = await encryptTestEntry(validEntry);
    form.append('encryptedPayload', JSON.stringify(payload.encryptedPayload));
    form.append('images', new Blob([bytes], { type: mimeType }), 'image.bin');

    const response = await fetch(base, {
      method: 'POST',
      headers: { Cookie: `muse_test_token=${signToken(owner)}` },
      body: form,
    });

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { message: 'Images must be encrypted before upload.' });
    assert.equal(stored.length, 0);
  }
});

test('stores encrypted attachments in Cloudinary as raw .enc files', async () => {
  const imageBytes = Buffer.concat([Buffer.from('MUSEIMG1'), Buffer.alloc(40, 1)]);
  const form = new FormData();
  const { encryptedPayload } = await encryptTestEntry(validEntry);
  form.append('encryptedPayload', JSON.stringify(encryptedPayload));
  form.append('images', new Blob([imageBytes], { type: 'application/octet-stream' }), 'image.bin');

  const imageUrl = 'https://res.cloudinary.com/demo/raw/upload/v123/muse/entries/image.enc';
  const upload = mock.method(cloudinary.uploader, 'upload_stream', (_options, callback) => ({
    end(bytes) {
      assert.deepEqual(bytes, imageBytes);
      callback(null, { secure_url: imageUrl });
    },
  }));

  const response = await fetch(base, {
    method: 'POST',
    headers: { Cookie: `muse_test_token=${signToken(owner)}` },
    body: form,
  });

  assert.equal(response.status, 201);
  assert.equal(upload.mock.callCount(), 1);
  const [options] = upload.mock.calls[0].arguments;
  assert.equal(options.resource_type, 'raw');
  assert.match(options.public_id, /\.enc$/);
  assert.deepEqual((await response.json()).entry.images, [imageUrl]);
});

test('reads a saved entry by ID with its encrypted payload', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const saved = (await created.json()).entry;
  const response = await request({ path: `/${saved.id}` });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).entry, saved);
  assert.equal(saved.title, undefined);
  assert.equal(saved.date, undefined);
  assert.equal(saved.content, undefined);
  assert.equal(saved.encryptedPayload.algorithm, 'AES-GCM');
});

test('another user’s entry and a missing entry return the same 404 response', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const saved = (await created.json()).entry;
  const otherResponse = await request({ user: otherUser, path: `/${saved.id}` });
  const missingResponse = await request({ path: '/333333333333333333333333' });
  assert.equal(otherResponse.status, 404);
  assert.equal(missingResponse.status, 404);
  assert.deepEqual(await otherResponse.json(), await missingResponse.json());
});

test('malformed entry IDs return 404 without querying MongoDB', async () => {
  const response = await request({ path: '/not-an-entry-id' });
  assert.equal(response.status, 404);
  assert.equal((await response.json()).message, 'Journal entry not found.');
  assert.equal(Entry.findOne.mock.callCount(), 0);
});

test('creates an encrypted entry for the authenticated user without storing plaintext', async () => {
  const response = await request({
    method: 'POST',
    body: { ...validEntry, user: otherUser },
  });
  assert.equal(response.status, 201);
  const { entry } = await response.json();
  assert.equal(entry.title, undefined);
  assert.equal(entry.date, undefined);
  assert.equal(entry.content, undefined);
  assert.equal(entry.encryptedPayload.algorithm, 'AES-GCM');
  assert.equal(stored[0].title, undefined);
  assert.equal(stored[0].date, undefined);
  assert.equal(stored[0].content, undefined);
  assert.ok(entry.id);
  assert.ok(entry.createdAt);
  assert.equal(entry.updatedAt, entry.createdAt);
  assert.equal(stored[0].user.toString(), owner);
  assert.equal(entry.user, undefined);
  assert.equal(entry.__v, undefined);
});

test('listing returns only the current user’s encrypted entries', async () => {
  await request({ method: 'POST', body: { ...validEntry, date: '2026-10-10' } });
  await request({
    method: 'POST',
    user: otherUser,
    body: { ...validEntry, title: 'Private to another user' },
  });
  await request({ method: 'POST', body: validEntry });
  const response = await request();
  assert.equal(response.status, 200);
  const { entries } = await response.json();
  assert.equal(entries.length, 2);
  assert.ok(entries.every((entry) => entry.encryptedPayload?.algorithm === 'AES-GCM'));
  const otherResponse = await request({ user: otherUser });
  const otherEntries = (await otherResponse.json()).entries;
  assert.equal(otherEntries.length, 1);
  assert.equal(otherEntries[0].title, undefined);
  assert.ok(otherEntries[0].encryptedPayload);
});

test('rejects plaintext and malformed encrypted payloads without saving anything', async () => {
  for (const [field, value] of [
    ['title', '   '],
    ['title', 'x'.repeat(201)],
    ['title', '🌻'.repeat(101)],
    ['title', {}],
    ['date', '2026-02-30'],
    ['date', '2026-13-01'],
    ['date', '0000-01-01'],
    ['date', '2026-10-13T12:00:00Z'],
    ['date', ''],
    ['content', ' \n '],
    ['content', []],
    ['content', 'x'.repeat(100001)],
    ['content', '🌻'.repeat(50001)],
  ]) {
    const response = await request({
      method: 'POST',
      body: { ...validEntry, [field]: value },
      rawBody: true,
    });
    assert.equal(response.status, 400, `${field}: ${String(value).slice(0, 30)}`);
    assert.ok((await response.json()).errors.encryptedPayload);
  }
  const missingFields = await request({ method: 'POST', body: {} });
  assert.equal(missingFields.status, 400);
  assert.ok((await missingFields.json()).errors.encryptedPayload);
  const malformedEnvelope = await request({
    method: 'POST',
    body: { encryptedPayload: { version: 2, algorithm: 'AES-GCM', iv: 'a', ciphertext: 'b' } },
  });
  assert.equal(malformedEnvelope.status, 400);
  assert.equal(stored.length, 0);
});

test('accepts encrypted Unicode entries within the request limit', async () => {
  const content = '🌻'.repeat(15000);
  const response = await request({
    method: 'POST',
    body: { ...validEntry, date: '2028-02-29', content },
  });
  assert.equal(response.status, 201);
  const { entry } = await response.json();
  assert.ok(entry.encryptedPayload.ciphertext);
  assert.equal(entry.content, undefined);
});

test('oversized requests receive a readable 413 response', async () => {
  const response = await request({
    method: 'POST',
    body: { ...validEntry, content: 'x'.repeat(1100000) },
  });
  assert.equal(response.status, 413);
  assert.match((await response.json()).message, /too large/i);
  assert.equal(stored.length, 0);
});

test('updates the owner’s entry while preserving its ID, owner, and creation date', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const original = (await created.json()).entry;
  const response = await request({
    method: 'PUT',
    path: `/${original.id}`,
    body: {
      title: 'An updated day',
      date: '2026-10-14',
      user: otherUser,
      _id: otherUser,
      createdAt: '2000-01-01T00:00:00.000Z',
      updatedAt: '2000-01-01T00:00:00.000Z',
    },
  });
  assert.equal(response.status, 200);
  const { entry } = await response.json();
  assert.equal(entry.id, original.id);
  assert.equal(entry.createdAt, original.createdAt);
  assert.equal(entry.updatedAt, stored[0].updatedAt.toISOString());
  assert.ok(Date.parse(entry.updatedAt) >= Date.parse(original.updatedAt));
  assert.notEqual(entry.updatedAt, '2000-01-01T00:00:00.000Z');
  assert.equal(entry.title, undefined);
  assert.equal(entry.date, undefined);
  assert.equal(entry.content, undefined);
  assert.ok(entry.encryptedPayload);
  assert.equal(stored[0].title, undefined);
  assert.equal(stored[0].date, undefined);
  assert.equal(stored[0].content, undefined);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].user.toString(), owner);
  assert.deepEqual((await (await request({ path: `/${original.id}` })).json()).entry, entry);
});

test('migrates a legacy entry to ciphertext without changing its last-modified timestamp', async () => {
  const legacyUpdatedAt = new Date('2026-10-14T16:30:00.000Z');
  const legacy = new Entry({
    ...validEntry,
    user: owner,
    createdAt: new Date('2026-10-13T12:00:00.000Z'),
    updatedAt: legacyUpdatedAt,
  });
  stored.push(legacy);

  const response = await request({
    method: 'PUT',
    path: `/${legacy.id}`,
    body: { ...validEntry, migrateLegacy: true },
  });

  assert.equal(response.status, 200);
  const { entry } = await response.json();
  assert.ok(entry.encryptedPayload);
  assert.equal(entry.title, undefined);
  assert.equal(entry.date, undefined);
  assert.equal(entry.content, undefined);
  assert.equal(entry.updatedAt, legacyUpdatedAt.toISOString());
  assert.equal(stored[0].title, undefined);
  assert.equal(stored[0].date, undefined);
  assert.equal(stored[0].content, undefined);
  assert.deepEqual(
    Entry.findOneAndUpdate.mock.calls[0].arguments[0]['encryptedPayload.ciphertext'],
    { $exists: false },
  );
});

test('repeated legacy migration requests return the already-encrypted entry unchanged', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const original = (await created.json()).entry;

  const response = await request({
    method: 'PUT',
    path: `/${original.id}`,
    body: { ...validEntry, migrateLegacy: true },
  });

  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).entry, original);
  assert.equal(Entry.findOneAndUpdate.mock.callCount(), 0);
});

test('updating an entry with a removed image list does not retain removed image URLs', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const original = (await created.json()).entry;
  stored[0].images = [
    'https://res.cloudinary.com/demo/image/upload/v123/muse/entries/keep.jpg',
    'https://res.cloudinary.com/demo/image/upload/v123/muse/entries/remove.jpg',
  ];

  const response = await request({
    method: 'PUT',
    path: `/${original.id}`,
    body: {
      ...validEntry,
      images: ['https://res.cloudinary.com/demo/image/upload/v123/muse/entries/keep.jpg'],
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(stored[0].images, [
    'https://res.cloudinary.com/demo/image/upload/v123/muse/entries/keep.jpg',
  ]);
});

test('replacing an attachment saves the new URL before deleting the old raw asset', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const { entry } = await created.json();
  const baseUrl = 'https://res.cloudinary.com/demo/raw/upload/v123/muse/entries';
  const keptImage = `${baseUrl}/keep.enc`;
  const newImage = `${baseUrl}/new.enc`;
  stored[0].images = [keptImage, `${baseUrl}/old.enc`];
  const upload = mockUploadedImage(newImage);
  let savedImagesAtDeletion;
  cloudinary.uploader.destroy.mock.mockImplementationOnce(async () => {
    savedImagesAtDeletion = [...stored[0].images];
    return { result: 'ok' };
  });

  const response = await uploadRequest({ method: 'PUT', path: `/${entry.id}`, images: [keptImage] });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).entry.images, [keptImage, newImage]);
  assert.equal(upload.mock.callCount(), 1);
  assert.deepEqual(savedImagesAtDeletion, [keptImage, newImage]);
  assert.deepEqual(
    cloudinary.uploader.destroy.mock.calls.map((call) => call.arguments),
    [['muse/entries/old.enc', { resource_type: 'raw', invalidate: true }]],
  );
});

test('a failed entry save removes the attachment uploaded for that entry', async () => {
  const imageUrl = 'https://res.cloudinary.com/demo/raw/upload/v123/muse/entries/unused.enc';
  const upload = mockUploadedImage(imageUrl);
  mock.method(console, 'error', () => {});
  Entry.create.mock.mockImplementationOnce(async () => {
    throw new Error('Simulated database write failure');
  });

  const response = await uploadRequest();
  assert.equal(response.status, 500);
  assert.equal(stored.length, 0);
  assert.equal(upload.mock.callCount(), 1);
  assert.deepEqual(
    cloudinary.uploader.destroy.mock.calls.map((call) => call.arguments),
    [['muse/entries/unused.enc', { resource_type: 'raw', invalidate: true }]],
  );
});

test('images linked to a saved entry survive a lost database response', async () => {
  const imageUrl = 'https://res.cloudinary.com/demo/raw/upload/v123/muse/entries/linked.enc';
  mockUploadedImage(imageUrl);
  mock.method(console, 'error', () => {});
  Entry.create.mock.mockImplementationOnce(async (fields) => {
    stored.push(new Entry(fields));
    throw new Error('Simulated lost database response');
  });

  const response = await uploadRequest();
  assert.equal(response.status, 500);
  assert.deepEqual(stored[0].images, [imageUrl]);
  assert.equal(cloudinary.uploader.destroy.mock.callCount(), 0);
});

test('a failed attachment upload cleans up another attachment that finishes later', async () => {
  const imageUrl = 'https://res.cloudinary.com/demo/raw/upload/v123/muse/entries/unused.enc';
  let uploadCount = 0;
  mock.method(console, 'error', () => {});
  mock.method(cloudinary.uploader, 'upload_stream', (_options, callback) => {
    const firstUpload = uploadCount++ === 0;
    return {
      end() {
        if (firstUpload) {
          setImmediate(() => callback(null, { secure_url: imageUrl }));
        } else {
          callback(new Error('Simulated attachment upload failure'));
        }
      },
    };
  });

  const response = await uploadRequest({ fileCount: 2 });
  assert.equal(response.status, 500);
  assert.equal(stored.length, 0);
  assert.deepEqual(
    cloudinary.uploader.destroy.mock.calls.map((call) => call.arguments),
    [['muse/entries/unused.enc', { resource_type: 'raw', invalidate: true }]],
  );
});

test('a failed entry edit discards the new attachment and keeps existing attachments', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const { entry } = await created.json();
  const baseUrl = 'https://res.cloudinary.com/demo/raw/upload/v123/muse/entries';
  const keptImage = `${baseUrl}/keep.enc`;
  stored[0].images = [keptImage];
  mockUploadedImage(`${baseUrl}/unused.enc`);
  mock.method(console, 'error', () => {});
  Entry.findOneAndUpdate.mock.mockImplementationOnce(async () => {
    throw new Error('Simulated database write failure');
  });

  const response = await uploadRequest({ method: 'PUT', path: `/${entry.id}` });
  assert.equal(response.status, 500);
  assert.deepEqual(stored[0].images, [keptImage]);
  assert.deepEqual(
    cloudinary.uploader.destroy.mock.calls.map((call) => call.arguments),
    [['muse/entries/unused.enc', { resource_type: 'raw', invalidate: true }]],
  );
});

test('uploading more than five attachments returns a readable validation error', async () => {
  mock.method(console, 'error', () => {});
  const upload = mockUploadedImage('https://res.cloudinary.com/demo/raw/upload/v123/unused.enc');
  const response = await uploadRequest({ fileCount: 6 });
  const { message } = await response.json();

  assert.equal(stored.length, 0);
  assert.equal(upload.mock.callCount(), 0);
  assert.equal(response.status, 400);
  assert.equal(message, 'Choose up to 5 images per save.');
});

test('updating another user’s entry or a missing entry returns 404 without changing data', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const original = (await created.json()).entry;
  const body = { ...validEntry, title: 'Unauthorized change', user: otherUser };
  const otherResponse = await request({
    method: 'PUT',
    user: otherUser,
    path: `/${original.id}`,
    body,
  });
  const missingResponse = await request({ method: 'PUT', path: '/333333333333333333333333', body });
  assert.equal(otherResponse.status, 404);
  assert.equal(missingResponse.status, 404);
  assert.deepEqual(await otherResponse.json(), await missingResponse.json());
  assert.equal(stored[0].title, original.title);
  assert.equal(stored.length, 1);
});

test('invalid edits produce field errors and leave the saved entry untouched', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const original = (await created.json()).entry;
  for (const [field, value] of [
    ['encryptedPayload', { version: 2, algorithm: 'AES-GCM', iv: 'a', ciphertext: 'b' }],
    ['encryptedPayload', { version: 1, algorithm: 'AES-CBC', iv: 'a', ciphertext: 'b' }],
    ['encryptedPayload', { version: 1, algorithm: 'AES-GCM', iv: '', ciphertext: 'b' }],
    ['encryptedPayload', { version: 1, algorithm: 'AES-GCM', iv: 'a', ciphertext: '' }],
  ]) {
    const response = await request({
      method: 'PUT',
      path: `/${original.id}`,
      body: { [field]: value },
      rawBody: true,
    });
    assert.equal(response.status, 400);
    assert.ok((await response.json()).errors.encryptedPayload);
  }
  const incomplete = await request({
    method: 'PUT',
    path: `/${original.id}`,
    body: { title: 'Missing fields' },
    rawBody: true,
  });
  assert.equal(incomplete.status, 400);
  assert.deepEqual((await (await request({ path: `/${original.id}` })).json()).entry, original);
  assert.equal(Entry.findOneAndUpdate.mock.callCount(), 0);
});

test('malformed IDs cannot update entries', async () => {
  const response = await request({ method: 'PUT', path: '/not-an-entry-id', body: validEntry });
  assert.equal(response.status, 404);
  assert.equal(Entry.findOneAndUpdate.mock.callCount(), 0);
});

test('the entry list reflects an updated encrypted payload without exposing its contents', async () => {
  const first = await request({ method: 'POST', body: { ...validEntry, date: '2026-10-10' } });
  const original = (await first.json()).entry;
  await request({ method: 'POST', body: validEntry });
  const updated = { title: 'New title', date: '2026-10-15', content: 'New preview content' };
  const response = await request({ method: 'PUT', path: `/${original.id}`, body: updated });
  assert.equal(response.status, 200);
  const { entries } = await (await request()).json();
  const listed = entries.find((entry) => entry.id === original.id);
  assert.ok(listed);
  assert.ok(listed.encryptedPayload);
  assert.equal(listed.title, undefined);
  assert.equal(listed.date, undefined);
  assert.equal(listed.content, undefined);
});

test('moves an entry to Recently Deleted and only lets its owner restore it intact', async () => {
  const content = `A memory.\n\n${'🌻'.repeat(155)} Hidden beyond the preview.`;
  const created = await request({ method: 'POST', body: { ...validEntry, content } });
  const entry = (await created.json()).entry;
  const otherCreated = await request({
    method: 'POST',
    body: { ...validEntry, title: 'Keep this entry' },
  });
  const kept = (await otherCreated.json()).entry;
  const images = ['https://res.cloudinary.com/demo/image/upload/v123/muse/entries/keep.jpg'];
  stored[0].images = images;
  const before = Date.now();
  const response = await request({ method: 'DELETE', path: `/${entry.id}` });
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
  assert.equal(stored.length, 2);
  const retentionMs = 30 * 24 * 60 * 60 * 1000;
  assert.ok(+stored[0].expiresAt >= before + retentionMs);
  assert.ok(+stored[0].expiresAt <= Date.now() + retentionMs);
  assert.equal((await request({ path: `/${entry.id}` })).status, 404);
  assert.equal(
    (await request({ method: 'PUT', path: `/${entry.id}`, body: validEntry })).status,
    404,
  );
  assert.equal((await request({ method: 'DELETE', path: `/${entry.id}` })).status, 404);
  assert.deepEqual(
    (await (await request()).json()).entries.map((item) => item.id),
    [kept.id],
  );
  const deleted = await request({ path: '/recently-deleted' });
  assert.equal(deleted.status, 200);
  const [deletedEntry] = (await deleted.json()).entries;
  assert.equal(deletedEntry.id, entry.id);
  assert.equal(deletedEntry.expiresAt, stored[0].expiresAt.toISOString());
  assert.deepEqual(deletedEntry.encryptedPayload, entry.encryptedPayload);
  assert.equal(deletedEntry.title, undefined);
  assert.equal(deletedEntry.date, undefined);
  assert.equal(deletedEntry.preview, undefined);
  const others = await request({ path: '/recently-deleted', user: otherUser });
  assert.deepEqual((await others.json()).entries, []);
  const restore = { method: 'POST', path: `/${entry.id}/restore` };
  assert.equal((await request({ ...restore, user: otherUser })).status, 404);
  const restored = await request(restore);
  assert.equal(restored.status, 200);
  assert.deepEqual((await restored.json()).entry, { ...entry, images });
  assert.equal((await request(restore)).status, 404);
  assert.deepEqual((await (await request({ path: '/recently-deleted' })).json()).entries, []);
});

test('only the owner can permanently delete a recently deleted entry and its attachment', async () => {
  const active = new Entry({ ...validEntry, user: owner });
  const expiresAt = new Date(Date.now() + 60_000);
  const kept = new Entry({ ...validEntry, user: owner, expiresAt });
  const deleted = new Entry({
    ...validEntry,
    user: owner,
    expiresAt,
    images: ['https://res.cloudinary.com/demo/image/upload/v123/muse/entries/remove.jpg'],
  });
  stored.push(active, kept, deleted);

  const remove = { method: 'DELETE', path: `/${deleted.id}/permanent` };
  assert.equal((await request({ ...remove, user: otherUser })).status, 404);
  assert.equal((await request({ ...remove, path: `/${active.id}/permanent` })).status, 404);
  assert.equal(cloudinary.uploader.destroy.mock.callCount(), 0);

  const response = await request(remove);
  assert.equal(response.status, 204);
  assert.equal(await response.text(), '');
  assert.deepEqual(
    cloudinary.uploader.destroy.mock.calls.map((call) => call.arguments),
    [['muse/entries/remove', { resource_type: 'image', invalidate: true }]],
  );
  assert.deepEqual(
    stored.map(({ id }) => id),
    [active.id, kept.id],
  );
  assert.equal((await request({ method: 'POST', path: `/${deleted.id}/restore` })).status, 404);
  assert.equal((await request(remove)).status, 404);
});

test('permanent deletion stays irreversible if attachment cleanup needs a retry', async () => {
  const deleted = new Entry({
    ...validEntry,
    user: owner,
    expiresAt: new Date(Date.now() + 60_000),
    images: ['https://res.cloudinary.com/demo/image/upload/v123/muse/entries/remove.jpg'],
  });
  stored.push(deleted);
  mock.method(console, 'error', () => {});
  let restoreStatus;
  cloudinary.uploader.destroy.mock.mockImplementationOnce(async () => {
    const restore = await request({ method: 'POST', path: `/${deleted.id}/restore` });
    restoreStatus = restore.status;
    return { result: 'error' };
  });

  const response = await request({ method: 'DELETE', path: `/${deleted.id}/permanent` });
  assert.equal(response.status, 202);
  assert.equal(restoreStatus, 404);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].content, undefined);
  assert.deepEqual((await (await request({ path: '/recently-deleted' })).json()).entries, []);

  await purgeExpiredEntries();
  assert.equal(stored.length, 0);
  assert.equal(cloudinary.uploader.destroy.mock.callCount(), 2);
});

test('expired entries cannot be restored and the cleanup removes only expired entries', async () => {
  const expired = new Entry({
    ...validEntry,
    user: owner,
    expiresAt: new Date(Date.now() - 1),
    images: ['https://res.cloudinary.com/demo/raw/upload/v123/muse/entries/expired.enc'],
  });
  const recoverable = new Entry({
    ...validEntry,
    user: owner,
    expiresAt: new Date(Date.now() + 60_000),
    images: ['https://res.cloudinary.com/demo/raw/upload/v123/muse/entries/keep.enc'],
  });
  const active = new Entry({ ...validEntry, user: owner });
  stored.push(expired, recoverable, active);
  const deleted = await request({ path: '/recently-deleted' });
  assert.deepEqual(
    (await deleted.json()).entries.map(({ id }) => id),
    [recoverable.id],
  );
  assert.equal((await request({ method: 'POST', path: `/${expired.id}/restore` })).status, 404);
  assert.equal(cloudinary.uploader.destroy.mock.callCount(), 0);
  await purgeExpiredEntries();
  assert.deepEqual(
    cloudinary.uploader.destroy.mock.calls.map((call) => call.arguments),
    [['muse/entries/expired.enc', { resource_type: 'raw', invalidate: true }]],
  );
  assert.deepEqual(
    stored.map(({ id }) => id),
    [recoverable.id, active.id],
  );
});

test('logged-out users cannot delete an existing entry', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const entry = (await created.json()).entry;
  const response = await request({ method: 'DELETE', user: null, path: `/${entry.id}` });
  assert.equal(response.status, 401);
  assert.equal(Entry.findOneAndUpdate.mock.callCount(), 0);
  assert.equal(stored.length, 1);
});

test('another user’s entry and a missing entry return identical deletion errors', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const original = (await created.json()).entry;
  const otherResponse = await request({
    method: 'DELETE',
    user: otherUser,
    path: `/${original.id}`,
    body: { user: owner },
  });
  const missingResponse = await request({ method: 'DELETE', path: '/333333333333333333333333' });
  assert.equal(otherResponse.status, 404);
  assert.equal(missingResponse.status, 404);
  assert.deepEqual(await otherResponse.json(), await missingResponse.json());
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, original.id);
});

test('malformed entry IDs cannot delete data', async () => {
  const response = await request({ method: 'DELETE', path: '/not-an-entry-id' });
  assert.equal(response.status, 404);
  assert.equal(Entry.findOneAndUpdate.mock.callCount(), 0);
});

test('a failed deletion returns an error and leaves the entry intact', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const original = (await created.json()).entry;
  Entry.findOneAndUpdate.mock.mockImplementation(async () => {
    throw new Error('Database unavailable');
  });
  mock.method(console, 'error', () => {});
  const response = await request({ method: 'DELETE', path: `/${original.id}` });
  assert.equal(response.status, 500);
  assert.match((await response.json()).message, /try again/i);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, original.id);
});

test('listing and reading expose the stored last-modified timestamp without changing it', async () => {
  const entry = new Entry({
    ...validEntry,
    user: owner,
    createdAt: '2026-10-13T12:00:00.000Z',
    updatedAt: '2026-10-14T16:30:00.000Z',
  });
  stored.push(entry);
  const response = await request({ path: `/${entry.id}` });
  assert.equal(response.status, 200);
  const result = (await response.json()).entry;
  assert.equal(result.createdAt, '2026-10-13T12:00:00.000Z');
  assert.equal(result.updatedAt, '2026-10-14T16:30:00.000Z');
  const list = (await (await request()).json()).entries;
  assert.equal(list[0].updatedAt, result.updatedAt);
  assert.equal(stored[0].updatedAt.toISOString(), result.updatedAt);
});

test('partial updates are not available', async () => {
  const created = await request({ method: 'POST', body: validEntry });
  const { entry } = await created.json();
  for (const method of ['PATCH']) {
    const response = await request({ method, path: `/${entry.id}`, body: { title: 'Changed' } });
    assert.equal(response.status, 404);
  }
  assert.equal(stored.length, 1);
  assert.ok(stored[0].encryptedPayload);
  assert.equal(stored[0].title, undefined);
});
