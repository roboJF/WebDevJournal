import { useEffect, useState } from 'react';
import { api } from '../api/client.js';
import { isEncryptedImageUrl } from '../utils/imageEncryption.js';

export default function JournalImage({
  url,
  entryId,
  imageIndex,
  encryptionKey,
  alt,
  loading,
  loadEncryptedImage = api.entryImage,
}) {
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
    loadEncryptedImage(entryId, imageIndex, encryptionKey)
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
  }, [encrypted, url, entryId, imageIndex, encryptionKey, loadEncryptedImage]);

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
