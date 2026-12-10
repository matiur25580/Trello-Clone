const ROLES = Object.freeze(['Admin', 'Editor', 'Commenter', 'Viewer']);
const PERMISSIONS = Object.freeze({
  manageMembers: new Set(['Admin']),
  manageWorkspace: new Set(['Admin']),
  createAndEditBoards: new Set(['Admin', 'Editor']),
  comment: new Set(['Admin', 'Editor', 'Commenter']),
  read: new Set(['Admin', 'Editor', 'Commenter', 'Viewer'])
});

function roleFor(workspace, userId) {
  if (!workspace || !userId) return null;
  if (String(workspace.owner) === String(userId)) return 'Owner';
  const member = workspace.members.find((entry) => String(entry.user) === String(userId));
  return member?.role || null;
}
function hasPermission(workspace, userId, permission) {
  const role = roleFor(workspace, userId);
  if (role === 'Owner') return true;
  return Boolean(role && PERMISSIONS[permission]?.has(role));
}
module.exports = { ROLES, PERMISSIONS, roleFor, hasPermission };
