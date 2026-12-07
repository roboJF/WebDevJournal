import { useEffect, useId, useRef, useState } from 'react';
import { api } from '../api/client.js';

// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Recovery-specific confirmation and success messages in this shared dialog.
// Request context: Recently Deleted with automatic permanent deletion after 30 days.
// Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
export default function DeleteEntryDialog({ entry, returnFocus, onDeleted, onCancel, permanent }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  const acknowledgeRef = useRef(null);
  const titleId = useId();
  const descriptionId = useId();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [deleted, setDeleted] = useState(false);
  const dialogTitle = permanent ? 'Permanently delete journal entry?' : 'Delete journal entry?';
  const confirmLabel = permanent ? 'Delete permanently' : 'Delete entry';

  useEffect(() => {
    const dialog = dialogRef.current;
    const previousFocus = returnFocus || document.activeElement;
    dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      dialog.close();
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [returnFocus]);

  useEffect(() => {
    if (deleted) acknowledgeRef.current?.focus();
  }, [deleted]);

  function finishDeletion() {
    dialogRef.current.close();
    onDeleted(entry.id);
  }

  async function confirmDelete() {
    if (submitting) return;
    setSubmitting(true);
    setError('');
    try {
      if (permanent) await api.permanentlyDeleteEntry(entry.id);
      else await api.deleteEntry(entry.id);
      setDeleted(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog
      className="delete-dialog"
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        if (submitting) return;
        if (deleted) finishDeletion();
        else onCancel();
      }}
    >
      <header className="titlebar">
        <h2 id={titleId}>{deleted ? 'Entry deleted' : dialogTitle}</h2>
      </header>
      <div className="window-body">
        {deleted ? (
          <>
            <p id={descriptionId}>
              <strong>{entry.title}</strong>{' '}
              {permanent ? 'was permanently deleted.' : 'was moved to Recently Deleted.'}
            </p>
            <button type="button" ref={acknowledgeRef} onClick={finishDeletion}>
              OK
            </button>
          </>
        ) : (
          <>
            <p id={descriptionId}>
              {permanent ? (
                <>
                  Permanently delete <strong>{entry.title}</strong>? This cannot be undone.
                </>
              ) : (
                <>
                  Move <strong>{entry.title}</strong> to Recently Deleted? You can restore it within
                  30 days. After that, Muse permanently deletes it.
                </>
              )}
            </p>
            {error && (
              <p className="alert" role="alert">
                {error}
              </p>
            )}
            <div className="entry-form-actions">
              <button type="button" ref={cancelRef} disabled={submitting} onClick={onCancel}>
                Cancel
              </button>
              <button
                type="button"
                className="danger-button"
                disabled={submitting}
                onClick={confirmDelete}
              >
                {submitting ? 'Deleting…' : confirmLabel}
              </button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
