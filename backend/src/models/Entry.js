import mongoose from 'mongoose';

const entrySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    // Keep the journal date as a calendar date, without a timezone conversion.
    date: { type: String, required: true },
    content: {
      type: String,
      required: true,
      maxlength: 100000,
      validate: (value) => value.trim().length > 0,
    },
    images: {
      type: [String],
      default: [],
    },
    expiresAt: Date,
    purging: Boolean,
  },
  { timestamps: true },
);

entrySchema.index({ user: 1, date: -1, createdAt: -1 });
entrySchema.index({ expiresAt: 1 }, { sparse: true });
entrySchema.set('toJSON', {
  transform(_doc, ret) {
    return {
      id: ret._id.toString(),
      title: ret.title,
      date: ret.date,
      content: ret.content,
      images: ret.images || [],
      createdAt: ret.createdAt,
      updatedAt: ret.updatedAt,
      ...(ret.expiresAt && { expiresAt: ret.expiresAt }),
    };
  },
});

export const Entry = mongoose.model('Entry', entrySchema);
