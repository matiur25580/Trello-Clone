const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const nodemailer = require('nodemailer');
const User = require('../models/User');
const Board = require('../models/Board');

process.env.JWT_SECRET = 'workspace-test-jwt-secret-at-least-32-characters';
process.env.OTP_SECRET = 'workspace-test-otp-secret-at-least-32-characters';
process.env.CORS_ORIGIN = 'http://localhost:5173';
process.env.COOKIE_SAME_SITE = 'lax';
process.env.COOKIE_SECURE = 'false';
process.env.TRUST_PROXY_HOPS = '0';
process.env.SMTP_HOST = 'localhost';
process.env.SMTP_USER = 'workspace-test';
process.env.SMTP_PASS = 'workspace-test';

let sentInvitationText = '';
const originalCreateTransport = nodemailer.createTransport;
nodemailer.createTransport = () => ({
  sendMail: async (message) => { sentInvitationText = message.text; return { messageId: 'workspace-test' }; }
});

const { app } = require('../server.cjs');
let replicaSet;
let server;
let baseUrl;

async function request(path, { method = 'GET', body, cookies = '', csrf = '' } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookies) headers.Cookie = cookies;
  if (csrf) headers['X-CSRF-Token'] = csrf;
  return fetch(baseUrl + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
}
function cookieHeader(response) {
  const values = typeof response.headers.getSetCookie === 'function'
    ? response.headers.getSetCookie() : [response.headers.get('set-cookie') || ''];
  return values.filter(Boolean).map((value) => value.split(';')[0]).join('; ');
}
async function createAccount(email, suffix) {
  const user = await User.create({
    fullName: suffix + ' Workspace Test', email,
    password: await bcrypt.hash('workspace-test-password-123', 10),
    role: 'Member', uniqueId: 'WS-' + crypto.randomBytes(8).toString('hex').toUpperCase(),
    isVerified: true, isActive: true
  });
  const login = await request('/api/auth/login', {
    method: 'POST', body: { emailOrId: email, password: 'workspace-test-password-123' }
  });
  assert.equal(login.status, 200);
  return { user, cookies: cookieHeader(login), csrf: (await login.json()).csrfToken };
}

test('workspace membership invitations and role hierarchy are enforced by the API', { timeout: 240000 }, async () => {
  replicaSet = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: { version: '7.0.14' } });
  await mongoose.connect(replicaSet.getUri(), { dbName: 'trello-workspace-tests' });
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  baseUrl = 'http://127.0.0.1:' + server.address().port;

  const owner = await createAccount('owner@workspace.test', 'Owner');
  const member = await createAccount('member@workspace.test', 'Member');
  const outsider = await createAccount('outsider@workspace.test', 'Outsider');

  const created = await request('/api/workspaces', {
    method: 'POST', cookies: owner.cookies, csrf: owner.csrf, body: { name: 'Product Delivery' }
  });
  assert.equal(created.status, 201);
  const workspace = (await created.json()).workspace;

  const outsiderList = await request('/api/workspaces', { cookies: outsider.cookies });
  assert.deepEqual((await outsiderList.json()).workspaces, []);

  const invite = await request('/api/workspaces/' + workspace._id + '/invitations', {
    method: 'POST', cookies: owner.cookies, csrf: owner.csrf,
    body: { email: member.user.email, role: 'Editor' }
  });
  assert.equal(invite.status, 202);
  const token = sentInvitationText.match(/invitationToken "([A-Za-z0-9_-]+)"/)?.[1];
  assert.match(token || '', /^[A-Za-z0-9_-]{40,}$/);

  const wrongAccount = await request('/api/workspaces/invitations/accept', {
    method: 'POST', cookies: outsider.cookies, csrf: outsider.csrf,
    body: { workspaceId: workspace._id, invitationToken: token }
  });
  assert.equal(wrongAccount.status, 404);

  const accepted = await request('/api/workspaces/invitations/accept', {
    method: 'POST', cookies: member.cookies, csrf: member.csrf,
    body: { workspaceId: workspace._id, invitationToken: token }
  });
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).workspace.role, 'Editor');

  const members = await request('/api/workspaces/' + workspace._id + '/members', { cookies: owner.cookies });
  assert.equal(members.status, 200);
  assert.equal((await members.json()).members.length, 2);

  const promoted = await request('/api/workspaces/' + workspace._id + '/members/' + member.user._id, {
    method: 'PATCH', cookies: owner.cookies, csrf: owner.csrf, body: { role: 'Admin' }
  });
  assert.equal(promoted.status, 200);
  assert.equal((await promoted.json()).member.role, 'Admin');

  const adminCannotGrantAdmin = await request('/api/workspaces/' + workspace._id + '/invitations', {
    method: 'POST', cookies: member.cookies, csrf: member.csrf,
    body: { email: outsider.user.email, role: 'Admin' }
  });
  assert.equal(adminCannotGrantAdmin.status, 403);

  const adminInvite = await request('/api/workspaces/' + workspace._id + '/invitations', {
    method: 'POST', cookies: member.cookies, csrf: member.csrf,
    body: { email: outsider.user.email, role: 'Viewer' }
  });
  assert.equal(adminInvite.status, 202);

  const left = await request('/api/workspaces/' + workspace._id + '/members/' + member.user._id, {
    method: 'DELETE', cookies: member.cookies, csrf: member.csrf
  });
  assert.equal(left.status, 200);
  const revokedAccess = await request('/api/workspaces/' + workspace._id + '/members', { cookies: member.cookies });
  assert.equal(revokedAccess.status, 404);

  const ownerCannotLeave = await request('/api/workspaces/' + workspace._id + '/members/' + owner.user._id, {
    method: 'DELETE', cookies: owner.cookies, csrf: owner.csrf
  });
  assert.equal(ownerCannotLeave.status, 400);
});

test('workspace board access follows live workspace roles across boards, lists and cards', { timeout: 240000 }, async () => {
  const owner = await createAccount('board-owner@workspace.test', 'Board Owner');
  const editor = await createAccount('board-editor@workspace.test', 'Board Editor');
  const commenter = await createAccount('board-commenter@workspace.test', 'Board Commenter');
  const viewer = await createAccount('board-viewer@workspace.test', 'Board Viewer');

  const created = await request('/api/workspaces', {
    method: 'POST', cookies: owner.cookies, csrf: owner.csrf, body: { name: 'Board Access Workspace' }
  });
  assert.equal(created.status, 201);
  const workspace = (await created.json()).workspace;

  async function inviteAndAccept(account, role) {
    const invitation = await request('/api/workspaces/' + workspace._id + '/invitations', {
      method: 'POST', cookies: owner.cookies, csrf: owner.csrf,
      body: { email: account.user.email, role }
    });
    assert.equal(invitation.status, 202);
    const token = sentInvitationText.match(/invitationToken "([A-Za-z0-9_-]+)"/)?.[1];
    assert.match(token || '', /^[A-Za-z0-9_-]{40,}$/);
    const accepted = await request('/api/workspaces/invitations/accept', {
      method: 'POST', cookies: account.cookies, csrf: account.csrf,
      body: { workspaceId: workspace._id, invitationToken: token }
    });
    assert.equal(accepted.status, 200);
  }
  await inviteAndAccept(editor, 'Editor');
  await inviteAndAccept(commenter, 'Commenter');
  await inviteAndAccept(viewer, 'Viewer');

  const boardResponse = await request('/api/kanban/boards', {
    method: 'POST', cookies: owner.cookies, csrf: owner.csrf,
    body: { title: 'Workspace roadmap', workspaceId: workspace._id }
  });
  assert.equal(boardResponse.status, 201);
  const board = (await boardResponse.json()).board;
  assert.equal(String(board.workspace), String(workspace._id));
  const forgedWorkspace = await request('/api/kanban/boards', {
    method: 'POST', cookies: viewer.cookies, csrf: viewer.csrf,
    body: { title: 'Unauthorized board', workspaceId: '000000000000000000000001' }
  });
  assert.equal(forgedWorkspace.status, 404);
  const viewerWorkspaceCreate = await request('/api/kanban/boards', {
    method: 'POST', cookies: viewer.cookies, csrf: viewer.csrf,
    body: { title: 'Viewer cannot create', workspaceId: workspace._id }
  });
  assert.equal(viewerWorkspaceCreate.status, 404);
  const editorWorkspaceCreate = await request('/api/kanban/boards', {
    method: 'POST', cookies: editor.cookies, csrf: editor.csrf,
    body: { title: 'Editor-created board', workspaceId: workspace._id }
  });
  assert.equal(editorWorkspaceCreate.status, 201);

  for (const account of [editor, commenter, viewer]) {
    const visible = await request('/api/kanban/boards', { cookies: account.cookies });
    assert.equal((await visible.json()).boards.some((item) => String(item._id) === String(board._id)), true);
  }

  const editorListResponse = await request('/api/kanban/lists', {
    method: 'POST', cookies: editor.cookies, csrf: editor.csrf,
    body: { boardId: board._id, title: 'In progress' }
  });
  assert.equal(editorListResponse.status, 201);
  const list = (await editorListResponse.json()).list;
  const editorCardResponse = await request('/api/kanban/cards', {
    method: 'POST', cookies: editor.cookies, csrf: editor.csrf,
    body: { listId: list._id, title: 'Implement workspace permissions' }
  });
  assert.equal(editorCardResponse.status, 201);
  const card = (await editorCardResponse.json()).card;

  const commenterBoardAccess = await request('/api/kanban/boards/' + board._id + '/lists', { cookies: commenter.cookies });
  assert.equal(commenterBoardAccess.status, 200);
  assert.deepEqual((await commenterBoardAccess.json()).permissions, { canEdit: false, canComment: true });
  const viewerBoardAccess = await request('/api/kanban/boards/' + board._id + '/lists', { cookies: viewer.cookies });
  assert.equal(viewerBoardAccess.status, 200);
  assert.deepEqual((await viewerBoardAccess.json()).permissions, { canEdit: false, canComment: false });

  const emptyComments = await request('/api/kanban/cards/' + card._id + '/comments', { cookies: commenter.cookies });
  assert.equal(emptyComments.status, 200);
  assert.deepEqual((await emptyComments.json()).comments, []);

  const emptyComment = await request('/api/kanban/cards/' + card._id + '/comments', {
    method: 'POST', cookies: commenter.cookies, csrf: commenter.csrf, body: { body: '   ' }
  });
  assert.equal(emptyComment.status, 400);
  const oversizedComment = await request('/api/kanban/cards/' + card._id + '/comments', {
    method: 'POST', cookies: commenter.cookies, csrf: commenter.csrf, body: { body: 'x'.repeat(5001) }
  });
  assert.equal(oversizedComment.status, 400);

  const postedComment = await request('/api/kanban/cards/' + card._id + '/comments', {
    method: 'POST', cookies: commenter.cookies, csrf: commenter.csrf,
    body: { body: 'This card needs an accessibility review.' }
  });
  assert.equal(postedComment.status, 201);
  const comment = (await postedComment.json()).comment;
  assert.equal(comment.body, 'This card needs an accessibility review.');
  assert.equal(String(comment.author._id), String(commenter.user._id));

  const viewerCommentDenied = await request('/api/kanban/cards/' + card._id + '/comments', {
    method: 'POST', cookies: viewer.cookies, csrf: viewer.csrf,
    body: { body: 'Viewer must not be able to comment.' }
  });
  assert.equal(viewerCommentDenied.status, 403);

  const outsiderCommentRead = await request('/api/kanban/cards/' + card._id + '/comments', { cookies: (await createAccount('comment-outsider@workspace.test', 'Comment Outsider')).cookies });
  assert.equal(outsiderCommentRead.status, 404);

  const commentHistory = await request('/api/kanban/cards/' + card._id + '/comments', { cookies: commenter.cookies });
  const commentHistoryData = await commentHistory.json();
  assert.equal(commentHistoryData.comments.length, 1);
  assert.equal(commentHistoryData.comments[0].body, 'This card needs an accessibility review.');

  for (const account of [commenter, viewer]) {
    const read = await request('/api/kanban/boards/' + board._id + '/lists', { cookies: account.cookies });
    assert.equal(read.status, 200);
    const denied = await request('/api/kanban/lists', {
      method: 'POST', cookies: account.cookies, csrf: account.csrf,
      body: { boardId: board._id, title: 'Should be denied' }
    });
    assert.equal(denied.status, 403);
    const deniedCardEdit = await request('/api/kanban/cards/' + card._id, {
      method: 'PUT', cookies: account.cookies, csrf: account.csrf,
      body: { title: 'Unauthorized change' }
    });
    assert.equal(deniedCardEdit.status, 403);
  }

  const editorCanEdit = await request('/api/kanban/cards/' + card._id, {
    method: 'PUT', cookies: editor.cookies, csrf: editor.csrf,
    body: { title: 'Editor can update' }
  });
  assert.equal(editorCanEdit.status, 200);

  const editorCannotArchiveBoard = await request('/api/kanban/boards/' + board._id, {
    method: 'DELETE', cookies: editor.cookies, csrf: editor.csrf
  });
  assert.equal(editorCannotArchiveBoard.status, 404);

  const removed = await request('/api/workspaces/' + workspace._id + '/members/' + editor.user._id, {
    method: 'DELETE', cookies: owner.cookies, csrf: owner.csrf
  });
  assert.equal(removed.status, 200);
  const revokedBoard = await request('/api/kanban/boards/' + board._id + '/lists', { cookies: editor.cookies });
  assert.equal(revokedBoard.status, 404);
  const editorBoardList = await request('/api/kanban/boards', { cookies: editor.cookies });
  assert.equal((await editorBoardList.json()).boards.some((item) => String(item._id) === String(board._id)), false);

  const ownerCanArchive = await request('/api/kanban/boards/' + board._id, {
    method: 'DELETE', cookies: owner.cookies, csrf: owner.csrf
  });
  assert.equal(ownerCanArchive.status, 200);
  const archive = await request('/api/kanban/archive', { cookies: owner.cookies });
  const archived = await archive.json();
  assert.equal(archived.boards.find((item) => String(item._id) === String(board._id)).canRestore, true);
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (replicaSet) await replicaSet.stop();
  nodemailer.createTransport = originalCreateTransport;
});
