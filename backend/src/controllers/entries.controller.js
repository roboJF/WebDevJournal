import mongoose from 'mongoose';
import { Entry } from '../models/Entry.js';
import { Readable } from 'stream';
import { cloudinary } from '../middleware/upload.js';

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
    const { title, date, content } = req.body;
    const images = await uploadImages(req.files);

    const entry = await Entry.create({
      user: req.user.id,
      title,
      date,
      content,
      images,
    });

    return res.status(201).json({ entry });
  } catch (err) {
    return next(err);
  }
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

async function uploadImages(files = []) {
  return Promise.all(
    files.map(
      (file) =>
        new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream(
            {
              folder: 'muse/entries',
              resource_type: 'image',
              transformation: [
                { width: 1600, height: 1600, crop: 'limit' },
                { quality: 'auto', fetch_format: 'auto' },
              ],
            },
            (error, result) => {
              if (error) {
                reject(error);
              } else {
                resolve(result.secure_url);
              }
            },
          );

          stream.end(file.buffer);
        }),
    ),
  );
}

function getCloudinaryPublicId(url) {
  try {
    const pathname = new URL(url).pathname;
    const marker = '/image/upload/';
    const markerIndex = pathname.indexOf(marker);
    if (markerIndex === -1) return null;

    const parts = pathname
      .slice(markerIndex + marker.length)
      .split('/')
      .filter(Boolean);
    if (parts[0]?.startsWith('v') && /^v\d+$/.test(parts[0])) parts.shift();

    const fileName = parts.pop();
    if (!fileName) return null;
    parts.push(fileName.replace(/\.[^/.]+$/, ''));
    return parts.join('/') || null;
  } catch {
    return null;
  }
}

async function deleteCloudinaryImages(urls) {
  if (process.env.NODE_ENV === 'test') return;

  await Promise.all(
    urls.map(async (url) => {
      const publicId = getCloudinaryPublicId(url);
      if (!publicId) return;
      const { result } = await cloudinary.uploader.destroy(publicId, {
        resource_type: 'image',
        invalidate: true,
      });
      if (result !== 'ok' && result !== 'not found') {
        throw new Error('Cloudinary did not confirm image deletion.');
      }
    }),
  );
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

    const currentImages = existingEntry.images || [];
    const parsedRetainedImages = parseRetainedImages(req.body.images);
    const retainedImages =
      parsedRetainedImages === undefined
        ? currentImages
        : parsedRetainedImages.filter((url) => currentImages.includes(url));
    const newImages = await uploadImages(req.files);
    const images = [...retainedImages, ...newImages];
    const removedImages = currentImages.filter((url) => !retainedImages.includes(url));

    const entry = await Entry.findOneAndUpdate(
      { _id: entryId, user: req.user.id, ...activeEntry },
      {
        $set: {
          title: req.body.title,
          date: req.body.date,
          content: req.body.content,
          images,
        },
      },
      { returnDocument: 'after', runValidators: true },
    );
    if (!entry) {
      await deleteCloudinaryImages(newImages).catch((err) => {
        console.error('Failed to delete unused Cloudinary images:', err.message);
      });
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
      .select('title date expiresAt')
      .lean();

    return res.json({
      entries: entries.map(({ _id, title, date, expiresAt }) => ({
        id: _id.toString(),
        title,
        date,
        expiresAt,
      })),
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

export async function purgeExpiredEntries() {
  const expired = Entry.find({ expiresAt: { $lte: new Date() } }).select('expiresAt');
  for await (const entry of expired.cursor()) {
    try {
      const filter = { _id: entry.id, expiresAt: entry.expiresAt };
      // Mark first so a restore near the cutoff cannot race attachment cleanup.
      const claimed = await Entry.findOneAndUpdate(
        filter,
        {
          $set: { purging: true },
          $unset: { title: 1, date: 1, content: 1 },
        },
        { timestamps: false },
      ).select('images');
      if (!claimed) continue;
      // Keep the record for retry if storage cleanup fails. Expired entries cannot be restored.
      await deleteCloudinaryImages(claimed.images ?? []);
      await Entry.deleteOne(filter);
    } catch (err) {
      console.error('Failed to purge an expired journal entry:', err.message);
    }
  }
}
