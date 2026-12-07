import assert from 'node:assert/strict';
import { btoa, atob } from 'node:buffer';
import { webcrypto } from 'node:crypto';
import { test } from 'node:test';

globalThis.window = { crypto: webcrypto, btoa, atob };

const {
  generateEncryptionKey,
  encryptData,
  decryptData,
  deriveKey,
  wrapEncryptionKey,
  unwrapEncryptionKey,
} = await import('./crypto.js');
const { createEntryProtection, unlockPrivateEntry, encryptEntry, decryptEntry } =
  await import('./entryEncryption.js');
const { encryptImage, decryptImage } = await import('./imageEncryption.js');

test('encrypts and decrypts an entry payload without unrelated fields', async () => {
  const key = await generateEncryptionKey();
  const entry = {
    title: 'Private title',
    date: '2026-11-30',
    content: 'Private content',
    id: 'database-id',
  };

  const encrypted = await encryptEntry(entry, key);
  const decrypted = await decryptEntry(encrypted, key);

  assert.equal(encrypted.version, 1);
  assert.equal(encrypted.algorithm, 'AES-GCM');
  assert.equal(typeof encrypted.iv, 'string');
  assert.equal(typeof encrypted.ciphertext, 'string');
  assert.deepEqual(decrypted, {
    title: entry.title,
    date: entry.date,
    content: entry.content,
  });
  assert.equal('title' in encrypted, false);
  assert.equal('content' in encrypted, false);
});

test('rejects entries without all required string fields', async () => {
  const key = await generateEncryptionKey();

  await assert.rejects(
    encryptEntry({ title: 'Missing fields' }, key),
    /Entry must include string title, date, and content fields/,
  );
});

test('private entry metadata and content require different keys', async () => {
  const accountKey = await generateEncryptionKey();
  const protection = await createEntryProtection(' ');
  const entry = { title: 'Private title', date: '2026-11-30', content: 'Private content' };
  const stored = await encryptEntry(entry, accountKey, protection);
  const locked = await decryptEntry(stored, accountKey);

  assert.equal(locked.title, entry.title);
  assert.equal(locked.date, entry.date);
  assert.equal(locked.content, undefined);
  assert.equal(locked.protection.key, undefined);
  await assert.rejects(decryptData(locked.protection.encryptedContent, accountKey));
  await assert.rejects(unlockPrivateEntry(locked, 'wrong password'));
  assert.equal((await unlockPrivateEntry(locked, ' ')).content, entry.content);
});

test('rejects decrypted payloads with an invalid entry shape', async () => {
  const key = await generateEncryptionKey();
  const encrypted = await encryptData(JSON.stringify({ title: 'Incomplete' }), key);

  await assert.rejects(
    decryptEntry(encrypted, key),
    /Decrypted entry must include string title, date, and content fields/,
  );
});

test('rejects a wrong key and tampered ciphertext', async () => {
  const key = await generateEncryptionKey();
  const encrypted = await encryptEntry(
    { title: 'Title', date: '2026-11-30', content: 'Content' },
    key,
  );
  const wrongKey = await generateEncryptionKey();

  await assert.rejects(decryptEntry(encrypted, wrongKey));
  await assert.rejects(
    decryptEntry({ ...encrypted, ciphertext: `${encrypted.ciphertext.slice(0, -4)}AAAA` }, key),
  );
});

test('uses a fresh IV for each encryption and verifies key wrapping', async () => {
  const key = await generateEncryptionKey();
  const plaintext = 'Journal content';
  const encrypted = await encryptData(plaintext, key);
  const encryptedAgain = await encryptData(plaintext, key);
  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const wrappingKey = await deriveKey('test passphrase', salt);
  const wrappedKey = await wrapEncryptionKey(key, wrappingKey);
  const recoveredKey = await unwrapEncryptionKey(wrappedKey, wrappingKey);

  assert.notEqual(encrypted.iv, encryptedAgain.iv);
  assert.equal(await decryptData(encrypted, recoveredKey), plaintext);
  await assert.rejects(unwrapEncryptionKey(wrappedKey, await deriveKey('wrong passphrase', salt)));
});

test('encrypts image bytes with a fresh IV and restores the original MIME type', async () => {
  const key = await generateEncryptionKey();
  const image = new Blob([new Uint8Array([0, 1, 2, 255])], { type: 'image/png' });
  const encrypted = await encryptImage(image, key);
  const encryptedAgain = await encryptImage(image, key);
  const decrypted = await decryptImage(encrypted, key);

  assert.equal(new TextDecoder().decode(encrypted.slice(0, 8)), 'MUSEIMG1');
  assert.notDeepEqual(encrypted.slice(8, 20), encryptedAgain.slice(8, 20));
  assert.equal(decrypted.type, 'image/png');
  assert.deepEqual(new Uint8Array(await decrypted.arrayBuffer()), new Uint8Array([0, 1, 2, 255]));
  await assert.rejects(decryptImage(encrypted, await generateEncryptionKey()));

  encrypted[encrypted.length - 1] ^= 1;
  await assert.rejects(decryptImage(encrypted, key));
});
