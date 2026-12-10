# Workspace membership and RBAC API

This milestone adds backend workspace membership management. It is deliberately separate from legacy board-level sharing; it does not silently migrate existing boards or change their access rules.

## Workspace roles

| Role | Read workspace | Create/edit boards | Comment | Manage members |
| --- | --- | --- | --- | --- |
| Owner | Yes | Yes | Yes | Yes; sole authority to grant/remove Admin |
| Admin | Yes | Yes | Yes | Yes, except Admin-role assignment/removal |
| Editor | Yes | Yes | Yes | No |
| Commenter | Yes | No | Yes | No |
| Viewer | Yes | No | No | No |

Workspace membership roles are distinct from the legacy account-level `User.role`. The API derives the actor from the authenticated session; client-supplied user IDs never establish authority.

## Endpoints

All endpoints require an authenticated session and cookie-authenticated writes require the existing CSRF header.

- `POST /api/workspaces` — create a workspace; caller becomes immutable owner.
- `GET /api/workspaces` — list workspaces the caller owns or belongs to.
- `GET /api/workspaces/:workspaceId/members` — list owner and active members.
- `POST /api/workspaces/:workspaceId/invitations` — owner/admin invites an existing active, verified account by email and role. The invite token is emailed, stored only as SHA-256, and expires after seven days. Re-sending replaces an outstanding invitation for that address.
- `POST /api/workspaces/invitations/accept` — invited account accepts after signing in with the exact invited email; the token is single-use.
- `PATCH /api/workspaces/:workspaceId/members/:userId` — change a member role. Only owner can grant Admin.
- `DELETE /api/workspaces/:workspaceId/members/:userId` — owner/admin can remove members subject to role hierarchy; a member may leave; owner cannot be removed.
- `DELETE /api/workspaces/:workspaceId/invitations/:invitationId` — revoke a pending invitation.

## Workspace-scoped board authorization

- `POST /api/kanban/boards` accepts optional `workspaceId`; omitting it creates a legacy personal board.
- `GET /api/kanban/boards` includes personal boards and boards from workspaces the current user belongs to.
- Board, list and card read/write/restore/archive operations resolve the board and check its current workspace role on each request.
- Workspace board creation and content editing require `createAndEditBoards`; archiving/restoring a workspace board requires `manageWorkspace`.
- `GET /api/kanban/boards/:id/lists` returns the current caller's `canEdit` and `canComment` capabilities alongside board metadata.
- `GET /api/kanban/cards/:id/comments` returns the latest 100 comments for an accessible active card.
- `POST /api/kanban/cards/:id/comments` creates a comment for an accessible active card when the current workspace role grants `comment`; comment bodies are trimmed and limited to 5,000 characters.

## Security and rollout boundaries

- Invitation tokens use 256 bits of random entropy; only a SHA-256 digest is persisted.
- Acceptance checks authenticated email equality, expiry, membership duplication and consumes the invitation atomically in one workspace document update.
- Invitation delivery failure removes the newly-created invitation record.
- Workspace IDs are authorization-scoped on every read/write; unauthorized workspace access returns 404.
- Boards created with `POST /api/kanban/boards` may include `workspaceId`. The server verifies live membership and the `createAndEditBoards` permission; client-supplied ownership or member IDs are ignored.
- Workspace-scoped boards are visible only to current workspace members. Editor/Admin/Owner can create and edit boards, lists and cards. Owner/Admin/Editor/Commenter can post comments; Viewer can read but not post comments. Only Owner/Admin can archive or restore a workspace board.
- Workspace membership is checked on every board/list/card request, so role changes and removals take effect immediately. Workspace-scoped boards do not fall back to legacy `Board.members` sharing.
- Existing boards without a workspace retain their legacy owner/member authorization and are not migrated automatically.
- The dashboard board-creation form lists only workspaces where the current user has Owner, Admin or Editor access. Selecting one sends its `workspaceId`; leaving the selector on Personal board preserves legacy behavior. The backend remains authoritative and rechecks permission.
- The board directory filter lists every workspace the signed-in user belongs to, including Commenter and Viewer workspaces, and can filter all boards, personal boards or one workspace. Search matches board title, description and workspace name. These are presentation filters only; the API still derives board visibility from authenticated membership.
- Card comments are append-only in this milestone: the API records the authenticated author and timestamps, limits comment retrieval to the latest 100 per card, and does not expose edit/delete operations.
- SMTP delivery must be configured and verified in the target environment. Do not treat mocked email tests as proof of live delivery.
