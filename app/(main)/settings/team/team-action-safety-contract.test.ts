import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const actions = fs.readFileSync(path.join(process.cwd(), 'app/(main)/settings/team/actions.ts'), 'utf8');
const page = fs.readFileSync(path.join(process.cwd(), 'app/(main)/settings/team/page.tsx'), 'utf8');

function action(name: string, next: string) {
  return actions.slice(actions.indexOf(`export async function ${name}`), actions.indexOf(`export async function ${next}`));
}

test('calendar, profile, and role actions authorize the server location and reject foreign targets', () => {
  for (const source of [
    action('getGHLCalendars', 'updateUserCalendar'), action('updateUserCalendar', 'createGHLCalendarForUser'),
    action('createGHLCalendarForUser', 'updateTeamMemberProfile'), action('updateTeamMemberProfile', '__end__'),
  ]) {
    assert.match(source, /getCurrentLocationId\(\)|getSubmittedTeamLocation\(/);
    assert.match(source, /requireAdminRole\(/);
  }
  assert.match(action('updateUserCalendar', 'createGHLCalendarForUser'), /locations: \{ some: \{ id: locationId \} \}/);
  assert.match(action('createGHLCalendarForUser', 'updateTeamMemberProfile'), /locations: \{ some: \{ id: activeLocationId \} \}/);
  assert.match(action('updateTeamMemberProfile', '__end__'), /locations: \{ some: \{ id: locationId \} \}/);
  const role = action('updateUserRole', 'removeUserFromLocation');
  assert.match(role, /adminUserId === userId/);
  assert.match(role, /activeAdmins <= 1/);
  assert.match(role, /user: \{ locations: \{ some: \{ id: locationId \} \} \}/);
});

test('invitation revoke, resend, and replacement are location-bound', () => {
  const source = fs.readFileSync('lib/access/team-invitations.ts', 'utf8');
  assert.match(action('inviteUserToLocation', 'revokeInvitation'), /inviteMember\(db, "estio", \{locationId, userId,/);
  assert.match(action('revokeInvitation', 'resendInvitation'), /revokeMemberInvite\(db, "estio", \{locationId, userId,/);
  assert.match(action('resendInvitation', 'updateUserRole'), /id:invitationId,locationId,authRealm:"estio",status:"PENDING"/);
  assert.match(source, /previous\?\.id !== input\.previousId/);
  assert.match(source, /where: \{ \.\.\.where, updatedAt: invitation.updatedAt \}/);
});

test('team invitations never relink identities by email and the worker requests Clerk delivery', () => {
  const source = fs.readFileSync('lib/access/team-invitations.ts', 'utf8');
  assert.doesNotMatch(source, /data:\s*\{\s*clerkId:/);
  assert.match(source, /r.subject !== account.id/);
  assert.match(source, /businessEmail\(account\) !== email/);
  assert.match(source, /await record\([\s\S]*"invited"/);
  assert.match(fs.readFileSync('lib/access/mail.ts', 'utf8'), /createInvitation\([\s\S]*notify: true/);
});

test('contact access redirects render accessible feedback', () => {
  assert.match(page, /contactAccessResult/);
  assert.match(page, /role=\{contactAccessResult === 'updated' \? 'status' : 'alert'\}/);
  assert.match(page, /aria-live="polite"/);
  assert.match(page, /Contact access updated\./);
});
