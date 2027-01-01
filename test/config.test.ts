import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { validEnv } from './helpers.js';

describe('loadConfig', () => {
  it('accepts a valid environment and fills in defaults', () => {
    const config = loadConfig(validEnv({ EMAIL_DAILY_LIMIT: '' }));
    expect(config.trustProxy).toBe(false);
    expect(config.emailDailyLimit).toBe(200);
  });

  it.each(['DATABASE_URL', 'JWT_SECRET', 'PUBLIC_URL', 'EMAIL_PROVIDER', 'CRON_SECRET'])(
    'refuses to start without %s',
    (name) => {
      expect(() => loadConfig(validEnv({ [name]: undefined }))).toThrow(name);
      expect(() => loadConfig(validEnv({ [name]: '' }))).toThrow(name);
    },
  );

  it.each([
    ['JWT_SECRET', 'short'],
    ['JWT_SECRET', 'a'.repeat(64)],
    ['JWT_SECRET', '0123456789abcdef0123456789abcdef'], // only 16 bytes
    ['JWT_SECRET', 'not a secret, just a long sentence with spaces'],
    ['CRON_SECRET', 'tooshort'],
    ['PUBLIC_URL', 'https://api.test/path'],
    ['EMAIL_DAILY_LIMIT', '0'],
    ['DATABASE_URL', 'mysql://localhost/db'],
  ])('refuses a weak or wrong %s', (name, value) => {
    expect(() => loadConfig(validEnv({ [name]: value }))).toThrow(name);
  });

  it.each(['production', 'preview'])('refuses unsafe settings in %s', (stage) => {
    const load = () => loadConfig(validEnv({ VERCEL_ENV: stage, PUBLIC_URL: 'http://api.test' }));
    expect(load).toThrow('EMAIL_PROVIDER must not be "log"');
    expect(load).toThrow('PUBLIC_URL must use https');
    expect(load).toThrow('BLOB_STORE_ID is missing');
  });

  const gmail = {
    EMAIL_PROVIDER: 'gmail',
    GMAIL_USER: 'sender@example.test',
    GMAIL_APP_PASSWORD: 'abcd efgh ijkl mnop',
  };

  it('accepts Gmail, with the spaces that Google shows in the app password', () => {
    const config = loadConfig(validEnv({ VERCEL_ENV: 'production', BLOB_STORE_ID: 'x', ...gmail }));
    expect(config.gmail).toEqual({ user: gmail.GMAIL_USER, appPassword: 'abcdefghijklmnop' });
  });

  it.each([
    ['GMAIL_USER', ''],
    ['GMAIL_APP_PASSWORD', ''],
    ['GMAIL_APP_PASSWORD', 'my-normal-password'],
  ])('refuses Gmail with %s "%s"', (name, value) => {
    expect(() => loadConfig(validEnv({ ...gmail, [name]: value }))).toThrow(name);
  });

  const resend = {
    EMAIL_PROVIDER: 'resend',
    RESEND_API_KEY: 're_123',
    EMAIL_FROM: 'GharKhata <hello@example.test>',
  };

  it.each(['BLOB_STORE_ID', 'BLOB_READ_WRITE_TOKEN'])('starts in production with %s', (name) => {
    const config = loadConfig(validEnv({ VERCEL_ENV: 'production', ...resend, [name]: 'x' }));
    expect(config).toMatchObject({
      hasBlobStore: true,
      trustProxy: true,
      resend: { apiKey: 're_123', from: resend.EMAIL_FROM },
    });
  });

  it.each([
    ['RESEND_API_KEY', ''],
    ['RESEND_API_KEY', 'wrong'],
    ['EMAIL_FROM', ''],
    ['EMAIL_FROM', 'no address'],
  ])('refuses Resend with %s "%s"', (name, value) => {
    expect(() => loadConfig(validEnv({ ...resend, [name]: value }))).toThrow(name);
  });

  it('never shows a value in the error', () => {
    const load = () => loadConfig(validEnv({ JWT_SECRET: 'my-weak-secret' }));
    expect(load).toThrow('JWT_SECRET');
    expect(load).not.toThrow('my-weak-secret');
  });
});
