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

export default function Home() {
  const { user, logout } = useAuth();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [showCalendar, setShowCalendar] = useState(false);
  const newEntryRef = useRef(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    api
      .entries()
      .then((data) => {
        if (!cancelled) setEntries(data.entries);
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
  }, [user.id, loadAttempt]);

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
                  download={downloadJournalEntry}
                  entry={entry}
                  onDelete={(selected, returnFocus) => {
                    setDeleteTarget({ entry: selected, returnFocus });
                  }}
                />
              </article>
            ))}
          </div>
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
