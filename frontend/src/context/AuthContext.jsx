import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client.js';
import {
  generateEncryptionKey,
  generateSalt,
  deriveKey,
  wrapEncryptionKey,
  unwrapEncryptionKey,
  arrayBufferToBase64,
  base64ToArrayBuffer,
} from '../utils/crypto.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true); // true until the first /me check finishes
  const [encryptionKey, setEncryptionKey] = useState(null);
  const [encryptionUnlocked, setEncryptionUnlocked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api
      .me()
      .then((data) => !cancelled && setUser(data.user))
      .catch(() => !cancelled && setUser(null)) // 401 just means "not logged in"
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const setupEncryption = useCallback(async (passphrase) => {
    const salt = generateSalt();
    const wrappingKey = await deriveKey(passphrase, salt);
    const newEncryptionKey = await generateEncryptionKey();

    const wrappedKey = await wrapEncryptionKey(newEncryptionKey, wrappingKey);

    await api.saveEncryptionSetup(arrayBufferToBase64(salt), JSON.stringify(wrappedKey));

    setEncryptionKey(newEncryptionKey);
    setEncryptionUnlocked(true);
  }, []);

  const unlockEncryption = useCallback(async (passphrase) => {
    const setup = await api.getEncryptionSetup();

    const salt = new Uint8Array(base64ToArrayBuffer(setup.encryptionSalt));

    const wrappingKey = await deriveKey(passphrase, salt);

    const wrappedKey = JSON.parse(setup.wrappedEncryptionKey);

    const recoveredKey = await unwrapEncryptionKey(wrappedKey, wrappingKey);

    setEncryptionKey(recoveredKey);
    setEncryptionUnlocked(true);
  }, []);

  const unlockOrSetupEncryption = useCallback(
    async (passphrase) => {
      try {
        await unlockEncryption(passphrase);
      } catch (error) {
        if (error.status !== 404) throw error;
        await setupEncryption(passphrase);
      }
    },
    [setupEncryption, unlockEncryption],
  );

  const login = useCallback(
    async (username, password) => {
      const data = await api.login(username, password);

      await unlockOrSetupEncryption(password);

      setUser(data.user);
    },
    [unlockOrSetupEncryption],
  );

  const register = useCallback(
    async (username, password) => {
      const data = await api.register(username, password);

      await setupEncryption(password);

      setUser(data.user);
    },
    [setupEncryption],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      setEncryptionKey(null);
      setEncryptionUnlocked(false);
    }
  }, []);

  const value = useMemo(
    () => ({
      user,
      loading,
      login,
      register,
      logout,
      encryptionKey,
      encryptionUnlocked,
      setupEncryption,
      unlockEncryption,
      unlockOrSetupEncryption,
    }),
    [
      user,
      loading,
      login,
      register,
      logout,
      encryptionKey,
      encryptionUnlocked,
      setupEncryption,
      unlockEncryption,
      unlockOrSetupEncryption,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
