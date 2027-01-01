import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { ResendEmailSender } from '../src/providers/emailSender.js';

const email = { to: 'a@example.test', subject: 'Hi', text: 'Text', html: '<p>Text</p>' };
const servers: ReturnType<typeof createServer>[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
});

/** A stand-in for Resend that gives these answers in order. Status 0 never answers. */
async function setup(...answers: [status: number, body: object][]) {
  const requests: { path?: string; headers: IncomingHttpHeaders; body: unknown }[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
      requests.push({ path: `${req.method} ${req.url}`, headers: req.headers, body });
      const [status, answer] = answers[requests.length - 1] ?? [500, {}];
      if (status) res.writeHead(status).end(JSON.stringify(answer));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const sender = new ResendEmailSender({
    apiKey: 're_test',
    from: 'GharKhata <hello@example.test>',
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    retryDelayMs: 1,
    timeoutMs: 300,
  });
  return { sender, requests };
}

describe('ResendEmailSender', () => {
  it('sends the email with the headers that Resend needs', async () => {
    const { sender, requests } = await setup([200, { id: '1' }]);
    await sender.send(email);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      path: 'POST /emails',
      headers: { authorization: 'Bearer re_test', 'content-type': 'application/json' },
      body: { from: 'GharKhata <hello@example.test>', ...email },
    });
    expect(requests[0]!.headers['user-agent']).toBeTruthy();
  });

  it.each([
    [500, {}],
    [429, { name: 'rate_limit_exceeded' }],
    [0, {}],
  ])('tries once more after %d, with the same idempotency key', async (status, body) => {
    const { sender, requests } = await setup([status, body], [200, { id: '1' }]);
    await sender.send(email);
    expect(requests).toHaveLength(2);
    const keys = requests.map((request) => request.headers['idempotency-key']);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });

  it.each([
    [429, 'daily_quota_exceeded'],
    [403, 'validation_error'],
  ])('fails at once after %d %s, without the message of Resend', async (status, name) => {
    const { sender, requests } = await setup([status, { name, message: 'about a@example.test' }]);
    await expect(sender.send(email)).rejects.toThrow(
      expect.objectContaining({ message: `Resend answered ${status} ${name}` }) as Error,
    );
    expect(requests).toHaveLength(1);
  });

  it('gives up after the second failure', async () => {
    const { sender, requests } = await setup([500, {}], [503, {}]);
    await expect(sender.send(email)).rejects.toThrow('503');
    expect(requests).toHaveLength(2);
  });
});
