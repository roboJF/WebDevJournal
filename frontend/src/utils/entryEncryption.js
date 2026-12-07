import {
  arrayBufferToBase64,
  base64ToArrayBuffer,
  decryptData,
  deriveKey,
  encryptData,
  generateEncryptionKey,
  generateSalt,
  unwrapEncryptionKey,
  wrapEncryptionKey,
} from './crypto.js';

const ENTRY_FIELDS = ['title', 'date', 'content'];

function isEntryPayload(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    ENTRY_FIELDS.every((field) => typeof value[field] === 'string')
  );
}

export async function encryptEntry(entry, key, protection) {
  if (!isEntryPayload(entry)) {
    throw new Error('Entry must include string title, date, and content fields.');
  }

  const payload = Object.fromEntries(ENTRY_FIELDS.map((field) => [field, entry[field]]));
  if (protection) {
    payload.protection = {
      salt: protection.salt,
      wrappedKey: protection.wrappedKey,
      encryptedContent: await encryptData(entry.content, protection.key),
    };
    delete payload.content;
  }
  return encryptData(JSON.stringify(payload), key);
}

export async function decryptEntry(encryptedEntry, key) {
  const payload = JSON.parse(await decryptData(encryptedEntry, key));
  if (
    typeof payload?.title === 'string' &&
    typeof payload.date === 'string' &&
    typeof payload.protection?.salt === 'string' &&
    payload.protection.wrappedKey &&
    payload.protection.encryptedContent
  ) {
    return { title: payload.title, date: payload.date, protection: payload.protection };
  }
  if (!isEntryPayload(payload)) {
    throw new Error('Decrypted entry must include string title, date, and content fields.');
  }

  return Object.fromEntries(ENTRY_FIELDS.map((field) => [field, payload[field]]));
}

export async function createEntryProtection(password, key) {
  const salt = generateSalt();
  const wrappingKey = await deriveKey(password, salt);
  const entryKey = key ?? (await generateEncryptionKey());
  const wrappedKey = await wrapEncryptionKey(entryKey, wrappingKey);
  return { key: entryKey, salt: arrayBufferToBase64(salt), wrappedKey };
}

export async function unlockPrivateEntry(entry, password) {
  const { salt, wrappedKey, encryptedContent } = entry.protection;
  const wrappingKey = await deriveKey(password, base64ToArrayBuffer(salt));
  const privateKey = await unwrapEncryptionKey(wrappedKey, wrappingKey);
  const content = await decryptData(encryptedContent, privateKey);
  return { ...entry, content, privateKey };
}

export async function decryptEntryRecord(entry, key) {
  if (entry.encryptedPayload) {
    return {
      ...entry,
      ...(await decryptEntry(entry.encryptedPayload, key)),
      needsEncryptionMigration: false,
    };
  }

  if (!isEntryPayload(entry)) {
    throw new Error('Entry record has neither a valid encrypted nor legacy payload.');
  }

  return { ...entry, needsEncryptionMigration: true };
}
