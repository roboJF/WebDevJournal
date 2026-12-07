import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export { cloudinary };

export const MAX_IMAGES_PER_SAVE = 5;

export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024 + 1024,
    files: MAX_IMAGES_PER_SAVE,
  },
  fileFilter: (_req, file, callback) => {
    if (file.mimetype.startsWith('image/') || file.mimetype === 'application/octet-stream') {
      callback(null, true);
    } else {
      callback(new Error('Only image files are allowed.'));
    }
  },
});

export function validateImageUploads(req, res, next) {
  const magic = Buffer.from('MUSEIMG1');
  const invalidEncryptedImage = (req.files || []).some(
    (file) =>
      file.mimetype !== 'application/octet-stream' ||
      file.buffer.length < magic.length + 12 + 16 ||
      !file.buffer.subarray(0, magic.length).equals(magic),
  );

  if (invalidEncryptedImage) {
    return res.status(400).json({ message: 'Images must be encrypted before upload.' });
  }
  return next();
}
