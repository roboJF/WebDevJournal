const cryptoAPI = window.crypto;

if(!cryptoAPI || !cryptoAPI.subtle){
    throw new Error('Crypto API is not available in this environment.');
}

export async function generateEncryptionKey() {

    return await cryptoAPI.subtle.generateKey(
        {
            name: 'AES-GCM',
            length: 256,
        },
        true,
        ["encrypt", "decrypt"]
    );

}

export function generateIV() {
    return cryptoAPI.getRandomValues(new Uint8Array(12));
}

export function generateSalt() {
  return cryptoAPI.getRandomValues(new Uint8Array(16));
}


export async function deriveKey(passphrase, salt) {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new Error('A valid passphrase is required.');
  }

  const encodedPassphrase = new TextEncoder().encode(passphrase);

  const keyMaterial = await cryptoAPI.subtle.importKey(
    'raw',
    encodedPassphrase,
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return await cryptoAPI.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: 600000,
      hash: 'SHA-256',
    },
    keyMaterial,
    {
      name: 'AES-GCM',
      length: 256,
    },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function wrapEncryptionKey(encryptionKey, wrappingKey) {
  const iv = generateIV();

  // Export the original AES encryption key
  const rawKey = await cryptoAPI.subtle.exportKey(
    'raw',
    encryptionKey
  );

  // Encrypt the exported key using the wrapping key
  const wrappedKey = await cryptoAPI.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
    },
    wrappingKey,
    rawKey
  );

  return {
    version: 1,
    algorithm: 'AES-GCM',
    iv: arrayBufferToBase64(iv),
    ciphertext: arrayBufferToBase64(wrappedKey),
  };
}

export async function unwrapEncryptionKey(wrappedObject, wrappingKey) {

    if (
  !wrappedObject ||
  wrappedObject.version !== 1 ||
  wrappedObject.algorithm !== 'AES-GCM' ||
  !wrappedObject.iv ||
  !wrappedObject.ciphertext) {
  throw new Error('Invalid wrapped encryption key format.');
}

const iv = new Uint8Array(
  base64ToArrayBuffer(wrappedObject.iv)
);

const ciphertext = base64ToArrayBuffer(
  wrappedObject.ciphertext
);

const rawKey = await cryptoAPI.subtle.decrypt(
  {
    name: 'AES-GCM',
    iv,
  },
  wrappingKey,
  ciphertext
);

const encryptionKey = await cryptoAPI.subtle.importKey(
  'raw',
  rawKey,
  {
    name: 'AES-GCM',
    length: 256,
  },
  true,
  ['encrypt', 'decrypt']
);

return encryptionKey;

}



export function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';

    bytes.forEach((byte) => {
        binary += String.fromCharCode(byte);
    });

    return window.btoa(binary);
}

 export function base64ToArrayBuffer(base64) {
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
}

export async function encryptData(data, key) {
    const iv = generateIV();
    const encodedData = new TextEncoder().encode(data);
    const encryptedData = await cryptoAPI.subtle.encrypt(
        {
            name: "AES-GCM",
            iv,
        },
        key,
        encodedData
    );

    return {
        version: 1,
        algorithm: "AES-GCM",
        iv: arrayBufferToBase64(iv),
        ciphertext: arrayBufferToBase64(encryptedData)
    };
}

export async function decryptData(encryptedObject, key) {
  if (!encryptedObject || 
    encryptedObject.version !== 1 ||
    encryptedObject.algorithm !== 'AES-GCM' ||
    !encryptedObject.iv ||
    !encryptedObject.ciphertext) {
    throw new Error('Invalid encrypted data format.');
  }

  const iv = new Uint8Array(
    base64ToArrayBuffer(encryptedObject.iv)
  );

  const ciphertext = base64ToArrayBuffer(
    encryptedObject.ciphertext
  );

  const decryptedData = await cryptoAPI.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
    },
    key,
    ciphertext
  );

  return new TextDecoder().decode(decryptedData);
}
