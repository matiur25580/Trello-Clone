import { test, expect } from '@playwright/test';

const user = {
  id: 'user-1',
  fullName: 'Browser Test User',
  email: 'browser@example.test',
  role: 'Member',
  uniqueId: 'TM-BROWSER01',
};
const boardId = '64b000000000000000000001';
const listId = '64b000000000000000000002';
const cardId = '64b000000000000000000003';

async function installApiMocks(page, { authenticated = true, role = 'Member', workspacePermissions = null } = {}) {
  const state = {
    authenticated,
    boards: [],
    workspaces: [],
    lists: [],
    cards: [],
    comments: [],
    otpRequested: false,
    registrationPayload: null,
  };

  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;
    const json = body => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(body),
    });

    if (path === '/api/auth/send-otp' && method === 'POST') {
      state.otpRequested = true;
      return route.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ success: true, message: 'If the address is eligible, a verification code will be sent.' }) });
    }
    if (path === '/api/auth/register' && method === 'POST') {
      state.registrationPayload = request.postDataJSON();
      if (!state.otpRequested || state.registrationPayload.otp !== '123456') {
        return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'Invalid or expired verification code.' }) });
      }
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, message: 'Registration successful.', fullName: state.registrationPayload.fullName, role: 'Member', uniqueId: 'TM-NEWUSER01' }),
      });
    }
    if (path === '/api/auth/login' && method === 'POST') {
      state.authenticated = true;
      return json({ success: true, csrfToken: 'test-csrf-token', user: { ...user, role } });
    }
    if (path === '/api/auth/me' && method === 'GET') {
      return state.authenticated
        ? json({ success: true, csrfToken: 'test-csrf-token', user: { ...user, role } })
        : route.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Authentication required."}' });
    }
    if (path === '/api/auth/logout' && method === 'POST') {
      state.authenticated = false;
      return json({ success: true });
    }
    if (!state.authenticated) {
      return route.fulfill({ status: 401, contentType: 'application/json', body: '{"message":"Authentication required."}' });
    }
    if (path === '/api/workspaces' && method === 'GET') {
      return json({ success: true, workspaces: state.workspaces });
    }
    if (path === '/api/kanban/boards' && method === 'GET') {
      return json({ success: true, boards: state.boards });
    }
    if (path === '/api/kanban/boards' && method === 'POST') {
      const body = request.postDataJSON();
      const board = { _id: boardId, title: body.title, description: '', color: '#2563eb', ...(body.workspaceId ? { workspace: body.workspaceId } : {}) };
      state.boards = [board];
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ success: true, board }) });
    }
    if (path.endsWith(`/api/kanban/boards/${boardId}/lists`) && method === 'GET') {
      const board = state.boards.find(item => item._id === boardId);
      return json({ success: true, board: { _id: boardId, title: board?.title || 'Project Alpha', description: board?.description || '', color: board?.color || '#2563eb' }, permissions: workspacePermissions || { canEdit: role !== 'Viewer', canComment: role !== 'Viewer' }, lists: state.lists });
    }
    if (path === `/api/kanban/boards/${boardId}` && method === 'PUT') {
      const body = request.postDataJSON();
      state.boards[0] = { ...state.boards[0], ...body };
      return json({ success: true, board: state.boards[0] });
    }
    if (path === '/api/kanban/lists' && method === 'POST') {
      const body = request.postDataJSON();
      const list = { _id: listId, title: body.title, board: boardId };
      state.lists.push(list);
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ success: true, list }) });
    }
    if (path === `/api/kanban/lists/${listId}/cards` && method === 'GET') {
      return json({ success: true, cards: state.cards });
    }
    if (path === `/api/kanban/cards/${cardId}/comments` && method === 'GET') {
      return json({ success: true, comments: state.comments });
    }
    if (path === `/api/kanban/cards/${cardId}/comments` && method === 'POST') {
      const body = request.postDataJSON();
      if (!workspacePermissions?.canComment && role === 'Viewer') {
        return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Your workspace role cannot comment on this board.' }) });
      }
      const comment = { _id: '64b000000000000000000040', body: body.body, author: { fullName: user.fullName }, createdAt: '2026-12-10T12:00:00.000Z' };
      state.comments = [comment, ...state.comments];
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ success: true, comment }) });
    }
    if (path === '/api/kanban/cards' && method === 'POST') {
      const body = request.postDataJSON();
      const card = { _id: cardId, list: listId, title: body.title, priority: 'Medium', checklist: [] };
      state.cards = [card];
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ success: true, card }) });
    }
    if (path === `/api/kanban/cards/${cardId}` && method === 'PUT') {
      const body = request.postDataJSON();
      state.cards = [{ ...state.cards[0], ...body }];
      return json({ success: true, card: state.cards[0] });
    }
    return route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ message: `Unmocked API route: ${method} ${path}` }),
    });
  });

  return state;
}

test('registration completes the email OTP flow and creates a Member account', async ({ page }) => {
  const state = await installApiMocks(page, { authenticated: false });
  await page.goto('/register');

  await page.getByLabel('Full name').fill('New Browser Member');
  await page.getByLabel('Email').fill('new.member@example.test');
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('correct-horse-battery-2026');
  await page.getByLabel('Confirm password').fill('correct-horse-battery-2026');
  await page.getByRole('button', { name: 'Send verification code' }).click();

  await expect(page.getByText('Enter the six-digit code sent to new.member@example.test')).toBeVisible();
  const acceptedOtp = '123456';
  for (let digit = 1; digit <= 6; digit += 1) {
    await page.getByLabel('Verification digit ' + digit).fill(acceptedOtp[digit - 1]);
  }
  await page.getByRole('button', { name: 'Verify & Register' }).click();

  await expect(page).toHaveURL(/\/success$/);
  await expect(page.getByRole('heading', { name: 'Welcome, New Browser Member (Member)!' })).toBeVisible();
  await expect(page.getByText('TM-NEWUSER01')).toBeVisible();
  expect(state.registrationPayload).toMatchObject({
    fullName: 'New Browser Member',
    email: 'new.member@example.test',
    otp: '123456',
  });
  expect(state.registrationPayload).not.toHaveProperty('role');
});

test('successful sign-in loads the authenticated board dashboard', async ({ page }) => {
  await installApiMocks(page);
  await page.goto('/login');
  await page.getByLabel('Email or unique ID').fill(user.email);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Login' }).click();

  await expect(page.getByText('Member Dashboard | Browser Test User')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'My Boards' })).toBeVisible();
  await expect(page.getByText('No boards yet. Create your first board above.')).toBeVisible();
});

test('board creation can target an authorized workspace', async ({ page }) => {
  const state = await installApiMocks(page);
  state.workspaces = [
    { _id: '64b000000000000000000010', name: 'Product Team', role: 'Editor' },
    { _id: '64b000000000000000000011', name: 'Read-only Team', role: 'Viewer' },
  ];
  await page.goto('/login');
  await page.getByLabel('Email or unique ID').fill(user.email);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Login' }).click();

  await expect(page.getByLabel('Board workspace')).toBeVisible();
  await expect(page.getByLabel('Board workspace').locator('option')).toHaveCount(2);
  await page.getByLabel('New board title').fill('Workspace Roadmap');
  await page.getByLabel('Board workspace').selectOption('64b000000000000000000010');
  await page.getByRole('button', { name: '+ Create Board' }).click();

  await expect(page.getByRole('button', { name: /Workspace Roadmap/ })).toBeVisible();
  expect(state.boards[0]).toMatchObject({
    title: 'Workspace Roadmap',
    workspace: '64b000000000000000000010',
  });
});

test('board directory filters by personal/workspace scope and searches board metadata', async ({ page }) => {
  const state = await installApiMocks(page);
  const productWorkspaceId = '64b000000000000000000020';
  const readOnlyWorkspaceId = '64b000000000000000000021';
  state.workspaces = [
    { _id: productWorkspaceId, name: 'Product Team', role: 'Editor' },
    { _id: readOnlyWorkspaceId, name: 'Research Group', role: 'Viewer' },
  ];
  state.boards = [
    { _id: '64b000000000000000000030', title: 'Personal Roadmap', description: 'My private tasks', color: '#2563eb' },
    { _id: '64b000000000000000000031', title: 'Workspace Roadmap', description: 'Quarterly delivery', workspace: productWorkspaceId, color: '#2563eb' },
    { _id: '64b000000000000000000032', title: 'Research Backlog', description: 'Discovery work', workspace: readOnlyWorkspaceId, color: '#2563eb' },
  ];
  await page.goto('/login');
  await page.getByLabel('Email or unique ID').fill(user.email);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Login' }).click();

  await expect(page.getByRole('status').filter({ hasText: '3 of 3 boards' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Personal Roadmap/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Workspace Roadmap/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Research Backlog/ })).toContainText('Workspace: Research Group');

  await page.getByLabel('Filter boards by workspace').selectOption(productWorkspaceId);
  await expect(page.getByRole('button', { name: /Workspace Roadmap/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Personal Roadmap/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Research Backlog/ })).toHaveCount(0);

  await page.getByLabel('Filter boards by workspace').selectOption('personal');
  await expect(page.getByRole('button', { name: /Personal Roadmap/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Workspace Roadmap/ })).toHaveCount(0);

  await page.getByLabel('Filter boards by workspace').selectOption('all');
  await page.getByLabel('Search boards').fill('research');
  await expect(page.getByRole('button', { name: /Research Backlog/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Personal Roadmap/ })).toHaveCount(0);
  await page.getByLabel('Search boards').fill('no matching board');
  await expect(page.getByText('No boards match these filters.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page.getByRole('button', { name: /Personal Roadmap/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Research Backlog/ })).toBeVisible();
});

test('unauthenticated dashboard access redirects to login', async ({ page }) => {
  await installApiMocks(page, { authenticated: false });
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible();
});

test('Viewer accounts see board content without mutation controls', async ({ page }) => {
  const state = await installApiMocks(page, { role: 'Viewer' });
  state.boards = [{ _id: boardId, title: 'Read-only board', description: 'View only', color: '#2563eb' }];
  await page.goto('/dashboard');
  await expect(page.getByText('Viewer access is read-only. You can browse boards but cannot create or change them.')).toBeVisible();
  await expect(page.getByLabel('New board title')).toHaveCount(0);
  await page.getByRole('button', { name: /Read-only board/ }).click();
  await expect(page.getByText('Viewer access is read-only. You can view this board, lists and cards.')).toBeVisible();
  await expect(page.getByLabel('New list title')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Archive board' })).toHaveCount(0);
  await expect(page.getByText('Archive list')).toHaveCount(0);
});

test('workspace Commenter can post comments but cannot edit board content', async ({ page }) => {
  const state = await installApiMocks(page, { workspacePermissions: { canEdit: false, canComment: true } });
  state.boards = [{ _id: boardId, title: 'Comment-enabled board', description: '', color: '#2563eb', workspace: '64b000000000000000000010' }];
  state.lists = [{ _id: listId, title: 'Review', board: boardId }];
  state.cards = [{ _id: cardId, list: listId, board: boardId, title: 'Review release notes', description: '', priority: 'Medium', checklist: [] }];

  await page.goto('/login');
  await page.getByLabel('Email or unique ID').fill(user.email);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Login' }).click();
  await page.getByRole('button', { name: /Comment-enabled board/ }).click();

  await expect(page.getByText('Review release notes', { exact: true })).toBeVisible();
  await expect(page.getByLabel('New list title')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0);
  await expect(page.getByLabel('Comment on Review release notes')).toBeVisible();
  await page.getByLabel('Comment on Review release notes').fill('Please confirm the final copy.');
  await page.getByRole('button', { name: 'Post comment' }).click();
  await expect(page.getByText('Please confirm the final copy.')).toBeVisible();
  expect(state.comments).toHaveLength(1);
});

test('workspace Viewer can read comments but cannot post them', async ({ page }) => {
  const state = await installApiMocks(page, { workspacePermissions: { canEdit: false, canComment: false } });
  state.boards = [{ _id: boardId, title: 'Viewer board', description: '', color: '#2563eb', workspace: '64b000000000000000000010' }];
  state.lists = [{ _id: listId, title: 'Backlog', board: boardId }];
  state.cards = [{ _id: cardId, list: listId, board: boardId, title: 'Read documentation', priority: 'Low', checklist: [] }];
  state.comments = [{ _id: '64b000000000000000000041', body: 'Existing discussion.', author: { fullName: 'Workspace Editor' }, createdAt: '2026-12-10T12:00:00.000Z' }];

  await page.goto('/login');
  await page.getByLabel('Email or unique ID').fill(user.email);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Login' }).click();
  await page.getByRole('button', { name: /Viewer board/ }).click();

  await expect(page.getByText('Existing discussion.')).toBeVisible();
  await expect(page.getByLabel('Comment on Read documentation')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Post comment' })).toHaveCount(0);
});

test('board, list, card and checklist workflows work in the browser', async ({ page }) => {
  await installApiMocks(page);
  await page.goto('/login');
  await page.getByLabel('Email or unique ID').fill(user.email);
  await page.getByRole('textbox', { name: 'Password' }).fill('correct-horse-battery');
  await page.getByRole('button', { name: 'Login' }).click();

  await expect(page.getByRole('heading', { name: 'My Boards' })).toBeVisible();
  await page.getByLabel('New board title').fill('Project Alpha');
  await page.getByRole('button', { name: '+ Create Board' }).click();
  await page.getByRole('button', { name: /Project Alpha/ }).click();

  await expect(page.getByRole('textbox', { name: 'Board title' })).toHaveValue('Project Alpha');
  await page.getByLabel('New list title').fill('To do');
  await page.getByRole('button', { name: '+ Add list' }).click();
  await expect(page.getByLabel('List title To do')).toBeVisible();

  await page.getByLabel('New card in To do').fill('Ship browser tests');
  await page.getByRole('button', { name: '+', exact: true }).click();
  await page.getByText('Ship browser tests', { exact: true }).waitFor();

  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel('Title', { exact: true }).fill('Ship reliable browser tests');
  await page.getByRole('button', { name: '+ Checklist item' }).click();
  await page.getByLabel('Checklist item 1').fill('Verify CI workflow');
  await page.getByRole('button', { name: 'Save card' }).click();

  await expect(page.getByText('Ship reliable browser tests', { exact: true })).toBeVisible();
  await expect(page.getByText('0/1 checklist items complete')).toBeVisible();
});
