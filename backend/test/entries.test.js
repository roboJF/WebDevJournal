import assert from 'node:assert/strict';
import { once } from 'node:events';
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
let stored;

function matches(entry, query) {
  return (
    (!query._id || entry.id === query._id.toString()) &&
    (!query.user || entry.user.toString() === query.user) &&
    (query.expiresAt === null ? !entry.expiresAt : true) &&
    (!query.expiresAt?.$gt || entry.expiresAt > query.expiresAt.$gt) &&
    (!query.expiresAt?.$lte || (entry.expiresAt && entry.expiresAt <= query.expiresAt.$lte)) &&
    (!(query.expiresAt instanceof Date) || +entry.expiresAt === +query.expiresAt) &&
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
  mock.method(Entry, 'find', (query) => ({
    select: () => ({ cursor: () => stored.filter((entry) => matches(entry, query)) }),
    sort: (order) => {
      const found = stored.filter((entry) => matches(entry, query));
      if (order.expiresAt) {
        return {
          select: () => ({ lean: async () => found.sort((a, b) => b.expiresAt - a.expiresAt) }),
        };
      }
      assert.deepEqual(order, { date: -1, createdAt: -1 });
      return found.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
    },
  }));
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

function request({ method = 'GET', body, user = owner, path = '' } = {}) {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      ...(user ? { Cookie: `muse_test_token=${signToken(user)}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

test('all entry operations require login', async () => {
  assert.equal((await request({ user: null })).status, 401);
  assert.equal((await request({ user: null, path: `/${owner}` })).status, 401);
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

test('reads a saved entry by ID with its complete content', async () => {
  const content = '  A long journal entry.\n\n'.repeat(30);
  const created = await request({ method: 'POST', body: { ...validEntry, content } });
  const saved = (await created.json()).entry;
  const response = await request({ path: `/${saved.id}` });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).entry, saved);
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

test('creates an entry for the authenticated user and preserves the date and content', async () => {
  const content = '  First line.\n\nSecond line.  ';
  const response = await request({
    method: 'POST',
    body: { ...validEntry, title: '  A good day  ', content, user: otherUser },
  });
  assert.equal(response.status, 201);
  const { entry } = await response.json();
  assert.equal(entry.title, validEntry.title);
  assert.equal(entry.date, validEntry.date);
  assert.equal(entry.content, content);
  assert.ok(entry.id);
  assert.ok(entry.createdAt);
  assert.equal(entry.updatedAt, entry.createdAt);
  assert.equal(stored[0].user.toString(), owner);
  assert.equal(entry.user, undefined);
  assert.equal(entry.__v, undefined);
});

test('listing returns only the current user’s entries, newest journal date first', async () => {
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
  assert.deepEqual(
    entries.map((entry) => entry.date),
    ['2026-10-13', '2026-10-10'],
  );
  const otherResponse = await request({ user: otherUser });
  const otherEntries = (await otherResponse.json()).entries;
  assert.equal(otherEntries.length, 1);
  assert.equal(otherEntries[0].title, 'Private to another user');
});

test('invalid fields produce validation errors without saving anything', async () => {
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
    const response = await request({ method: 'POST', body: { ...validEntry, [field]: value } });
    assert.equal(response.status, 400, `${field}: ${String(value).slice(0, 30)}`);
    assert.ok((await response.json()).errors[field]);
  }
  const missingFields = await request({ method: 'POST', body: {} });
  assert.equal(missingFields.status, 400);
  assert.deepEqual(Object.keys((await missingFields.json()).errors).sort(), [
    'content',
    'date',
    'title',
  ]);
  assert.equal(stored.length, 0);
});

test('accepts leap days and Unicode content larger than the authentication body limit', async () => {
  const content = '🌻'.repeat(15000);
  const response = await request({
    method: 'POST',
    body: { ...validEntry, date: '2028-02-29', content },
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).entry.content, content);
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
  const content = '  Updated thoughts.\n\nAnother paragraph.  ';
  const response = await request({
    method: 'PUT',
    path: `/${original.id}`,
    body: {
      title: '  An updated day  ',
      date: '2026-10-14',
      content,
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
  assert.equal(entry.title, 'An updated day');
  assert.equal(entry.date, '2026-10-14');
  assert.equal(entry.content, content);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].user.toString(), owner);
  assert.deepEqual((await (await request({ path: `/${original.id}` })).json()).entry, entry);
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
    ['title', '   '],
    ['title', 'x'.repeat(201)],
    ['title', '🌻'.repeat(101)],
    ['date', '2026-02-30'],
    ['date', '0000-01-01'],
    ['date', '2026-10-13T12:00:00Z'],
    ['content', ' \n '],
    ['content', {}],
    ['content', '🌻'.repeat(50001)],
  ]) {
    const response = await request({
      method: 'PUT',
      path: `/${original.id}`,
      body: { ...validEntry, [field]: value },
    });
    assert.equal(response.status, 400);
    assert.ok((await response.json()).errors[field]);
  }
  const incomplete = await request({
    method: 'PUT',
    path: `/${original.id}`,
    body: { title: 'Missing fields' },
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

test('the entry list reflects an edited title, preview content, and journal date order', async () => {
  const first = await request({ method: 'POST', body: { ...validEntry, date: '2026-10-10' } });
  const original = (await first.json()).entry;
  await request({ method: 'POST', body: validEntry });
  const updated = { title: 'New title', date: '2026-10-15', content: 'New preview content' };
  const response = await request({ method: 'PUT', path: `/${original.id}`, body: updated });
  assert.equal(response.status, 200);
  const { entries } = await (await request()).json();
  assert.equal(entries[0].id, original.id);
  for (const field of ['title', 'date', 'content']) assert.equal(entries[0][field], updated[field]);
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
  assert.deepEqual((await deleted.json()).entries, [
    {
      id: entry.id,
      title: entry.title,
      date: entry.date,
      expiresAt: stored[0].expiresAt.toISOString(),
      preview: `A memory. ${'🌻'.repeat(150)}…`,
    },
  ]);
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
  const expired = new Entry({ ...validEntry, user: owner, expiresAt: new Date(Date.now() - 1) });
  const recoverable = new Entry({
    ...validEntry,
    user: owner,
    expiresAt: new Date(Date.now() + 60_000),
  });
  const active = new Entry({ ...validEntry, user: owner });
  stored.push(expired, recoverable, active);
  const deleted = await request({ path: '/recently-deleted' });
  assert.deepEqual(
    (await deleted.json()).entries.map(({ id }) => id),
    [recoverable.id],
  );
  assert.equal((await request({ method: 'POST', path: `/${expired.id}/restore` })).status, 404);
  await purgeExpiredEntries();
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
  assert.equal(stored[0].title, validEntry.title);
});
