import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { api } from '../api/client.js';
import Window from '../components/Window.jsx';
import EntryMenu from '../components/EntryMenu.jsx';
import DeleteEntryDialog from '../components/DeleteEntryDialog.jsx';
import JournalCalendar from '../components/JournalCalendar.jsx';
import { formatEntryDate, previewEntryContent } from '../utils/entries.js';
import { downloadJournalEntry } from '../utils/journalExport.js';
import { decryptEntryRecord, encryptEntry } from '../utils/entryEncryption.js';

export default function Home() {
  const { user, logout, encryptionKey } = useAuth();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [migrationWarning, setMigrationWarning] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState(null);
  // AI source: OpenAI Codex, prompted by Mario Scotto.
  // Generated contribution: Calendar toggle and calendar rendering on the journal home page.
  // Request context: Calendar with a default list view and monthly, weekly and daily views.
  // Implementation prompt: "Can you create the calendar feature for me please?"
  const [showCalendar, setShowCalendar] = useState(false);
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
      className="journal-window"
      onHomeClick={(event) => {
        if (
          event.button === 0 &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          !event.altKey
        ) {
          setShowCalendar(false);
        }
      }}
      actions={
        <button className="titlebar-btn" onClick={logout}>
          Log out
        </button>
      }
    >
      <section className="journal-content" aria-labelledby="journal-heading">
        <header className="journal-header journal-home-header">
          <button
            type="button"
            className="journal-view-toggle"
            aria-label={showCalendar ? 'List view' : 'Calendar view'}
            title={showCalendar ? 'List view' : 'Calendar view'}
            onClick={() => setShowCalendar((current) => !current)}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              {showCalendar ? (
                <path d="M4 6h2m3 0h11M4 12h2m3 0h11M4 18h2m3 0h11" />
              ) : (
                <>
                  <rect x="3" y="5" width="18" height="16" />
                  <path d="M7 3v4m10-4v4M3 10h18m-14 5h2m3 0h2m3 0h2" />
                </>
              )}
            </svg>
          </button>
          <h2 id="journal-heading">{showCalendar ? 'Journal calendar' : 'Journal entries'}</h2>
          <div className="journal-actions">
            {/* AI source: OpenAI Codex, prompted by Mario Scotto.
                Generated contribution: Link to the Recently Deleted page.
                Request context: Recently Deleted with automatic permanent deletion after 30 days.
                Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?" */}
            <Link className="button-link" to="/entries/recently-deleted">
              Recently Deleted
            </Link>
            <Link className="button-link" to="/entries/new" ref={newEntryRef}>
              New entry
            </Link>
          </div>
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
        ) : showCalendar ? (
          <JournalCalendar entries={entries} />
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
                    {entry.protection ? (
                      <p className="muted">Private entry</p>
                    ) : (
                      <p className="entry-excerpt">{previewEntryContent(entry.content)}</p>
                    )}
                  </Link>
                  <EntryMenu
                    download={(selected) => downloadJournalEntry(selected, encryptionKey)}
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
