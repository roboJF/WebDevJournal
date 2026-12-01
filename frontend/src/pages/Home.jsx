import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';
import Window from '../components/Window.jsx';
import EntryMenu from '../components/EntryMenu.jsx';
import DeleteEntryDialog from '../components/DeleteEntryDialog.jsx';
import { formatEntryDate, previewEntryContent } from '../utils/entries.js';
import { decryptEntryRecord, encryptEntry } from '../utils/entryEncryption.js';

export default function Home() {
  const { user, logout, encryptionKey } = useAuth();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [migrationWarning, setMigrationWarning] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const newEntryRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    setMigrationWarning(false);
    api
      .entries()
      .then(async (data) => {
        let migrationFailed = false;
        const decodedEntries = await Promise.all(
          data.entries.map(async (record) => {
            const decoded = await decryptEntryRecord(record, encryptionKey);
            if (!decoded.needsEncryptionMigration) return decoded;

            try {
              const encryptedPayload = await encryptEntry(decoded, encryptionKey);
              const { entry: saved } = await api.updateEntry(
                decoded.id,
                { encryptedPayload, images: decoded.images || [], migrateLegacy: true },
                [],
              );
              return decryptEntryRecord(saved, encryptionKey);
            } catch {
              migrationFailed = true;
              return decoded;
            }
          }),
        );
        decodedEntries.sort(
          (a, b) =>
            b.date.localeCompare(a.date) ||
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
        if (!cancelled) {
          setEntries(decodedEntries);
          setMigrationWarning(migrationFailed);
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user.id, loadAttempt, encryptionKey]);

  return (
    <Window
      title="Muse"
      className="journal-window"
      actions={
        <button className="titlebar-btn" onClick={logout}>
          Log out
        </button>
      }
    >
      <section className="journal-content" aria-labelledby="journal-heading">
        <header className="journal-header">
          <div>
            <h2 id="journal-heading">Journal entries</h2>
            <p className="muted">A space for your thoughts and memories.</p>
          </div>
          <Link className="button-link" to="/entries/new" ref={newEntryRef}>
            New entry
          </Link>
        </header>
        {loading ? (
          <p className="loading" role="status">
            Loading journal entries…
          </p>
        ) : loadError ? (
          <div className="alert" role="alert">
            <p>{loadError}</p>
            <button type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
              Try again
            </button>
          </div>
        ) : entries.length ? (
          <>
            {migrationWarning && (
              <p className="alert" role="alert">
                Some older entries could not be encrypted yet. They remain readable, but are still
                stored as plaintext. Reload to retry.
              </p>
            )}
            <div className="journal-list">
              {entries.map((entry) => (
                <article className="journal-entry entry-card" key={entry.id}>
                  <Link className="entry-preview" to={`/entries/${entry.id}`}>
                    <header>
                      <h3>{entry.title}</h3>
                      <time className="muted" dateTime={entry.date}>
                        {formatEntryDate(entry.date)}
                      </time>
                    </header>
                    <p className="entry-excerpt">{previewEntryContent(entry.content)}</p>
                  </Link>
                  <EntryMenu
                    entry={entry}
                    onDelete={(selected, returnFocus) => {
                      setDeleteTarget({ entry: selected, returnFocus });
                    }}
                  />
                </article>
              ))}
            </div>
          </>
        ) : (
          <div className="journal-empty">
            <h3>No journal entries yet</h3>
            <p className="muted">Select New entry to write your first journal entry.</p>
          </div>
        )}
      </section>
      <footer className="journal-footer">
        Signed in as <strong>{user.username}</strong>.
      </footer>
      {deleteTarget && (
        <DeleteEntryDialog
          entry={deleteTarget.entry}
          returnFocus={deleteTarget.returnFocus}
          onCancel={() => setDeleteTarget(null)}
          onDeleted={(id) => {
            setEntries((current) => current.filter((entry) => entry.id !== id));
            setDeleteTarget(null);
            newEntryRef.current?.focus();
          }}
        />
      )}
    </Window>
  );
}
