import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { Entry } from '../models/Entry.js';
import { Readable } from 'stream';
import { cloudinary } from '../middleware/upload.js';

// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: 30-day expiry, active-entry filtering, soft deletion, restoration and
// scheduled cleanup.
// Request context: Recently Deleted with automatic permanent deletion after 30 days.
// Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
const retentionMs = 30 * 24 * 60 * 60 * 1000;
const activeEntry = { expiresAt: null };

export async function listEntries(req, res, next) {
  try {
    const entries = await Entry.find({ user: req.user.id, ...activeEntry }).sort({
      date: -1,
      createdAt: -1,
    });
    return res.json({ entries });
  } catch (err) {
    return next(err);
  }
}

export async function createEntry(req, res, next) {
  try {
    const encryptedPayload = parseEncryptedPayload(req.body.encryptedPayload);
    const entryId = new mongoose.Types.ObjectId();
    const entry = await saveWithUploadedImages(req.files, entryId, (images) =>
      Entry.create({ _id: entryId, user: req.user.id, encryptedPayload, images }),
    );

    return res.status(201).json({ entry });
  } catch (err) {
    return next(err);
  }
}

function parseEncryptedPayload(value) {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

export async function getEntry(req, res, next) {
  try {
    const { entryId } = req.params;
    if (!mongoose.isObjectIdOrHexString(entryId)) {
      return res.status(404).json({ message: 'Journal entry not found.' });
    }

    const entry = await Entry.findOne({ _id: entryId, user: req.user.id, ...activeEntry });
    if (!entry) {
      return res.status(404).json({ message: 'Journal entry not found.' });
    }
    return res.json({ entry });
  } catch (err) {
    return next(err);
  }
}

export async function getEntryImage(req, res, next) {
  try {
    const { entryId, imageIndex } = req.params;
    const index = /^\d+$/.test(imageIndex) ? Number(imageIndex) : -1;
    if (!mongoose.isObjectIdOrHexString(entryId) || !Number.isSafeInteger(index) || index < 0) {
      return res.status(404).json({ message: 'Journal image not found.' });
    }

    const entry = await Entry.findOne({ _id: entryId, user: req.user.id });
    const imageUrl = entry?.images?.[index];
    if (typeof imageUrl !== 'string' || !isEncryptedImageUrl(imageUrl)) {
      return res.status(404).json({ message: 'Journal image not found.' });
    }

    const imageResponse = await fetch(imageUrl);
    if (!imageResponse.ok) {
      throw new Error('Could not retrieve encrypted image from storage.');
    }

    const imageBytes = Buffer.from(await imageResponse.arrayBuffer());
    return res
      .status(200)
      .set('Cache-Control', 'private, no-store')
      .set('X-Content-Type-Options', 'nosniff')
      .type('application/octet-stream')
      .send(imageBytes);
  } catch (err) {
    return next(err);
  }
}

function isEncryptedImageUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.hostname === 'res.cloudinary.com' &&
      url.pathname.includes('/raw/upload/')
    );
  } catch {
    return false;
  }
}

async function uploadImages(files = []) {
  const uploads = await Promise.allSettled(
    files.map(
      (file) =>
        new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream(
            {
              folder: 'muse/entries',
              resource_type: 'raw',
              public_id: `${randomUUID()}.enc`,
            },
            (error, result) => {
              if (error) {
                reject(error);
              } else if (result?.secure_url) {
                resolve(result.secure_url);
              } else {
                reject(new Error('Cloudinary did not return an attachment URL.'));
              }
            },
          );

          stream.end(file.buffer);
        }),
    ),
  );
  const images = uploads
    .filter((upload) => upload.status === 'fulfilled')
    .map(({ value }) => value);
  const failedUpload = uploads.find((upload) => upload.status === 'rejected');
  if (failedUpload) {
    await discardUnusedUploads(images);
    throw failedUpload.reason;
  }
  return images;
}

function getCloudinaryPublicId(url) {
  try {
    const pathname = new URL(url).pathname;
    const resourceType = pathname.includes('/raw/upload/') ? 'raw' : 'image';
    const marker = `/${resourceType}/upload/`;
    const markerIndex = pathname.indexOf(marker);
    if (markerIndex === -1) return null;

    const parts = pathname
      .slice(markerIndex + marker.length)
      .split('/')
      .filter(Boolean);
    if (parts[0]?.startsWith('v') && /^v\d+$/.test(parts[0])) parts.shift();

    const fileName = parts.pop();
    if (!fileName) return null;
    parts.push(resourceType === 'raw' ? fileName : fileName.replace(/\.[^/.]+$/, ''));
    return parts.join('/') || null;
  } catch {
    return null;
  }
}

async function deleteCloudinaryImages(urls) {
  await Promise.all(
    urls.map(async (url) => {
      const publicId = getCloudinaryPublicId(url);
      if (!publicId) return;
      const resourceType = new URL(url).pathname.includes('/raw/upload/') ? 'raw' : 'image';
      const { result } = await cloudinary.uploader.destroy(publicId, {
        resource_type: resourceType,
        invalidate: true,
      });
      if (result !== 'ok' && result !== 'not found') {
        throw new Error('Cloudinary did not confirm attachment deletion.');
      }
    }),
  );
}

async function discardUnusedUploads(images) {
  await deleteCloudinaryImages(images).catch((err) => {
    console.error('Failed to delete unused Cloudinary images:', err.message);
  });
}

async function saveWithUploadedImages(files, entryId, save) {
  const images = await uploadImages(files);
  let entry;
  try {
    entry = await save(images);
  } catch (err) {
    if (images.length) {
      try {
        // A write can succeed before its response is lost. Keep any images it linked.
        const saved = await Entry.findOne({ _id: entryId }, 'images', { readPreference: 'primary' });
        const linkedImages = saved?.images ?? [];
        await discardUnusedUploads(images.filter((url) => !linkedImages.includes(url)));
      } catch (lookupError) {
        console.error('Could not verify the entry save before cleaning up uploads:', lookupError);
      }
    }
    throw err;
  }
  if (!entry) await discardUnusedUploads(images);
  return entry;
}

function parseRetainedImages(value) {
  if (value === undefined) return undefined;
  if (Array.isArray(value)) return value.filter((url) => typeof url === 'string');
  if (typeof value !== 'string') return [];

  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [value];
  }
}

export async function updateEntry(req, res, next) {
  try {
    const { entryId } = req.params;
    if (!mongoose.isObjectIdOrHexString(entryId)) {
      return res.status(404).json({ message: 'Journal entry not found.' });
    }

    const existingEntry = await Entry.findOne({
      _id: entryId,
      user: req.user.id,
      ...activeEntry,
    });

    if (!existingEntry) {
      return res.status(404).json({ message: 'Journal entry not found.' });
    }

    const migrateLegacy = req.body.migrateLegacy === true || req.body.migrateLegacy === 'true';
    if (migrateLegacy && existingEntry.encryptedPayload?.ciphertext) {
      return res.json({ entry: existingEntry });
    }

    const currentImages = existingEntry.images || [];
    const parsedRetainedImages = parseRetainedImages(req.body.images);
    const retainedImages =
      parsedRetainedImages === undefined
        ? currentImages
        : parsedRetainedImages.filter((url) => currentImages.includes(url));
    const encryptedPayload = parseEncryptedPayload(req.body.encryptedPayload);
    const removedImages = currentImages.filter((url) => !retainedImages.includes(url));

    const updateFilter = { _id: entryId, user: req.user.id, ...activeEntry };
    if (migrateLegacy) updateFilter['encryptedPayload.ciphertext'] = { $exists: false };

    const entry = await saveWithUploadedImages(req.files, entryId, (newImages) =>
      Entry.findOneAndUpdate(
        updateFilter,
        {
          $set: { encryptedPayload, images: [...retainedImages, ...newImages] },
          $unset: { title: '', date: '', content: '' },
        },
        { returnDocument: 'after', runValidators: true, timestamps: !migrateLegacy },
      ),
    );
    if (!entry) {
      if (migrateLegacy) {
        const currentEntry = await Entry.findOne({
          _id: entryId,
          user: req.user.id,
          ...activeEntry,
        });
        if (currentEntry?.encryptedPayload?.ciphertext) {
          return res.json({ entry: currentEntry });
        }
      }
      return res.status(404).json({ message: 'Journal entry not found.' });
    }

    if (removedImages.length) {
      await deleteCloudinaryImages(removedImages).catch((err) => {
        console.error('Failed to delete Cloudinary images:', err);
      });
    }

    return res.json({ entry });
  } catch (err) {
    return next(err);
  }
}

export async function deleteEntry(req, res, next) {
  try {
    const { entryId } = req.params;
    if (!mongoose.isObjectIdOrHexString(entryId)) {
      return res.status(404).json({ message: 'Journal entry not found.' });
    }

    const entry = await Entry.findOneAndUpdate(
      { _id: entryId, user: req.user.id, ...activeEntry },
      { $set: { expiresAt: new Date(Date.now() + retentionMs) } },
      { timestamps: false },
    );
    if (!entry) {
      return res.status(404).json({ message: 'Journal entry not found.' });
    }
    return res.status(204).end();
  } catch (err) {
    return next(err);
  }
}

export async function listDeletedEntries(req, res, next) {
  try {
    const entries = await Entry.find({
      user: req.user.id,
      expiresAt: { $gt: new Date() },
      purging: { $ne: true },
    })
      .sort({ expiresAt: -1 })
      .select('title date content encryptedPayload expiresAt')
      .lean();

    return res.json({
      entries: entries.map(({ _id, title, date, content, encryptedPayload, expiresAt }) => {
        if (encryptedPayload?.ciphertext) {
          return { id: _id.toString(), encryptedPayload, expiresAt };
        }
        // Match the homepage excerpt while returning only the preview for deleted entries.
        const characters = Array.from((content ?? '').replace(/\s+/g, ' ').trim());
        const preview = characters.slice(0, 160).join('') + (characters.length > 160 ? '…' : '');
        return { id: _id.toString(), title, date, expiresAt, preview };
      }),
    });
  } catch (err) {
    return next(err);
  }
}

export async function restoreEntry(req, res, next) {
  try {
    const { entryId } = req.params;
    if (!mongoose.isObjectIdOrHexString(entryId)) {
      return res.status(404).json({ message: 'Deleted journal entry not found.' });
    }

    const entry = await Entry.findOneAndUpdate(
      {
        _id: entryId,
        user: req.user.id,
        expiresAt: { $gt: new Date() },
        purging: { $ne: true },
      },
      { $unset: { expiresAt: 1 } },
      { returnDocument: 'after', timestamps: false },
    );
    if (!entry) {
      return res.status(404).json({ message: 'Deleted journal entry not found.' });
    }
    return res.json({ entry });
  } catch (err) {
    return next(err);
  }
}

export async function permanentlyDeleteEntry(req, res, next) {
  try {
    const { entryId } = req.params;
    if (!mongoose.isObjectIdOrHexString(entryId)) {
      return res.status(404).json({ message: 'Deleted journal entry not found.' });
    }

    const now = new Date();
    const entry = await markEntryForPurge(
      { _id: entryId, user: req.user.id, expiresAt: { $gt: now }, purging: { $ne: true } },
      now,
    );
    if (!entry) {
      return res.status(404).json({ message: 'Deleted journal entry not found.' });
    }

    try {
      await finishEntryPurge(entry);
      return res.status(204).end();
    } catch (err) {
      // The entry is already irrecoverable. The scheduled purge will retry cleanup.
      console.error('Failed to finish purging a journal entry:', err.message);
      return res.status(202).end();
    }
  } catch (err) {
    return next(err);
  }
}

function markEntryForPurge(filter, expiresAt) {
  // Mark and clear the journal text atomically so a restore cannot race attachment cleanup.
  return Entry.findOneAndUpdate(
    filter,
    {
      $set: { purging: true, expiresAt },
      $unset: { title: 1, date: 1, content: 1 },
    },
    { returnDocument: 'after', timestamps: false },
  ).select('images expiresAt');
}

async function finishEntryPurge(entry) {
  await deleteCloudinaryImages(entry.images ?? []);
  await Entry.deleteOne({ _id: entry.id, expiresAt: entry.expiresAt, purging: true });
}

export async function purgeExpiredEntries() {
  const expired = Entry.find({ expiresAt: { $lte: new Date() } }).select('expiresAt');
  for await (const entry of expired.cursor()) {
    try {
      const filter = { _id: entry.id, expiresAt: entry.expiresAt };
      const claimed = await markEntryForPurge(filter, entry.expiresAt);
      if (claimed) await finishEntryPurge(claimed);
    } catch (err) {
      console.error('Failed to purge an expired journal entry:', err.message);
    }
  }
}
