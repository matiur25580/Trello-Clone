const mongoose = require('mongoose');

const workspaceRole = ['Admin', 'Editor', 'Commenter', 'Viewer'];
const memberSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  role: { type: String, enum: workspaceRole, required: true },
  joinedAt: { type: Date, default: Date.now }
}, { _id: false });
const invitationSchema = new mongoose.Schema({
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  role: { type: String, enum: workspaceRole, required: true },
  tokenHash: { type: String, required: true, select: false },
  invitedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  expiresAt: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now }
});

const workspaceSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 100 },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  members: { type: [memberSchema], default: [] },
  invitations: { type: [invitationSchema], default: [] }
}, { timestamps: true });

workspaceSchema.index({ owner: 1, updatedAt: -1 });
workspaceSchema.index({ 'members.user': 1, updatedAt: -1 });
module.exports = mongoose.models.Workspace || mongoose.model('Workspace', workspaceSchema);
