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

## Security and rollout boundaries

- Invitation tokens use 256 bits of random entropy; only a SHA-256 digest is persisted.
- Acceptance checks authenticated email equality, expiry, membership duplication and consumes the invitation atomically in one workspace document update.
- Invitation delivery failure removes the newly-created invitation record.
- Workspace IDs are authorization-scoped on every read/write; unauthorized workspace access returns 404.
- No existing board is automatically attached to a workspace in this milestone. Board-level RBAC integration and frontend member-management UI are follow-up work.
- SMTP delivery must be configured and verified in the target environment. Do not treat mocked email tests as proof of live delivery.
