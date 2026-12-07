import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import DeleteEntryDialog from '../components/DeleteEntryDialog.jsx';
import Window from '../components/Window.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import {
  formatEntryDate,
  formatEntryTimestamp,
  previewEntryContent,
} from '../utils/entries.js';
import { decryptEntryRecord } from '../utils/entryEncryption.js';

// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Original recovery page, including listing, expiry display and restoration.
// Request context: Recently Deleted with automatic permanent deletion after 30 days.
// Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
export default function RecentlyDeleted() {
  const { user, logout, encryptionKey } = useAuth();
  const navigate = useNavigate();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [restoring, setRestoring] = useState(null);
  const [restoreError, setRestoreError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const backLinkRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    api
      .deletedEntries()
      .then(async ({ entries }) => {
        const decoded = await Promise.all(
          entries.map(async (entry) => {
            if (!entry.encryptedPayload) return entry;
            const record = await decryptEntryRecord(entry, encryptionKey);
            return {
              ...entry,
              title: record.title,
              date: record.date,
              preview: record.protection ? '' : previewEntryContent(record.content),
            };
          }),
        );
        if (!cancelled) setEntries(decoded);
      })
      .catch((error) => {
        if (!cancelled) setLoadError(error.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user.id, loadAttempt, encryptionKey]);

  async function restore(id) {
    if (restoring) return;
    setRestoring(id);
    setRestoreError('');
    try {
      const { entry } = await api.restoreEntry(id);
      navigate(`/entries/${entry.id}`, { replace: true });
    } catch (error) {
      if (error.status === 404) {
        setEntries((current) => current.filter((entry) => entry.id !== id));
      }
      setRestoreError(error.message);
    } finally {
      setRestoring(null);
    }
  }

  return (
    <Window
      className="journal-window"
      actions={
        <button className="titlebar-btn" onClick={logout}>
          Log out
        </button>
      }
    >
      <section className="journal-content" aria-labelledby="deleted-heading">
        <header className="journal-header journal-deleted-header">
          <div className="journal-deleted-heading">
            <h2 id="deleted-heading">Recently Deleted</h2>
            <p className="muted">Restore entries within 30 days of deleting them.</p>
          </div>
          <Link className="button-link" to="/" ref={backLinkRef}>
            Back to entries
          </Link>
        </header>
        {restoreError && (
          <p className="alert" role="alert">
            {restoreError}
          </p>
        )}
        {loading ? (
          <p role="status">Loading deleted entries…</p>
        ) : loadError ? (
          <div className="alert" role="alert">
            <p>{loadError}</p>
            <button type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
              Try again
            </button>
          </div>
        ) : entries.length ? (
          <div className="journal-list">
            {entries.map((entry) => (
              <article className="journal-entry" key={entry.id}>
                <h3>{entry.title}</h3>
                <p className="muted">
                  <time dateTime={entry.date}>{formatEntryDate(entry.date)}</time>
                  {' · Expires '}
                  <time dateTime={entry.expiresAt}>{formatEntryTimestamp(entry.expiresAt)}</time>
                </p>
                {entry.preview && <p className="entry-excerpt">{entry.preview}</p>}
                <div className="journal-actions">
                  <button
                    type="button"
                    aria-label={`Restore ${entry.title}`}
                    disabled={restoring !== null}
                    onClick={() => restore(entry.id)}
                  >
                    {restoring === entry.id ? 'Restoring…' : 'Restore'}
                  </button>
                  <button
                    type="button"
                    className="danger-button"
                    aria-label={`Delete permanently: ${entry.title}`}
                    disabled={restoring !== null}
                    onClick={(event) =>
                      setDeleteTarget({ entry, returnFocus: event.currentTarget })
                    }
                  >
                    Delete permanently
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="journal-empty">
            <h3>No recently deleted entries</h3>
          </div>
        )}
      </section>
      {deleteTarget && (
        <DeleteEntryDialog
          permanent
          entry={deleteTarget.entry}
          returnFocus={deleteTarget.returnFocus}
          onCancel={() => setDeleteTarget(null)}
          onDeleted={(id) => {
            setEntries((current) => current.filter((entry) => entry.id !== id));
            setDeleteTarget(null);
            backLinkRef.current?.focus();
          }}
        />
      )}
    </Window>
  );
}
