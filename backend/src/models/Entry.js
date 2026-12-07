import mongoose from 'mongoose';

const entrySchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    title: { type: String, trim: true, maxlength: 200 },
    // Keep the journal date as a calendar date, without a timezone conversion.
    date: { type: String },
    content: {
      type: String,
      maxlength: 100000,
      validate: (value) => typeof value === 'string' && value.trim().length > 0,
    },
    encryptedPayload: {
      version: { type: Number, required: false },
      algorithm: { type: String, required: false },
      iv: { type: String, required: false },
      ciphertext: { type: String, required: false },
    },
    images: {
      type: [String],
      default: [],
    },
    // AI source: OpenAI Codex, prompted by Mario Scotto.
    // Generated contribution: Recovery fields, expiration index and serialized expiration time.
    // Request context: Recently Deleted with automatic permanent deletion after 30 days.
    // Implementation prompt: "Sounds good. Could you go ahead and do that for me, please?"
    expiresAt: Date,
    purging: Boolean,
  },
  { timestamps: true },
);

entrySchema.index({ user: 1, date: -1, createdAt: -1 });
entrySchema.index({ expiresAt: 1 }, { sparse: true });
entrySchema.index({ user: 1, createdAt: -1 });
entrySchema.set('toJSON', {
  transform(_doc, ret) {
    const serialized = {
      id: ret._id.toString(),
      images: ret.images || [],
      createdAt: ret.createdAt,
      updatedAt: ret.updatedAt,
      ...(ret.expiresAt && { expiresAt: ret.expiresAt }),
    };
    if (ret.encryptedPayload?.ciphertext) {
      serialized.encryptedPayload = ret.encryptedPayload;
    } else {
      serialized.title = ret.title;
      serialized.date = ret.date;
      serialized.content = ret.content;
    }
    return serialized;
  },
});

export const Entry = mongoose.model('Entry', entrySchema);
