import {
  generateEncryptionKey,
  encryptData,
  decryptData,
  deriveKey,
  wrapEncryptionKey,
  unwrapEncryptionKey,
} from './crypto.js';

async function testEncryption() {
  console.log('Starting encryption tests...');

  // Test 1: Generate a key
  const key = await generateEncryptionKey();
  console.log('Generated key:', key);
  console.log('Is CryptoKey:', key instanceof CryptoKey);
  console.log('Key type:', key?.type);
  console.log('Test 1 passed: Encryption key generated.');

  // Test 2: Encrypt text
  const originalText = 'This is my private journal entry.';
  const encrypted = await encryptData(originalText, key);

  console.log('Encrypted data:', encrypted);

  console.assert(
    encrypted.ciphertext !== originalText,
    'Test 2 failed: Text was not encrypted.'
  );

  console.log('Test 2 passed: Text encrypted.');

  // Test 3: Decrypt text
  const decrypted = await decryptData(encrypted, key);

  console.assert(
    decrypted === originalText,
    'Test 3 failed: Decrypted text does not match.'
  );

  console.log('Test 3 passed: Text decrypted correctly.');

  // Test 4: Different IVs
  const encryptedAgain = await encryptData(originalText, key);

  console.assert(
    encrypted.iv !== encryptedAgain.iv,
    'Test 4 failed: IVs were reused.'
  );

  console.log('Test 4 passed: Different IVs generated.');

  // Test 5: Wrong key
  const wrongKey = await generateEncryptionKey();

  try {
    await decryptData(encrypted, wrongKey);
    console.error('Test 5 failed: Wrong key was accepted.');
  } catch {
    console.log('Test 5 passed: Wrong key rejected.');
  }

  // Test 6: Tampered ciphertext
  const tampered = {
    ...encrypted,
    ciphertext: encrypted.ciphertext.slice(0, -4) + 'AAAA',
  };

  try {
    await decryptData(tampered, key);
    console.error('Test 6 failed: Tampered data was accepted.');
  } catch {
    console.log('Test 6 passed: Tampered data rejected.');
  }

  console.log('All encryption tests completed.');

  // Test 7: Derive a wrapping key
const salt = window.crypto.getRandomValues(new Uint8Array(16));

const wrappingKey = await deriveKey(
  'My test encryption passphrase',
  salt
);

console.log('Derived key:', wrappingKey);
console.log('Derived key type:', wrappingKey.type);

console.assert(
  wrappingKey instanceof CryptoKey,
  'Test 7 failed: Key derivation failed.'
);

console.log('Test 7 passed: Wrapping key derived.');

// Test 8: Wrap the encryption key
const wrappedKey = await wrapEncryptionKey(key, wrappingKey);

console.log('Wrapped key:', wrappedKey);

console.assert(
  wrappedKey.ciphertext,
  'Test 8 failed: Key was not wrapped.'
);

console.log('Test 8 passed: Encryption key wrapped.');

// Test 9: Unwrap the encryption key
const recoveredKey = await unwrapEncryptionKey(wrappedKey, wrappingKey);

const recoveredText = await decryptData(encrypted, recoveredKey);

console.assert(
    recoveredText === originalText,
    'Test 9 failed: Unwrapped key could not decrypt the original text.'
);

console.log('Test 9 passed: Encryption key successfully unwrapped.');

// Test 10: Attempt to unwrap with the wrong passphrase
const wrongWrappingKey = await deriveKey('Wrong passphrase', salt);

try {
    await unwrapEncryptionKey(wrappedKey, wrongWrappingKey);

    console.error('Test 10 failed: Wrong passphrase was accepted.');
} catch (error) {
    console.log('Test 10 passed: Wrong passphrase was rejected.');
}
}

testEncryption().catch(console.error);
