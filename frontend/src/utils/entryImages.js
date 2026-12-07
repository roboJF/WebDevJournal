import { api } from '../api/client.js';
import { isEncryptedImageUrl } from './imageEncryption.js';

export async function loadEntryImage(entryId, index, url, encryptionKey) {
  if (isEncryptedImageUrl(url)) return api.entryImage(entryId, index, encryptionKey);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download an image attachment (${response.status}).`);
  }
  return response.blob();
}
