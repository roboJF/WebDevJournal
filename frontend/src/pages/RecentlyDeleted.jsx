import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api/client.js';
import Window from '../components/Window.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { formatEntryDate, formatEntryTimestamp } from '../utils/entries.js';

export default function RecentlyDeleted() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [restoring, setRestoring] = useState(null);
  const [restoreError, setRestoreError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    api
      .deletedEntries()
      .then(({ entries }) => {
        if (!cancelled) setEntries(entries);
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
  }, [user.id, loadAttempt]);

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
      title="Muse"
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
          <Link className="button-link" to="/">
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
                <button
                  type="button"
                  aria-label={`Restore ${entry.title}`}
                  disabled={restoring !== null}
                  onClick={() => restore(entry.id)}
                >
                  {restoring === entry.id ? 'Restoring…' : 'Restore'}
                </button>
              </article>
            ))}
          </div>
        ) : (
          <div className="journal-empty">
            <h3>No recently deleted entries</h3>
          </div>
        )}
      </section>
    </Window>
  );
}
