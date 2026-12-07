import multer from 'multer';
import { env } from '../config/env.js';
import { MAX_IMAGES_PER_SAVE } from './upload.js';

export function notFound(_req, res) {
  res.status(404).json({ message: 'Not found.' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_COUNT') {
    return res.status(400).json({ message: `Choose up to ${MAX_IMAGES_PER_SAVE} images per save.` });
  }
  if (err.type === 'entity.too.large') {
    return res
      .status(413)
      .json({ message: 'This request is too large. Please shorten it and try again.' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ message: 'Request body is not valid JSON.' });
  }
  if (err.message === 'Not allowed by CORS') {
    return res.status(403).json({ message: 'Origin not allowed.' });
  }

  console.error(err);
  res.status(500).json({
    message: 'Something went wrong on our end. Please try again.',
    ...(env.isProd ? {} : { detail: err.message }),
  });
}
