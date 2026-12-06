import { decryptData, encryptData } from './crypto.js';

const ENTRY_FIELDS = ['title', 'date', 'content'];

function isEntryPayload(value) {
  return (
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    ENTRY_FIELDS.every((field) => typeof value[field] === 'string')
  );
}

export async function encryptEntry(entry, key) {
  if (!isEntryPayload(entry)) {
    throw new Error('Entry must include string title, date, and content fields.');
  }

  const payload = Object.fromEntries(ENTRY_FIELDS.map((field) => [field, entry[field]]));
  return encryptData(JSON.stringify(payload), key);
}

export async function decryptEntry(encryptedEntry, key) {
  const payload = JSON.parse(await decryptData(encryptedEntry, key));
  if (!isEntryPayload(payload)) {
    throw new Error('Decrypted entry must include string title, date, and content fields.');
  }

  return Object.fromEntries(ENTRY_FIELDS.map((field) => [field, payload[field]]));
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
