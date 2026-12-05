import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { decryptImage, isEncryptedImageUrl } from '../utils/imageEncryption.js';

export default function JournalImage({ url, entryId, imageIndex, alt, loading }) {
  const { encryptionKey } = useAuth();
  const encrypted = isEncryptedImageUrl(url);
  const [src, setSrc] = useState(encrypted ? '' : url);
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!encrypted) {
      setSrc(url);
      setError(false);
      return undefined;
    }

    let cancelled = false;
    let objectUrl;
    setSrc('');
    setError(false);
    api
      .encryptedImage(entryId, imageIndex)
      .then((bytes) => decryptImage(bytes, encryptionKey))
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [encrypted, url, entryId, imageIndex, encryptionKey]);

  if (error) {
    return (
      <span className="alert" role="alert">
        This image could not be loaded or decrypted.
      </span>
    );
  }
  if (!src) {
    return (
      <span className="loading" role="status">
        Loading image…
      </span>
    );
  }

  return <img src={src} alt={alt} loading={loading} />;
}
