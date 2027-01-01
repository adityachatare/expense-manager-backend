import { describe, expect, it } from 'vitest';
import { hashSecret } from '../src/modules/auth/tokens.js';
import { createTestApi, newEmail, PASSWORD, unique, type Session } from './api.js';

const { pool, call, signup, couple, confirmedUser, linkToken, flush, emails, sender } =
  createTestApi();
const join = (token: string | undefined, fields: object = {}) =>
  call('post', '/v1/auth/join', { token, username: unique(), password: PASSWORD, ...fields });
const lookup = (token: string | undefined) => call('post', '/v1/auth/invite/lookup', { token });
const invite = (session: Session, body: object) =>
  call('post', '/v1/household/invite', body, { token: session.accessToken });

async function invited(name?: string) {
  const email = newEmail();
  const admin = await signup({ partner: { name, email } });
  return { admin, email, token: (await linkToken('invite', email))! };
}

describe('joining', () => {
  it('shows the invite, then joins with a confirmed email', async () => {
    const { admin, email, token } = await invited('Ravi');
    expect(admin.me.pendingInvite).toMatchObject({ name: 'Ravi', email });
    expect((await lookup(token)).body).toEqual({
      householdName: "Asha's Home",
      invitedBy: 'Asha',
      name: 'Ravi',
      email,
    });
    const res = await join(token);
    const { me } = res.body as Session;
    expect(res.status).toBe(201);
    expect(me.user).toMatchObject({ name: 'Ravi', email, emailVerified: true });
    expect(me.household.id).toBe(admin.me.household.id);
    expect(me.members.map((member) => member.role)).toEqual(['admin', 'spouse']);
    expect(me.pendingInvite).toBeNull();
  });

  it('calls a partner without a name "Partner"', async () => {
    const { admin } = await invited('');
    expect(admin.me.pendingInvite?.name).toBe('Partner');
  });

  it('signs in when the same join is sent again or twice at once', async () => {
    const { token } = await invited();
    const username = unique();
    const both = await Promise.all([join(token, { username }), join(token, { username })]);
    expect(both.map((res) => res.status).sort()).toEqual([200, 201]);
    expect((await join(token, { username })).status).toBe(200);
  });

  it('lets only one of two people join at the same time', async () => {
    const { token } = await invited();
    const both = await Promise.all([join(token), join(token)]);
    expect(both.map((res) => res.status).sort()).toEqual([201, 409]);
  });

  it('refuses unknown, used, expired, declined and replaced invites', async () => {
    const used = await invited();
    await join(used.token);
    const expired = await invited();
    await pool.query('UPDATE household_invites SET expires_at = now() WHERE token_hash = $1', [
      hashSecret(expired.token),
    ]);
    const declined = await invited();
    const decline = () => call('post', '/v1/auth/invite/decline', { token: declined.token });
    expect((await decline()).status).toBe(204);
    expect((await decline()).code).toBe('INVITE_UNAVAILABLE');
    const replaced = await invited();
    expect((await invite(replaced.admin, { email: newEmail() })).status).toBe(201);

    const tokens = ['x'.repeat(43), used.token, expired.token, declined.token, replaced.token];
    for (const token of tokens) {
      expect((await join(token)).code).toBe('INVITE_UNAVAILABLE');
      expect((await lookup(token)).code).toBe('INVITE_UNAVAILABLE');
    }
  });

  it('refuses an email that another account confirmed, and a taken username', async () => {
    const existing = await confirmedUser();
    const { email, username } = existing.me.user;
    await signup({ partner: { email } });
    expect((await join(await linkToken('invite', email))).code).toBe('ACCOUNT_EXISTS');
    const { token } = await invited();
    expect((await join(token, { username, password: 'another-Pass-1' })).code).toBe(
      'USERNAME_TAKEN',
    );
    // The failed try did not use up the invite.
    expect((await join(token)).status).toBe(201);
  });

  it('is not blocked by someone who only typed the same email', async () => {
    const { email, token } = await invited();
    await signup({ email });
    expect((await join(token)).status).toBe(201);
  });
});

describe('POST /v1/household/invite', () => {
  it('sends an invite and replaces the open one', async () => {
    const session = await signup();
    const email = newEmail();
    const res = await invite(session, { name: 'Ravi', email });
    expect(res).toMatchObject({ status: 201, body: { name: 'Ravi', email } });
    expect((await lookup(await linkToken('invite', email))).status).toBe(200);
  });

  it('refuses the own email, and a full household', async () => {
    const { admin, spouse } = await couple();
    expect((await invite(spouse, { email: newEmail() })).code).toBe('HOUSEHOLD_FULL');
    const alone = await signup();
    expect((await invite(alone, { email: alone.me.user.email })).status).toBe(400);
    expect(admin.me.household.id).toBe(spouse.me.household.id);
  });

  it('allows 10 invites per day', async () => {
    const session = await signup();
    for (let i = 0; i < 10; i++) {
      expect((await invite(session, { email: newEmail() })).status).toBe(201);
    }
    expect((await invite(session, { email: newEmail() })).code).toBe('RATE_LIMITED');
  });

  it('allows 5 emails per hour to one address', async () => {
    const email = newEmail();
    for (let i = 0; i < 5; i++) {
      expect((await invite(await signup(), { email })).status).toBe(201);
    }
    expect((await invite(await signup(), { email })).code).toBe('RATE_LIMITED');
  });

  it('reports when the email cannot be sent, but a signup still works', async () => {
    const session = await signup();
    sender.fail = true;
    try {
      expect(await invite(session, { email: newEmail() })).toMatchObject({
        status: 503,
        code: 'EMAIL_UNAVAILABLE',
      });
      await signup({ partner: { email: newEmail() } });
      await flush();
    } finally {
      sender.fail = false;
    }
  });

  it('escapes names in the HTML email', async () => {
    const email = newEmail();
    await signup({ name: '<img src=x>', partner: { email } });
    await flush();
    const { html } = emails.find((mail) => mail.to === email)!;
    expect(html).not.toContain('<img');
    expect(html).toContain('&#60;img');
  });
});
