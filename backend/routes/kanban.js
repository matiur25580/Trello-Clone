const express = require('express');
const mongoose = require('mongoose');
const auth = require('../middleware/auth');
const Board = require('../models/Board');
const List = require('../models/List');
const Card = require('../models/Card');
const CardComment = require('../models/CardComment');
const Workspace = require('../models/Workspace');
const { hasPermission } = require('../utils/workspacePermissions');
const { canMutateBoards } = require('../utils/boardPermissions');

// All Kanban endpoints require authentication; write requests are also checked against the user's role.
const router = express.Router();
router.use(auth());
router.use((req, res, next) => {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !canMutateBoards(req.user)) {
    return res.status(403).json({ success: false, message: 'Viewer accounts have read-only board access.' });
  }
  return next();
});

const isId = (value) => mongoose.isValidObjectId(value);
const cleanText = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

// Workspace-scoped boards use live workspace membership on every request. Legacy boards
// (without workspace) retain their original owner/member access semantics.
async function accessibleBoard(boardId, userId) {
  if (!isId(boardId)) return null;
  const board = await Board.findOne({ _id: boardId, isArchived: false });
  if (!board) return null;
  if (board.workspace) {
    const workspace = await Workspace.findById(board.workspace).select('owner members');
    return hasPermission(workspace, userId, 'read') ? board : null;
  }
  return String(board.owner) === String(userId) ||
    board.members.some((member) => String(member) === String(userId)) ? board : null;
}

async function canEditContent(board, userId) {
  if (board.workspace) {
    const workspace = await Workspace.findById(board.workspace).select('owner members');
    return hasPermission(workspace, userId, 'createAndEditBoards');
  }
  return String(board.owner) === String(userId) ||
    board.members.some((member) => String(member) === String(userId));
}

async function canCommentContent(board, userId) {
  if (board.workspace) {
    const workspace = await Workspace.findById(board.workspace).select('owner members');
    return hasPermission(workspace, userId, 'comment');
  }
  return String(board.owner) === String(userId) ||
    board.members.some((member) => String(member) === String(userId));
}

async function canManageBoard(board, userId) {
  if (board.workspace) {
    const workspace = await Workspace.findById(board.workspace).select('owner members');
    return hasPermission(workspace, userId, 'manageWorkspace');
  }
  return String(board.owner) === String(userId);
}

async function ownedBoard(boardId, userId, archived = false) {
  if (!isId(boardId)) return null;
  const board = await Board.findOne({ _id: boardId, isArchived: archived });
  return board && await canManageBoard(board, userId) ? board : null;
}

async function visibleBoards(userId, includeArchived = false) {
  const archiveFilter = includeArchived ? {} : { isArchived: false };
  const personal = await Board.find({
    ...archiveFilter, workspace: null,
    $or: [{ owner: userId }, { members: userId }]
  }).lean();
  const workspaces = await Workspace.find({
    $or: [{ owner: userId }, { 'members.user': userId }]
  }).select('_id').lean();
  const workspaceIds = workspaces.map((workspace) => workspace._id);
  const shared = workspaceIds.length
    ? await Board.find({ ...archiveFilter, workspace: { $in: workspaceIds } }).lean()
    : [];
  return [...personal, ...shared].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

router.delete('/boards/:id', async (req, res, next) => {
  try {
    const board = await ownedBoard(req.params.id, req.user._id);
    if (!board) return res.status(404).json({ success: false, message: 'Board not found.' });
    board.isArchived = true;
    await board.save();
    return res.json({ success: true, message: 'Board archived. Its lists and cards are retained but no longer accessible.' });
  } catch (error) { return next(error); }
});

router.get('/boards', async (req, res, next) => {
  try {
    const boards = await visibleBoards(req.user._id);
    return res.json({ success: true, boards });
  } catch (error) { return next(error); }
});

router.post('/boards', async (req, res, next) => {
  try {
    const title = cleanText(req.body?.title, 100);
    const description = cleanText(req.body?.description, 500);
    if (!title) return res.status(400).json({ success: false, message: 'Board title is required (max 100 characters).' });
    const workspaceId = req.body?.workspaceId;
    let workspace = null;
    if (workspaceId !== undefined && workspaceId !== null && workspaceId !== '') {
      if (!isId(workspaceId)) return res.status(400).json({ success: false, message: 'Invalid workspace.' });
      workspace = await Workspace.findById(workspaceId);
      if (!workspace || !hasPermission(workspace, req.user._id, 'createAndEditBoards')) {
        return res.status(404).json({ success: false, message: 'Workspace not found.' });
      }
    }
    const board = await Board.create({
      title, description, owner: req.user._id,
      ...(workspace ? { workspace: workspace._id } : {})
    });
    return res.status(201).json({ success: true, message: 'Board created successfully.', board });
  } catch (error) { return next(error); }
});

router.put('/boards/:id', async (req, res, next) => {
  try {
    const board = await accessibleBoard(req.params.id, req.user._id);
    if (!board) return res.status(404).json({ success: false, message: 'Board not found.' });
    if (!(await canEditContent(board, req.user._id))) {
      return res.status(403).json({ success: false, message: 'Your workspace role cannot edit boards.' });
    }
    const body = req.body || {};
    if (!Object.hasOwn(body, 'title') && !Object.hasOwn(body, 'description')) {
      return res.status(400).json({ success: false, message: 'At least one board field is required.' });
    }
    if (Object.hasOwn(body, 'title')) {
      const title = cleanText(body.title, 100);
      if (!title) return res.status(400).json({ success: false, message: 'Board title cannot be empty.' });
      board.title = title;
    }
    if (Object.hasOwn(body, 'description')) board.description = cleanText(body.description, 500);
    await board.save();
    return res.json({ success: true, message: 'Board updated.', board });
  } catch (error) { return next(error); }
});

router.get('/boards/:id/lists', async (req, res, next) => {
  try {
    const board = await accessibleBoard(req.params.id, req.user._id);
    if (!board) return res.status(404).json({ success: false, message: 'Board not found.' });
    const lists = await List.find({ board: board._id, isArchived: false }).sort({ position: 1 }).lean();
    return res.json({
      success: true,
      board: { _id: board._id, title: board.title, description: board.description, color: board.color },
      permissions: {
        canEdit: await canEditContent(board, req.user._id),
        canComment: await canCommentContent(board, req.user._id)
      },
      lists
    });
  } catch (error) { return next(error); }
});

router.post('/lists', async (req, res, next) => {
  try {
    const boardId = req.body?.boardId || req.body?.board;
    const title = cleanText(req.body?.title, 100);
    if (!title || !isId(boardId)) return res.status(400).json({ success: false, message: 'A valid board and list title are required.' });
    const board = await accessibleBoard(boardId, req.user._id);
    if (!board) return res.status(404).json({ success: false, message: 'Board not found.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot create lists.' });
    const position = await List.countDocuments({ board: board._id, isArchived: false });
    const list = await List.create({ title, board: board._id, position });
    return res.status(201).json({ success: true, message: 'List created.', list });
  } catch (error) { return next(error); }
});

router.put('/lists/:id', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'List not found.' });
    const list = await List.findOne({ _id: req.params.id, isArchived: false });
    const board = list && await accessibleBoard(list.board, req.user._id);
    if (!list || !board) return res.status(404).json({ success: false, message: 'List not found.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot edit lists.' });
    const title = cleanText(req.body?.title, 100);
    if (!title) return res.status(400).json({ success: false, message: 'List title cannot be empty.' });
    list.title = title;
    await list.save();
    return res.json({ success: true, message: 'List updated.', list });
  } catch (error) { return next(error); }
});

router.delete('/lists/:id', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'List not found.' });
    const list = await List.findOne({ _id: req.params.id, isArchived: false });
    const board = list && await accessibleBoard(list.board, req.user._id);
    if (!list || !board) return res.status(404).json({ success: false, message: 'List not found.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot archive lists.' });
    list.isArchived = true;
    await list.save();
    return res.json({ success: true, message: 'List archived. Its cards are retained and hidden with the list.' });
  } catch (error) { return next(error); }
});

router.get('/lists/:id/cards', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'List not found.' });
    const list = await List.findOne({ _id: req.params.id, isArchived: false }).lean();
    if (!list || !(await accessibleBoard(list.board, req.user._id))) return res.status(404).json({ success: false, message: 'List not found.' });
    const cards = await Card.find({ list: list._id, isArchived: false }).sort({ position: 1 }).lean();
    return res.json({ success: true, cards });
  } catch (error) { return next(error); }
});

router.get('/cards/:id/comments', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Card not found.' });
    const card = await Card.findOne({ _id: req.params.id, isArchived: false });
    const list = card && await List.findOne({ _id: card.list, board: card.board, isArchived: false });
    const board = card && list && await accessibleBoard(card.board, req.user._id);
    if (!card || !list || !board) return res.status(404).json({ success: false, message: 'Card not found.' });
    const comments = await CardComment.find({ card: card._id })
      .sort({ createdAt: -1, _id: -1 }).limit(100)
      .populate('author', 'fullName email').lean();
    return res.json({ success: true, comments });
  } catch (error) { return next(error); }
});

router.post('/cards/:id/comments', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Card not found.' });
    const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
    if (!body || body.length > 5000) {
      return res.status(400).json({ success: false, message: 'Comment must contain 1–5000 characters.' });
    }
    const card = await Card.findOne({ _id: req.params.id, isArchived: false });
    const list = card && await List.findOne({ _id: card.list, board: card.board, isArchived: false });
    const board = card && list && await accessibleBoard(card.board, req.user._id);
    if (!card || !list || !board) return res.status(404).json({ success: false, message: 'Card not found.' });
    if (!(await canCommentContent(board, req.user._id))) {
      return res.status(403).json({ success: false, message: 'Your workspace role cannot comment on this board.' });
    }
    const comment = await CardComment.create({
      board: board._id, card: card._id, author: req.user._id, body
    });
    await comment.populate('author', 'fullName email');
    return res.status(201).json({ success: true, comment });
  } catch (error) { return next(error); }
});

router.post('/cards', async (req, res, next) => {
  try {
    const listId = req.body?.listId || req.body?.list;
    const title = cleanText(req.body?.title, 200);
    if (!title || !isId(listId)) return res.status(400).json({ success: false, message: 'A valid list and card title are required.' });
    const list = await List.findOne({ _id: listId, isArchived: false });
    const board = list && await accessibleBoard(list.board, req.user._id);
    if (!list || !board) return res.status(404).json({ success: false, message: 'List not found.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot create cards.' });
    const position = await Card.countDocuments({ list: list._id, isArchived: false });
    const card = await Card.create({
      title, list: list._id, board: list.board,
      description: cleanText(req.body?.description, 10000),
      priority: ['Low', 'Medium', 'High', 'Urgent'].includes(req.body?.priority) ? req.body.priority : 'Medium',
      position
    });
    return res.status(201).json({ success: true, message: 'Card created.', card });
  } catch (error) { return next(error); }
});

router.put('/cards/:id', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Card not found.' });
    const card = await Card.findOne({ _id: req.params.id, isArchived: false });
    const board = card && await accessibleBoard(card.board, req.user._id);
    if (!card || !board) return res.status(404).json({ success: false, message: 'Card not found.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot edit cards.' });
    const body = req.body || {};
    if (Object.hasOwn(body, 'title')) {
      const title = cleanText(body.title, 200);
      if (!title) return res.status(400).json({ success: false, message: 'Card title cannot be empty.' });
      card.title = title;
    }
    if (Object.hasOwn(body, 'description')) card.description = cleanText(body.description, 10000);
    if (Object.hasOwn(body, 'priority')) {
      if (!['Low', 'Medium', 'High', 'Urgent'].includes(body.priority)) return res.status(400).json({ success: false, message: 'Invalid priority.' });
      card.priority = body.priority;
    }
    if (Object.hasOwn(body, 'dueDate')) {
      const date = body.dueDate === null || body.dueDate === '' ? null : new Date(body.dueDate);
      if (date && Number.isNaN(date.getTime())) return res.status(400).json({ success: false, message: 'Invalid due date.' });
      card.dueDate = date;
    }
    if (Object.hasOwn(body, 'checklist')) {
      if (!Array.isArray(body.checklist) || body.checklist.length > 50) {
        return res.status(400).json({ success: false, message: 'Checklist must contain at most 50 items.' });
      }
      const checklist = [];
      for (const item of body.checklist) {
        if (!item || typeof item !== 'object' || Array.isArray(item) ||
            typeof item.text !== 'string' || !item.text.trim() || item.text.trim().length > 300 ||
            (Object.hasOwn(item, 'done') && typeof item.done !== 'boolean')) {
          return res.status(400).json({ success: false, message: 'Each checklist item needs text (1–300 characters) and an optional boolean done value.' });
        }
        checklist.push({ text: item.text.trim(), done: item.done === true });
      }
      card.checklist = checklist;
    }
    if (Object.hasOwn(body, 'listId')) {
      if (!isId(body.listId)) return res.status(400).json({ success: false, message: 'Invalid destination list.' });
      const destination = await List.findOne({ _id: body.listId, board: card.board, isArchived: false });
      if (!destination) return res.status(400).json({ success: false, message: 'Destination list must belong to the same board.' });
      if (!card.list.equals(destination._id)) {
        card.position = await Card.countDocuments({ list: destination._id, isArchived: false });
        card.list = destination._id;
      }
    }
    await card.save();
    return res.json({ success: true, message: 'Card updated.', card });
  } catch (error) { return next(error); }
});

router.delete('/cards/:id', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Card not found.' });
    const card = await Card.findOne({ _id: req.params.id, isArchived: false });
    const board = card && await accessibleBoard(card.board, req.user._id);
    if (!card || !board) return res.status(404).json({ success: false, message: 'Card not found.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot archive cards.' });
    card.isArchived = true;
    await card.save();
    return res.json({ success: true, message: 'Card archived.' });
  } catch (error) { return next(error); }
});

router.get('/archive', async (req, res, next) => {
  try {
    const boards = (await visibleBoards(req.user._id, true))
      .map(({ _id, title, isArchived, owner, workspace }) => ({ _id, title, isArchived, owner, workspace }));
    const boardIds = boards.map((board) => board._id);
    const [archivedLists, archivedCards] = await Promise.all([
      List.find({ board: { $in: boardIds }, isArchived: true }).select('_id title board').lean(),
      Card.find({ board: { $in: boardIds }, isArchived: true }).select('_id title board list priority dueDate').lean()
    ]);
    return res.json({
      success: true,
      boards: await Promise.all(boards.filter((board) => board.isArchived).map(async (board) => ({
        _id: board._id, title: board.title, isArchived: true,
        canRestore: await canManageBoard(board, req.user._id)
      }))),
      lists: archivedLists,
      cards: archivedCards
    });
  } catch (error) { return next(error); }
});

router.post('/boards/:id/restore', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Board not found.' });
    const board = await ownedBoard(req.params.id, req.user._id, true);
    if (!board) return res.status(404).json({ success: false, message: 'Archived board not found.' });
    board.isArchived = false;
    await board.save();
    return res.json({ success: true, message: 'Board restored.', board });
  } catch (error) { return next(error); }
});

router.post('/lists/:id/restore', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'List not found.' });
    const list = await List.findOne({ _id: req.params.id, isArchived: true });
    const board = list && await accessibleBoard(list.board, req.user._id);
    if (!list || !board) return res.status(404).json({ success: false, message: 'Archived list not found or its board is still archived.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot restore lists.' });
    list.isArchived = false;
    list.position = await List.countDocuments({ board: list.board, isArchived: false });
    await list.save();
    return res.json({ success: true, message: 'List restored.', list });
  } catch (error) { return next(error); }
});

router.post('/cards/:id/restore', async (req, res, next) => {
  try {
    if (!isId(req.params.id)) return res.status(404).json({ success: false, message: 'Card not found.' });
    const card = await Card.findOne({ _id: req.params.id, isArchived: true });
    const board = card && await accessibleBoard(card.board, req.user._id);
    if (!card || !board) return res.status(404).json({ success: false, message: 'Archived card not found or its board is still archived.' });
    if (!(await canEditContent(board, req.user._id))) return res.status(403).json({ success: false, message: 'Your workspace role cannot restore cards.' });
    const list = await List.findOne({ _id: card.list, board: card.board, isArchived: false });
    if (!list) return res.status(409).json({ success: false, message: 'Restore the card’s list before restoring this card.' });
    card.isArchived = false;
    card.position = await Card.countDocuments({ list: list._id, isArchived: false });
    await card.save();
    return res.json({ success: true, message: 'Card restored.', card });
  } catch (error) { return next(error); }
});

module.exports = router;
