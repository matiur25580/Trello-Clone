const express = require('express');
const crypto = require('node:crypto');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const User = require('../models/User');
const Workspace = require('../models/Workspace');
const { ROLES, roleFor, hasPermission } = require('../utils/workspacePermissions');
const { sendWorkspaceInvitation } = require('../utils/sendWorkspaceInvitation');

const router = express.Router();
const emailPattern = /^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/;
router.use(auth());

const validId = (value) => mongoose.isValidObjectId(value);
const tokenDigest = (token) => crypto.createHash('sha256').update(token).digest('hex');
async function getWorkspace(id, userId) {
  if (!validId(id)) return null;
  const workspace = await Workspace.findById(id);
  return workspace && roleFor(workspace, userId) ? workspace : null;
}
function canAssignRole(actorRole, targetRole) {
  return actorRole === 'Owner' || (actorRole === 'Admin' && targetRole !== 'Admin');
}

router.post('/', async (req, res, next) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (name.length < 2 || name.length > 100) return res.status(400).json({ message: 'Workspace name must be 2–100 characters.' });
    const workspace = await Workspace.create({ name, owner: req.user._id });
    return res.status(201).json({ success: true, workspace: { _id: workspace._id, name: workspace.name, owner: workspace.owner, role: 'Owner', members: [] } });
  } catch (error) { return next(error); }
});

router.get('/', async (req, res, next) => {
  try {
    const workspaces = await Workspace.find({ $or: [{ owner: req.user._id }, { 'members.user': req.user._id }] })
      .select('name owner members createdAt updatedAt').sort({ updatedAt: -1 }).lean();
    return res.json({ success: true, workspaces: workspaces.map((workspace) => ({
      ...workspace, role: roleFor(workspace, req.user._id)
    })) });
  } catch (error) { return next(error); }
});

router.get('/:workspaceId/members', async (req, res, next) => {
  try {
    const workspace = await getWorkspace(req.params.workspaceId, req.user._id);
    if (!workspace) return res.status(404).json({ message: 'Workspace not found.' });
    await workspace.populate('owner', 'fullName email uniqueId');
    await workspace.populate('members.user', 'fullName email uniqueId');
    const members = [{ user: workspace.owner, role: 'Owner', joinedAt: workspace.createdAt }];
    for (const member of workspace.members) members.push({ user: member.user, role: member.role, joinedAt: member.joinedAt });
    return res.json({ success: true, members });
  } catch (error) { return next(error); }
});

router.post('/:workspaceId/invitations', async (req, res, next) => {
  try {
    const workspace = await getWorkspace(req.params.workspaceId, req.user._id);
    if (!workspace) return res.status(404).json({ message: 'Workspace not found.' });
    if (!hasPermission(workspace, req.user._id, 'manageMembers')) return res.status(403).json({ message: 'You cannot manage workspace members.' });
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = req.body?.role;
    if (!emailPattern.test(email) || email.length > 254 || !ROLES.includes(role)) {
      return res.status(400).json({ message: 'Provide a valid email and workspace role.' });
    }
    if (email === req.user.email) return res.status(400).json({ message: 'You are already the workspace owner or member.' });
    const target = await User.findOne({ email, isActive: true, isVerified: true }).select('_id email');
    if (!target) return res.status(404).json({ message: 'An active account with this email must exist before it can be invited.' });
    if (String(target._id) === String(workspace.owner) || workspace.members.some((entry) => String(entry.user) === String(target._id))) {
      return res.status(409).json({ message: 'This account is already a workspace member.' });
    }
    const actorRole = roleFor(workspace, req.user._id);
    if (!canAssignRole(actorRole, role)) return res.status(403).json({ message: 'Only the workspace owner can assign the Admin role.' });
    const now = new Date();
    workspace.invitations = workspace.invitations.filter((item) => item.expiresAt > now && item.email !== email);
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = tokenDigest(token);
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    workspace.invitations.push({ email, role, tokenHash, invitedBy: req.user._id, expiresAt });
    await workspace.save();
    try {
      await sendWorkspaceInvitation(email, workspace.name, workspace._id, token, role, expiresAt);
    } catch (deliveryError) {
      await Workspace.updateOne({ _id: workspace._id }, { $pull: { invitations: { tokenHash } } });
      throw deliveryError;
    }
    return res.status(202).json({ success: true, message: 'Invitation sent. The recipient must sign in with the invited email address to accept.' });
  } catch (error) { return next(error); }
});

router.post('/invitations/accept', async (req, res, next) => {
  try {
    const workspaceId = req.body?.workspaceId;
    const token = req.body?.invitationToken;
    if (!validId(workspaceId) || typeof token !== 'string' || token.length < 40 || token.length > 100) {
      return res.status(400).json({ message: 'A valid workspace and invitation token are required.' });
    }
    const tokenHash = tokenDigest(token);
    const workspace = await Workspace.findOne({
      _id: workspaceId,
      invitations: { $elemMatch: { email: req.user.email, tokenHash, expiresAt: { $gt: new Date() } } },
      'members.user': { $ne: req.user._id },
      owner: { $ne: req.user._id }
    });
    if (!workspace) return res.status(404).json({ message: 'Invitation not found, expired, or already used.' });
    const invitation = workspace.invitations.find((item) => item.email === req.user.email && item.tokenHash === tokenHash && item.expiresAt > new Date());
    if (!invitation) return res.status(404).json({ message: 'Invitation not found, expired, or already used.' });
    const updated = await Workspace.findOneAndUpdate({
      _id: workspace._id,
      invitations: { $elemMatch: { email: req.user.email, tokenHash, expiresAt: { $gt: new Date() } } },
      'members.user': { $ne: req.user._id },
      owner: { $ne: req.user._id }
    }, {
      $push: { members: { user: req.user._id, role: invitation.role, joinedAt: new Date() } },
      $pull: { invitations: { tokenHash } }
    }, { new: true });
    if (!updated) return res.status(409).json({ message: 'Invitation was already accepted or changed.' });
    return res.status(200).json({ success: true, message: 'You joined the workspace.', workspace: { _id: updated._id, name: updated.name, role: invitation.role } });
  } catch (error) { return next(error); }
});

router.patch('/:workspaceId/members/:userId', async (req, res, next) => {
  try {
    const workspace = await getWorkspace(req.params.workspaceId, req.user._id);
    if (!workspace) return res.status(404).json({ message: 'Workspace not found.' });
    if (!hasPermission(workspace, req.user._id, 'manageMembers')) return res.status(403).json({ message: 'You cannot manage workspace members.' });
    if (!validId(req.params.userId) || !ROLES.includes(req.body?.role)) return res.status(400).json({ message: 'A valid member and role are required.' });
    if (String(workspace.owner) === req.params.userId) return res.status(400).json({ message: 'The workspace owner role cannot be changed.' });
    const member = workspace.members.find((entry) => String(entry.user) === req.params.userId);
    if (!member) return res.status(404).json({ message: 'Workspace member not found.' });
    if (!canAssignRole(roleFor(workspace, req.user._id), req.body.role)) return res.status(403).json({ message: 'Only the workspace owner can assign the Admin role.' });
    member.role = req.body.role;
    await workspace.save();
    return res.json({ success: true, member: { user: member.user, role: member.role, joinedAt: member.joinedAt } });
  } catch (error) { return next(error); }
});

router.delete('/:workspaceId/members/:userId', async (req, res, next) => {
  try {
    const workspace = await getWorkspace(req.params.workspaceId, req.user._id);
    if (!workspace) return res.status(404).json({ message: 'Workspace not found.' });
    const isSelf = String(req.user._id) === req.params.userId;
    if (!isSelf && !hasPermission(workspace, req.user._id, 'manageMembers')) return res.status(403).json({ message: 'You cannot remove workspace members.' });
    if (!validId(req.params.userId) || String(workspace.owner) === req.params.userId) return res.status(400).json({ message: 'The workspace owner cannot be removed.' });
    const member = workspace.members.find((entry) => String(entry.user) === req.params.userId);
    if (!member) return res.status(404).json({ message: 'Workspace member not found.' });
    if (!isSelf && roleFor(workspace, req.user._id) !== 'Owner' && member.role === 'Admin') {
      return res.status(403).json({ message: 'Only the workspace owner can remove an Admin.' });
    }
    workspace.members = workspace.members.filter((entry) => String(entry.user) !== req.params.userId);
    await workspace.save();
    return res.json({ success: true, message: isSelf ? 'You left the workspace.' : 'Workspace member removed.' });
  } catch (error) { return next(error); }
});

router.delete('/:workspaceId/invitations/:invitationId', async (req, res, next) => {
  try {
    const workspace = await getWorkspace(req.params.workspaceId, req.user._id);
    if (!workspace) return res.status(404).json({ message: 'Workspace not found.' });
    if (!hasPermission(workspace, req.user._id, 'manageMembers')) return res.status(403).json({ message: 'You cannot manage workspace invitations.' });
    if (!validId(req.params.invitationId)) return res.status(404).json({ message: 'Invitation not found.' });
    const before = workspace.invitations.length;
    workspace.invitations = workspace.invitations.filter((item) => String(item._id) !== req.params.invitationId);
    if (workspace.invitations.length === before) return res.status(404).json({ message: 'Invitation not found.' });
    await workspace.save();
    return res.json({ success: true, message: 'Invitation revoked.' });
  } catch (error) { return next(error); }
});

module.exports = router;
