import { Router } from 'express';
import { body } from 'express-validator';
import {
  listEntries,
  createEntry,
  getEntry,
  getEntryImage,
  updateEntry,
  deleteEntry,
  listDeletedEntries,
  restoreEntry,
  permanentlyDeleteEntry,
} from '../controllers/entries.controller.js';
import { requireAuth } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { MAX_IMAGES_PER_SAVE, upload, validateImageUploads } from '../middleware/upload.js';

const router = Router();

router.use(requireAuth);

const encryptedPayloadRule = body('encryptedPayload')
  .exists()
  .withMessage('Encrypted entry content is required.')
  .bail()
  .custom((value, { req }) => {
    if (
      req.body.title !== undefined ||
      req.body.date !== undefined ||
      req.body.content !== undefined
    ) {
      throw new Error('Send entry text only as an encrypted payload.');
    }

    let payload = value;
    if (typeof payload === 'string') {
      try {
        payload = JSON.parse(payload);
      } catch {
        throw new Error('Invalid encrypted entry payload.');
      }
    }

    const validBase64 = (value) => /^[A-Za-z0-9+/]+={0,2}$/.test(value) && value.length % 4 === 0;
    if (
      !payload ||
      typeof payload !== 'object' ||
      payload.version !== 1 ||
      payload.algorithm !== 'AES-GCM' ||
      typeof payload.iv !== 'string' ||
      payload.iv.length !== 16 ||
      !validBase64(payload.iv) ||
      typeof payload.ciphertext !== 'string' ||
      payload.ciphertext.length < 24 ||
      payload.ciphertext.length > 600000 ||
      !validBase64(payload.ciphertext)
    ) {
      throw new Error('Invalid encrypted entry payload.');
    }

    return true;
  })
  .withMessage('Invalid encrypted entry payload.');

const entryRules = [encryptedPayloadRule];

router.get('/', listEntries);
// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Routes for listing recoverable entries and restoring one.
// Request context: Recently Deleted with automatic permanent deletion after 30 days.
// Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
router.get('/recently-deleted', listDeletedEntries);
router.post('/:entryId/restore', restoreEntry);
router.delete('/:entryId/permanent', permanentlyDeleteEntry);
router.get('/:entryId/images/:imageIndex', getEntryImage);
router.get('/:entryId', getEntry);
router.post(
  '/',
  upload.array('images', MAX_IMAGES_PER_SAVE),
  validateImageUploads,
  entryRules,
  validate,
  createEntry,
);
router.put(
  '/:entryId',
  upload.array('images', MAX_IMAGES_PER_SAVE),
  validateImageUploads,
  entryRules,
  validate,
  updateEntry,
);
router.delete('/:entryId', deleteEntry);

export default router;
