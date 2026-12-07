import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import Window from '../components/Window.jsx';
import EntryForm from '../components/EntryForm.jsx';
import DeleteEntryDialog from '../components/DeleteEntryDialog.jsx';
import JournalImage from '../components/JournalImage.jsx';
import { formatEntryDate, formatEntryTimestamp } from '../utils/entries.js';
import { decryptEntryRecord, encryptEntry } from '../utils/entryEncryption.js';
import useUnsavedChanges from '../hooks/useUnsavedChanges.jsx';
import { downloadJournalEntry } from '../utils/journalExport.js';

export default function JournalEntry({ editing = false }) {
  const { entryId } = useParams();
  const navigate = useNavigate();
  const { user, logout, encryptionKey } = useAuth();
  const [entry, setEntry] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [migrationWarning, setMigrationWarning] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [downloadError, setDownloadError] = useState(null);
  const unsaved = useUnsavedChanges();

  useEffect(() => {
    let cancelled = false;
    setEntry(null);
    setLoading(true);
    setError(null);
    void api
      .entry(entryId)
      .then(async (data) => {
        const decoded = await decryptEntryRecord(data.entry, encryptionKey);
        if (decoded.needsEncryptionMigration) {
          try {
            const encryptedPayload = await encryptEntry(decoded, encryptionKey);
            const { entry: saved } = await api.updateEntry(
              decoded.id,
              { encryptedPayload, images: decoded.images || [], migrateLegacy: true },
              [],
            );
            Object.assign(decoded, await decryptEntryRecord(saved, encryptionKey));
          } catch {
            if (!cancelled) setMigrationWarning(true);
          }
        }
        if (!cancelled) setEntry(decoded);
      })
      .catch((err) => {
        if (!cancelled) setError(err);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [entryId, user.id, loadAttempt, editing, encryptionKey]);

  async function downloadPdf() {
    setDownloadError(null);
    try {
      await downloadJournalEntry(entry, encryptionKey);
    } catch (err) {
      setDownloadError({
        entryId: entry.id,
        message: err?.message || 'Could not download this entry.',
      });
    }
  }

  let entryContent;
  if (loading) {
    entryContent = (
      <p className="loading" role="status">
        Loading journal entry…
      </p>
    );
  } else if (error) {
    entryContent = (
      <div className="alert" role="alert">
        <p>{error.message}</p>
        {error.status !== 404 && (
          <button type="button" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
            Try again
          </button>
        )}
      </div>
    );
  } else if (editing && entry) {
    entryContent = (
      <EntryForm
        key={entry.id}
        initialEntry={entry}
        onDirtyChange={unsaved.setDirty}
        onSaved={(saved) => {
          unsaved.markClean();
          navigate(`/entries/${saved.id}`, { replace: true });
        }}
        onCancel={() => navigate(`/entries/${entry.id}`)}
      />
    );
  } else if (entry) {
    entryContent = (
      <article className="journal-entry entry-detail" aria-labelledby="entry-heading">
        <header>
          <h2 id="entry-heading">{entry.title}</h2>
          <time className="muted" dateTime={entry.date}>
            {formatEntryDate(entry.date)}
          </time>
          {entry.updatedAt && (
            <p className="entry-modified muted">
              Last modified:{' '}
              <time dateTime={entry.updatedAt}>{formatEntryTimestamp(entry.updatedAt)}</time>
            </p>
          )}
        </header>
        <p className="entry-content">{entry.content}</p>
        {entry.images && entry.images.length > 0 && (
          <div className="entry-images">
            {entry.images.map((url, index) => (
              <JournalImage
                key={url}
                url={url}
                entryId={entry.id}
                imageIndex={index}
                alt={`Journal entry attachment ${index + 1}`}
                loading="lazy"
              />
            ))}
          </div>
        )}
      </article>
    );
  }

  return (
    <Window
      className="journal-window"
      actions={
        <button className="titlebar-btn" onClick={() => unsaved.requestLeave(logout)}>
          Log out
        </button>
      }
    >
      <section
        className="journal-content"
        aria-label={editing ? 'Edit journal entry' : 'Journal entry'}
      >
        <header className="journal-header">
          <Link to={editing ? `/entries/${entryId}` : '/'}>
            {editing ? '← Back to entry' : '← Back to entries'}
          </Link>
          {!editing && !loading && !error && entry && (
            <div className="journal-actions">
              <Link className="button-link" to={`/entries/${entry.id}/edit`}>
                Edit
              </Link>
              <button
                type="button"
                className="download-button"
                title="Download PDF"
                onClick={downloadPdf}
              >
                Download PDF
              </button>
              <button
                type="button"
                className="danger-button"
                onClick={(event) => {
                  setDeleteTarget({ entry, returnFocus: event.currentTarget });
                }}
              >
                Delete
              </button>
            </div>
          )}
        </header>
        {!editing && downloadError && downloadError.entryId === entry?.id && (
          <p className="alert" role="alert">
            {downloadError.message}
          </p>
        )}
        {migrationWarning && (
          <p className="alert" role="alert">
            This older entry could not be encrypted yet. It remains readable, but is still stored as
            plaintext.
          </p>
        )}
        {entryContent}
      </section>
      <footer className="journal-footer">
        Signed in as <strong>{user.username}</strong>.
      </footer>
      {unsaved.confirmation}
      {deleteTarget && (
        <DeleteEntryDialog
          entry={deleteTarget.entry}
          returnFocus={deleteTarget.returnFocus}
          onCancel={() => setDeleteTarget(null)}
          onDeleted={() => navigate('/', { replace: true })}
        />
      )}
    </Window>
  );
}
