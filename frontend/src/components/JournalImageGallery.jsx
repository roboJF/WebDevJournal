import { useId, useMemo, useRef, useState } from 'react';
import { api } from '../api/client.js';
import JournalImage from './JournalImage.jsx';

function isBackdropEvent(event) {
  if (event.target !== event.currentTarget) return false;
  const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
  return event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom;
}

export default function JournalImageGallery({ entryId, images, encryptionKey }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const returnFocusRef = useRef(null);
  const pressedBackdropRef = useRef(false);
  const titleId = useId();
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [zoomed, setZoomed] = useState(false);

  const loadEncryptedImage = useMemo(() => {
    const requests = new Map();
    return (id, index, key) => {
      if (!requests.has(index)) {
        const request = api.entryImage(id, index, key).catch((err) => {
          requests.delete(index);
          throw err;
        });
        requests.set(index, request);
      }
      return requests.get(index);
    };
  }, [entryId, images, encryptionKey]);

  function selectImage(index) {
    if (index < 0 || index >= images.length) return;
    setSelectedIndex(index);
    setZoomed(false);
  }

  function openImage(event, index) {
    returnFocusRef.current = event.currentTarget;
    selectImage(index);
    dialogRef.current.showModal();
    closeRef.current.focus();
  }

  function onKeyDown(event) {
    if (selectedIndex === null || zoomed) return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      selectImage(selectedIndex + (event.key === 'ArrowRight' ? 1 : -1));
    }
  }

  function onDialogClick(event) {
    const startedOutside = pressedBackdropRef.current;
    pressedBackdropRef.current = false;
    if (startedOutside && isBackdropEvent(event)) event.currentTarget.close();
  }

  function renderImage(index, loading) {
    return (
      <JournalImage
        url={images[index]}
        entryId={entryId}
        imageIndex={index}
        encryptionKey={encryptionKey}
        alt={`Journal entry attachment ${index + 1}`}
        loading={loading}
        loadEncryptedImage={loadEncryptedImage}
      />
    );
  }

  return (
    <>
      <div className="entry-images" role="group" aria-label="Journal images">
        {images.map((url, index) => (
          <button
            key={`${url}-${index}`}
            className="entry-image-thumbnail"
            type="button"
            aria-label={`View image ${index + 1} of ${images.length}`}
            onClick={(event) => openImage(event, index)}
          >
            {renderImage(index, 'lazy')}
          </button>
        ))}
      </div>
      <dialog
        ref={dialogRef}
        className="entry-image-dialog"
        aria-labelledby={titleId}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => {
          pressedBackdropRef.current = isBackdropEvent(event);
        }}
        onClick={onDialogClick}
        onClose={() => {
          setSelectedIndex(null);
          returnFocusRef.current?.focus();
        }}
      >
        <header className="titlebar">
          <h3 id={titleId} aria-live="polite">
            {selectedIndex === null
              ? 'Journal images'
              : `Image ${selectedIndex + 1} of ${images.length}`}
          </h3>
          <button
            ref={closeRef}
            type="button"
            className="titlebar-btn"
            onClick={() => dialogRef.current.close()}
          >
            Close
          </button>
        </header>
        {selectedIndex !== null && (
          <>
            <div
              key={selectedIndex}
              className={`entry-image-stage${zoomed ? ' is-zoomed' : ''}`}
              tabIndex={zoomed ? 0 : undefined}
              role="region"
              aria-label="Image preview"
            >
              {renderImage(selectedIndex, 'eager')}
            </div>
            <div className="entry-image-controls">
              {images.length > 1 && (
                <button
                  type="button"
                  disabled={selectedIndex === 0}
                  aria-label="Previous image"
                  onClick={() => selectImage(selectedIndex - 1)}
                >
                  Previous
                </button>
              )}
              <button type="button" onClick={() => setZoomed((current) => !current)}>
                {zoomed ? 'Fit to window' : 'Actual size'}
              </button>
              {images.length > 1 && (
                <button
                  type="button"
                  disabled={selectedIndex === images.length - 1}
                  aria-label="Next image"
                  onClick={() => selectImage(selectedIndex + 1)}
                >
                  Next
                </button>
              )}
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
