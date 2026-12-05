import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { encryptEntry } from '../utils/entryEncryption.js';
import { encryptImage } from '../utils/imageEncryption.js';
import Field from './Field.jsx';
import JournalImage from './JournalImage.jsx';

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export default function EntryForm({ initialEntry, onSaved, onCancel, onDirtyChange }) {
  const { encryptionKey } = useAuth();
  const editing = !!initialEntry;
  const [initialForm] = useState(() =>
    initialEntry
      ? {
          title: initialEntry.title,
          date: initialEntry.date,
          content: initialEntry.content,
          images: initialEntry.images || [],
          newImages: [],
        }
      : {
          title: '',
          date: today(),
          content: '',
          images: [],
          newImages: [],
        },
  );
  const [form, setForm] = useState(initialForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    onDirtyChange(false);
    return () => {
      mountedRef.current = false;
      onDirtyChange(false);
    };
  }, [onDirtyChange]);

  function updateForm(next) {
    // Update the guard in the same event so an immediate Back/Cancel sees the latest values.
    onDirtyChange(Object.keys(initialForm).some((key) => next[key] !== initialForm[key]));
    setForm(next);
  }

  function update(event) {
    updateForm({ ...form, [event.target.name]: event.target.value });
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    setFieldErrors({});
    setFormError('');
    setSubmitting(true);
    try {
      const encryptedPayload = await encryptEntry(form, encryptionKey);
      const encryptedImages = await Promise.all(
        form.newImages.map(async (file, index) => {
          const bytes = await encryptImage(file, encryptionKey);
          return new File([bytes], `encrypted-image-${index + 1}.bin`, {
            type: 'application/octet-stream',
          });
        }),
      );
      const { entry } = editing
        ? await api.updateEntry(
            initialEntry.id,
            { encryptedPayload, images: form.images },
            encryptedImages,
          )
        : await api.createEntry({ encryptedPayload, images: [] }, encryptedImages);
      onSaved(entry);
    } catch (err) {
      if (!mountedRef.current) return;
      setFieldErrors(err.fieldErrors || {});
      if (!Object.keys(err.fieldErrors || {}).length) setFormError(err.message);
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }

  const submitButtonLabel = submitting ? 'Saving…' : editing ? 'Save changes' : 'Save entry';

  return (
    <section className="entry-composer" aria-labelledby="entry-form-heading">
      <h2 id="entry-form-heading">{editing ? 'Edit journal entry' : 'New journal entry'}</h2>
      <form onSubmit={onSubmit}>
        {formError && (
          <p className="alert" role="alert">
            {formError}
          </p>
        )}
        <fieldset disabled={submitting}>
          <Field
            label="Title"
            name="title"
            value={form.title}
            onChange={update}
            error={fieldErrors.title}
            maxLength={200}
            required
            autoFocus
          />
          <Field
            label="Date"
            name="date"
            type="date"
            value={form.date}
            onChange={update}
            error={fieldErrors.date}
            min="0001-01-01"
            max="9999-12-31"
            required
          />
          <Field
            label="Written content"
            name="content"
            multiline
            rows={10}
            value={form.content}
            onChange={update}
            error={fieldErrors.content}
            maxLength={100000}
            required
          />
          {editing && form.images.length > 0 && (
            <div className="existing-images">
              <label>Existing images</label>

              {form.images.map((url) => (
                <div className="existing-image" key={url}>
                  <JournalImage
                    url={url}
                    entryId={initialEntry.id}
                    imageIndex={(initialEntry.images || []).indexOf(url)}
                    alt="Journal entry attachment"
                  />

                  <button
                    type="button"
                    className="danger-button"
                    onClick={() =>
                      updateForm({
                        ...form,
                        images: form.images.filter((imageUrl) => imageUrl !== url),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
          <Field
            label="Upload Image"
            name="image"
            type="file"
            accept="image/*"
            multiple
            onChange={(event) => updateForm({ ...form, newImages: Array.from(event.target.files) })}
          />
          <div className="entry-form-actions">
            <button type="submit">
              {submitting ? 'Saving…' : editing ? 'Save changes' : 'Save entry'}
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}
