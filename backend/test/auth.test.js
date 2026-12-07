import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, afterEach, beforeEach, mock, test } from 'node:test';
import bcrypt from 'bcrypt';
import { User } from '../src/models/User.js';

Object.assign(process.env, {
  NODE_ENV: 'test',
  MONGODB_URI: 'mongodb://127.0.0.1:27017/muse_test',
  JWT_SECRET: 'test-only-secret-for-authentication-route-checks',
  CLIENT_ORIGIN: 'http://localhost:5173',
  COOKIE_NAME: 'muse_test_token',
  COOKIE_SAMESITE: 'lax',
  COOKIE_SECURE: 'true',
  COOKIE_DOMAIN: '',
  TRUST_PROXY: '0',
  BCRYPT_ROUNDS: '4',
});

const { default: app } = await import('../src/app.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const authUrl = `http://127.0.0.1:${server.address().port}/api/auth`;
const credentials = { username: 'Journaler', password: 'a-test-password' };
const users = new Map();

function findUser(usernameLower) {
  return [...users.values()].find((user) => user.usernameLower === usernameLower) ?? null;
}

beforeEach(() => {
  users.clear();
  mock.method(User, 'exists', async ({ usernameLower }) => Boolean(findUser(usernameLower)));
  mock.method(User, 'create', async (fields) => {
    const user = new User({ ...fields, createdAt: new Date(), updatedAt: new Date() });
    await user.validate();
    users.set(user.id, user);
    return user;
  });
  mock.method(User, 'findOne', ({ usernameLower }) => ({
    select: async () => findUser(usernameLower),
  }));
  mock.method(User, 'findById', (id) => {
    const result = Promise.resolve(users.get(id) ?? null);
    result.select = () => result;
    return result;
  });
  mock.method(User, 'findOneAndUpdate', async ({ _id, ...filter }, fields) => {
    const user = users.get(_id);
    if (!user || Object.entries(filter).some(([field, value]) => user[field] !== value))
      return null;
    user.set(fields);
    await user.validate();
    return user;
  });
});

afterEach(() => mock.restoreAll());
after(() => new Promise((resolve) => server.close(resolve)));

function request(path, { method = 'GET', cookie, body } = {}) {
  return fetch(`${authUrl}${path}`, {
    method,
    headers: {
      ...(cookie && { Cookie: cookie }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body && JSON.stringify(body),
  });
}

async function register(body = credentials) {
  const response = await request('/register', { method: 'POST', body });
  assert.equal(response.status, 201);
  return response;
}

test('registration hashes the password, normalizes the username and starts a session', async () => {
  const response = await register({ ...credentials, username: ' Journaler ' });
  const { user } = await response.json();
  const stored = users.get(user.id);
  assert.equal(user.username, 'Journaler');
  assert.equal(stored.usernameLower, 'journaler');
  assert.notEqual(stored.passwordHash, credentials.password);
  assert.equal(await bcrypt.compare(credentials.password, stored.passwordHash), true);
  assert.deepEqual(Object.keys(user).sort(), ['createdAt', 'id', 'username']);

  const setCookie = response.headers.get('set-cookie');
  assert.match(setCookie, /; HttpOnly(?:;|$)/);
  assert.match(setCookie, /; Secure(?:;|$)/);
  assert.match(setCookie, /; SameSite=Lax(?:;|$)/);
  const session = await request('/me', { cookie: setCookie.split(';')[0] });
  assert.equal(session.status, 200);
  assert.deepEqual((await session.json()).user, user);
});

test('registration rejects case-insensitive duplicates and passwords beyond bcrypt’s byte limit', async () => {
  await register();
  const duplicate = await request('/register', {
    method: 'POST',
    body: { ...credentials, username: 'JOURNALER' },
  });
  assert.equal(duplicate.status, 409);
  assert.equal((await duplicate.json()).errors.username, 'That username is already taken.');

  const oversized = await request('/register', {
    method: 'POST',
    body: { username: 'Another', password: '🌻'.repeat(19) },
  });
  assert.equal(oversized.status, 400);
  assert.match((await oversized.json()).errors.password, /72 bytes/);
  assert.equal(users.size, 1);
});

test('login checks credentials and logout clears the session cookie', async () => {
  await register();
  const wrongPassword = await request('/login', {
    method: 'POST',
    body: { ...credentials, password: 'wrong-password' },
  });
  const unknownName = await request('/login', {
    method: 'POST',
    body: { ...credentials, username: 'SomeoneElse' },
  });
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownName.status, 401);
  assert.deepEqual(await wrongPassword.json(), await unknownName.json());
  assert.equal(wrongPassword.headers.get('set-cookie'), null);

  const login = await request('/login', {
    method: 'POST',
    body: { ...credentials, username: 'JOURNALER' },
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await request('/me', { cookie })).status, 200);

  const logout = await request('/logout', { method: 'POST', cookie });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie'), /^muse_test_token=;.*Expires=/);
  assert.equal((await request('/me')).status, 401);
});

test('encryption setup is account-specific and can only be initialized once', async () => {
  const setup = { encryptionSalt: 'test-salt', wrappedEncryptionKey: 'test-wrapped-key' };
  const first = await register();
  const second = await register({ ...credentials, username: 'Another' });
  const cookie = first.headers.get('set-cookie').split(';')[0];
  const otherCookie = second.headers.get('set-cookie').split(';')[0];

  assert.equal((await request('/encryption')).status, 401);
  assert.equal((await request('/encryption', { method: 'POST', body: setup })).status, 401);
  assert.equal((await request('/encryption', { cookie })).status, 404);
  const invalid = await request('/encryption', { method: 'POST', cookie, body: {} });
  assert.equal(invalid.status, 400);

  const saved = await request('/encryption', { method: 'POST', cookie, body: setup });
  assert.equal(saved.status, 200);
  assert.equal((await request('/encryption', { cookie: otherCookie })).status, 404);
  const duplicate = await request('/encryption', {
    method: 'POST',
    cookie,
    body: { ...setup, wrappedEncryptionKey: 'replacement-key' },
  });
  assert.equal(duplicate.status, 409);

  const response = await request('/encryption', { cookie });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...setup, encryptionVersion: 1 });
  const session = await request('/me', { cookie });
  assert.deepEqual(Object.keys((await session.json()).user).sort(), [
    'createdAt',
    'id',
    'username',
  ]);
});
