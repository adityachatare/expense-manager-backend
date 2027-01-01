import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { afterEach, describe, expect, it } from 'vitest';
import { GmailEmailSender } from '../src/providers/emailSender.js';

const email = { to: 'a@example.test', subject: 'Hi', text: 'Text', html: '<p>Text</p>' };
const servers: SMTPServer[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.close();
});

/** A real local SMTP server in place of Gmail. */
async function setup({ refuse = false } = {}) {
  const mails: { to: string[]; raw: string }[] = [];
  const server = new SMTPServer({
    // Plain text is fine on this machine. The sender would refuse the server's test certificate.
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth: ({ username, password }, _session, done) => {
      const ok = username === 'sender@example.test' && password === 'right';
      done(ok ? null : new Error('bad login for sender@example.test'), { user: username });
    },
    onRcptTo: ({ address }, _session, done) => {
      done(refuse ? Object.assign(new Error(`no ${address}`), { responseCode: 550 }) : null);
    },
    onData: (stream, session, done) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('end', () => {
        const to = session.envelope.rcptTo.map(({ address }) => address);
        mails.push({ to, raw: Buffer.concat(chunks).toString() });
        done();
      });
    },
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.server.address() as AddressInfo;
  const sender = (appPassword = 'right') =>
    new GmailEmailSender({
      user: 'sender@example.test',
      appPassword,
      server: { host: '127.0.0.1', port, secure: false },
    });
  return { sender, mails };
}

describe('GmailEmailSender', () => {
  it('logs in and sends as "no reply"', async () => {
    const { sender, mails } = await setup();
    await sender().send(email);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.to).toEqual(['a@example.test']);
    expect(mails[0]!.raw).toMatch(/^From: "GharKhata \(no reply\)" <sender@example\.test>\r$/m);
    expect(mails[0]!.raw).toContain('<p>Text</p>');
  });

  it('reports a wrong password and a refused address without personal data', async () => {
    const login = await setup();
    await expect(login.sender('wrong').send(email)).rejects.toThrow(
      /^Gmail could not send: EAUTH 535$/,
    );
    const address = await setup({ refuse: true });
    await expect(address.sender().send(email)).rejects.toThrow(
      /^Gmail could not send: EENVELOPE 550$/,
    );
  });
});
