import { generateIV } from './crypto.js';

const MAGIC = new TextEncoder().encode('MUSEIMG1');
const IV_LENGTH = 12;
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const HEADER_LENGTH = MAGIC.length + IV_LENGTH;

export async function encryptImage(file, key) {
  if (!file.type.startsWith('image/')) {
    throw new Error('Choose a valid image file.');
  }
  if (file.size === 0 || file.size > MAX_IMAGE_SIZE) {
    throw new Error('Each image must be 5 MB or smaller.');
  }

  const mimeType = new TextEncoder().encode(file.type);
  if (!mimeType.length || mimeType.length > 255) {
    throw new Error('The image has an unsupported file type.');
  }

  const imageBytes = new Uint8Array(await file.arrayBuffer());
  const plaintext = new Uint8Array(2 + mimeType.length + imageBytes.length);
  plaintext[0] = mimeType.length >> 8;
  plaintext[1] = mimeType.length & 0xff;
  plaintext.set(mimeType, 2);
  plaintext.set(imageBytes, 2 + mimeType.length);

  const iv = generateIV();
  const ciphertext = await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);
  const encryptedImage = new Uint8Array(HEADER_LENGTH + ciphertext.byteLength);
  encryptedImage.set(MAGIC);
  encryptedImage.set(iv, MAGIC.length);
  encryptedImage.set(new Uint8Array(ciphertext), HEADER_LENGTH);
  return encryptedImage;
}

export async function decryptImage(encryptedImage, key) {
  const bytes = new Uint8Array(encryptedImage);
  if (bytes.length < HEADER_LENGTH + 16 || !MAGIC.every((byte, index) => bytes[index] === byte)) {
    throw new Error('Invalid encrypted image format.');
  }

  const iv = bytes.slice(MAGIC.length, HEADER_LENGTH);
  const ciphertext = bytes.slice(HEADER_LENGTH);
  const plaintext = new Uint8Array(
    await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext),
  );
  if (plaintext.length < 3) {
    throw new Error('Invalid encrypted image metadata.');
  }

  const mimeLength = (plaintext[0] << 8) | plaintext[1];
  if (mimeLength === 0 || mimeLength > 255 || plaintext.length <= 2 + mimeLength) {
    throw new Error('Invalid encrypted image metadata.');
  }

  const mimeType = new TextDecoder().decode(plaintext.slice(2, 2 + mimeLength));
  if (!mimeType.startsWith('image/')) {
    throw new Error('Invalid encrypted image type.');
  }

  return new Blob([plaintext.slice(2 + mimeLength)], { type: mimeType });
}

export function isEncryptedImageUrl(url) {
  try {
    return new URL(url).pathname.includes('/raw/upload/');
  } catch {
    return false;
  }
}
