const nodemailer = require('nodemailer');

async function sendWorkspaceInvitation(email, workspaceName, workspaceId, token, role, expiresAt) {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  if (!host || !user || !pass) throw new Error('SMTP_HOST, SMTP_USER and SMTP_PASS must be configured to send workspace invitations.');
  const port = Number(process.env.SMTP_PORT || 587);
  const transporter = nodemailer.createTransport({
    host, port, secure: process.env.SMTP_SECURE === 'true',
    auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000
  });
  const acceptEndpoint = '/api/workspaces/invitations/accept';
  await transporter.sendMail({
    from: process.env.SMTP_FROM || user,
    to: email,
    subject: 'Invitation to join ' + workspaceName,
    text: 'You have been invited to join "' + workspaceName + '" as ' + role + '. Sign in with this email address, then submit workspaceId "' + workspaceId + '" and invitationToken "' + token + '" to ' + acceptEndpoint + '. This invitation expires at ' + expiresAt.toISOString() + '. If you were not expecting this invitation, you can ignore this email.',
    html: '<p>You have been invited to join <strong>' + workspaceName.replace(/[&<>"]/g, '') + '</strong> as <strong>' + role + '</strong>.</p><p>Sign in using this email address, then accept the invitation in the application. Invitation ID: <code>' + workspaceId + '</code></p><p>Invitation token: <code>' + token + '</code></p><p>Expires: ' + expiresAt.toISOString() + '</p><p>If you were not expecting this invitation, ignore this email.</p>'
  });
}
module.exports = { sendWorkspaceInvitation };
