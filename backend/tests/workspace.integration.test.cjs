const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const { MongoMemoryReplSet } = require('mongodb-memory-server');
const nodemailer = require('nodemailer');
const User = require('../models/User');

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

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (mongoose.connection.readyState) await mongoose.disconnect();
  if (replicaSet) await replicaSet.stop();
  nodemailer.createTransport = originalCreateTransport;
});
