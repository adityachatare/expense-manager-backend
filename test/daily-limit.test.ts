import { expect, it } from 'vitest';
import { createTestApi, newEmail } from './api.js';

const { call, signup, emails, flush } = createTestApi({ emailDailyLimit: 0 });

it('stops all emails when the daily limit is used up', async () => {
  const { accessToken } = await signup();
  const res = await call(
    'post',
    '/v1/household/invite',
    { email: newEmail() },
    { token: accessToken },
  );
  expect(res.code).toBe('RATE_LIMITED');
  await flush();
  expect(emails).toHaveLength(0);
});
