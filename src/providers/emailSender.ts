import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { createTransport, type Transporter } from 'nodemailer';
import type { Logger } from 'pino';

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  send(email: Email): Promise<void>;
}

/** Local development only: shows the email with its link in the log and sends nothing. */
export class LogEmailSender implements EmailSender {
  constructor(private readonly logger: Logger) {}

  send({ to, subject, text }: Email): Promise<void> {
    this.logger.info(`Email to ${to}: ${subject}\n${text}`);
    return Promise.resolve();
  }
}

/**
 * Sends from a Gmail account with an app password. Gmail always shows the address of the account,
 * so "no reply" can only be the name.
 */
export class GmailEmailSender implements EmailSender {
  private readonly transport: Transporter;
  private readonly from: { name: string; address: string };

  constructor({
    user,
    appPassword,
    server = { host: 'smtp.gmail.com', port: 465, secure: true },
  }: {
    user: string;
    appPassword: string;
    server?: { host: string; port: number; secure: boolean };
  }) {
    this.from = { name: 'GharKhata (no reply)', address: user };
    this.transport = createTransport({
      ...server,
      auth: { user, pass: appPassword },
      connectionTimeout: 8_000,
      greetingTimeout: 8_000,
      socketTimeout: 15_000,
    });
  }

  async send(email: Email): Promise<void> {
    try {
      await this.transport.sendMail({ from: this.from, ...email });
    } catch (err) {
      // The message of the server may contain an address, so only the codes are shown.
      // The logger does not write the cause.
      const { code, responseCode } = err as { code?: string; responseCode?: number };
      throw new Error(`Gmail could not send: ${code ?? 'unknown'} ${responseCode ?? ''}`.trim(), {
        cause: err,
      });
    }
  }
}

/** A problem that can be gone a moment later. */
class TemporaryError extends Error {}

/** Sends through the Resend HTTP API, https://resend.com/docs. */
export class ResendEmailSender implements EmailSender {
  constructor(
    private readonly options: {
      apiKey: string;
      from: string;
      url?: string;
      retryDelayMs?: number;
      timeoutMs?: number;
    },
  ) {}

  async send(email: Email): Promise<void> {
    // With the same key Resend sends the email only once, so the second try is safe.
    const idempotencyKey = randomUUID();
    try {
      await this.post(email, idempotencyKey);
    } catch (err) {
      if (!(err instanceof TemporaryError)) throw err;
      await setTimeout(this.options.retryDelayMs ?? 1_000);
      await this.post(email, idempotencyKey);
    }
  }

  private async post(email: Email, idempotencyKey: string): Promise<void> {
    const { apiKey, from, url = 'https://api.resend.com', timeoutMs = 8_000 } = this.options;
    let res: Response;
    try {
      res = await fetch(`${url}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': idempotencyKey,
          // Resend refuses requests without a User-Agent.
          'User-Agent': 'node-server/1.0',
        },
        body: JSON.stringify({ from, ...email }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new TemporaryError('Resend could not be reached', { cause: err });
    }
    if (res.ok) {
      await res.body?.cancel();
      return;
    }
    const name = errorName(await res.text());
    const message = `Resend answered ${res.status} ${name}`;
    // A used up quota is also a 429, but a second try does not help.
    const isTemporary = res.status >= 500 || (res.status === 429 && !name.includes('quota'));
    throw isTemporary ? new TemporaryError(message) : new Error(message);
  }
}

/** Only the name of the error is used. Its message may contain an address. */
function errorName(body: string): string {
  try {
    const { name } = JSON.parse(body) as { name?: unknown };
    return typeof name === 'string' ? name : '';
  } catch {
    return '';
  }
}
