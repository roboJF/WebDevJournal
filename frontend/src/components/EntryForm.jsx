import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { createEntryProtection, encryptEntry } from '../utils/entryEncryption.js';
import { loadEntryImage } from '../utils/entryImages.js';
import { encryptImage } from '../utils/imageEncryption.js';
import Field from './Field.jsx';
import JournalImage from './JournalImage.jsx';

const MAX_IMAGES_PER_SAVE = 5;

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function SelectedImage({ file, onRemove }) {
  const [previewUrl, setPreviewUrl] = useState('');

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <div className="entry-attachment">
      {previewUrl && <img src={previewUrl} alt="" />}
      <span className="entry-attachment-name">{file.name}</span>
      <button
        type="button"
        className="danger-button"
        aria-label={`Remove ${file.name}`}
        onClick={onRemove}
      >
        Remove
      </button>
    </div>
  );
}

export default function EntryForm({ initialEntry, onSaved, onCancel, onDirtyChange }) {
  const { encryptionKey } = useAuth();
  const editing = !!initialEntry;
  const existingProtection = initialEntry?.protection;
  const existingImageKey = initialEntry?.privateKey ?? encryptionKey;
  const [initialForm] = useState(() => ({
    title: initialEntry?.title ?? '',
    date: initialEntry?.date ?? today(),
    content: initialEntry?.content ?? '',
    images: initialEntry?.images ?? [],
    newImages: [],
    passwordProtected: Boolean(existingProtection),
    password: '',
  }));
  const [form, setForm] = useState(initialForm);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const mountedRef = useRef(false);
  const imageInputRef = useRef(null);
  const nextImageId = useRef(0);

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

  function updateImageSelection(images) {
    const input = imageInputRef.current;
    if (images.length) {
      const selection = new DataTransfer();
      for (const { file } of images) selection.items.add(file);
      input.files = selection.files;
    } else {
      input.value = '';
    }
    if (images.length <= MAX_IMAGES_PER_SAVE && fieldErrors.image) {
      setFieldErrors((current) => ({ ...current, image: undefined }));
    }
    updateForm({ ...form, newImages: images.length ? images : initialForm.newImages });
  }

  function addSelectedImages(event) {
    const selected = Array.from(event.currentTarget.files, (file) => ({
      id: nextImageId.current++,
      file,
    }));
    updateImageSelection([...form.newImages, ...selected]);
  }

  function removeSelectedImages(images) {
    updateImageSelection(images);
    imageInputRef.current.focus();
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (submitting) return;
    setFormError('');
    if (form.newImages.length > MAX_IMAGES_PER_SAVE) {
      setFieldErrors({ image: `Choose up to ${MAX_IMAGES_PER_SAVE} images per save.` });
      return;
    }
    setFieldErrors({});
    setSubmitting(true);
    try {
      let protection;
      if (form.passwordProtected) {
        protection =
          existingProtection && !form.password
            ? { ...existingProtection, key: initialEntry.privateKey }
            : await createEntryProtection(form.password, initialEntry?.privateKey);
      }

      const imageKey = protection?.key ?? encryptionKey;
      let retainedImages = form.images;
      let imagesToUpload = form.newImages.map(({ file }) => file);
      if (retainedImages.length && imageKey !== existingImageKey) {
        if (retainedImages.length + imagesToUpload.length > MAX_IMAGES_PER_SAVE) {
          throw new Error(
            `Changing protection can replace up to ${MAX_IMAGES_PER_SAVE} images per save.`,
          );
        }
        const existingImages = await Promise.all(
          retainedImages.map((url) =>
            loadEntryImage(initialEntry.id, initialEntry.images.indexOf(url), url, existingImageKey),
          ),
        );
        imagesToUpload = [...existingImages, ...imagesToUpload];
        retainedImages = [];
      }

      const encryptedPayload = await encryptEntry(form, encryptionKey, protection);
      const encryptedImages = await Promise.all(
        imagesToUpload.map(async (file, index) => {
          const bytes = await encryptImage(file, imageKey);
          return new File([bytes], `encrypted-image-${index + 1}.enc`, {
            type: 'application/octet-stream',
          });
        }),
      );
      const { entry } = editing
        ? await api.updateEntry(
            initialEntry.id,
            { encryptedPayload, images: retainedImages },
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
          <label className="entry-password-option">
            <input
              type="checkbox"
              checked={form.passwordProtected}
              onChange={(event) =>
                updateForm({ ...form, passwordProtected: event.target.checked, password: '' })
              }
            />
            Password protect this entry
          </label>
          {form.passwordProtected && (
            <Field
              label="Entry password"
              name="password"
              type="password"
              autoComplete="new-password"
              value={form.password}
              onChange={update}
              required={!existingProtection}
              hint={existingProtection ? 'Leave blank to keep the current password.' : undefined}
            />
          )}
          {editing && form.images.length > 0 && (
            <div className="entry-attachment-grid">
              <label>Existing images</label>

              {form.images.map((url) => (
                <div className="entry-attachment" key={url}>
                  <JournalImage
                    url={url}
                    entryId={initialEntry.id}
                    imageIndex={(initialEntry.images || []).indexOf(url)}
                    encryptionKey={existingImageKey}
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
            ref={imageInputRef}
            error={fieldErrors.image}
            onChange={addSelectedImages}
          />
          {form.newImages.length > 0 && (
            <section aria-label="Selected images">
              <div className="entry-attachment-heading">
                <h3>Selected images</h3>
                <button type="button" onClick={() => removeSelectedImages([])}>
                  Clear selected images
                </button>
              </div>
              <div className="entry-attachment-grid">
                {form.newImages.map(({ id, file }) => (
                  <SelectedImage
                    key={id}
                    file={file}
                    onRemove={() =>
                      removeSelectedImages(form.newImages.filter((image) => image.id !== id))
                    }
                  />
                ))}
              </div>
            </section>
          )}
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
