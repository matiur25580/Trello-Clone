const mongoose = require('mongoose');

const commentSchema = new mongoose.Schema({
  board: { type: mongoose.Schema.Types.ObjectId, ref: 'Board', required: true, index: true },
  card: { type: mongoose.Schema.Types.ObjectId, ref: 'Card', required: true, index: true },
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  body: { type: String, required: true, trim: true, minlength: 1, maxlength: 5000 }
}, { timestamps: true });

commentSchema.index({ card: 1, createdAt: -1, _id: -1 });
module.exports = mongoose.models.CardComment || mongoose.model('CardComment', commentSchema);
