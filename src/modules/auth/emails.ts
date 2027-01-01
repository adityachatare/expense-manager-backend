import { takeLimits } from '../../db/rateLimit.js';
import type { AppDeps } from '../../deps.js';
import { AppError } from '../../errors.js';
import type { LinkKind } from '../links/routes.js';

const HOUR = 3600;
const DAY = 24 * HOUR;

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);

interface Message {
  kind: LinkKind;
  to: string;
  token: string;
  subject: string;
  lines: string[];
  button: string;
}

async function sendLink(deps: AppDeps, message: Message): Promise<void> {
  const { to, subject, lines, button } = message;
  const footer = 'This is an automatic email. Please do not reply, nobody reads the answers.';
  await takeLimits(deps.pool, [
    { key: `email:to:${to}`, max: 5, windowSeconds: HOUR },
    { key: 'email:all', max: deps.config.emailDailyLimit, windowSeconds: DAY },
  ]);
  const link = `${deps.config.publicUrl}/open/${message.kind}#${message.token}`;
  const paragraphs = lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  try {
    await deps.emailSender.send({
      to,
      subject,
      text: `${lines.join('\n\n')}\n\n${button}: ${link}\n\n${footer}\n`,
      html: `${paragraphs}<p><a href="${escapeHtml(link)}">${escapeHtml(button)}</a></p><p><small>${footer}</small></p>`,
    });
  } catch (err) {
    deps.logger.error({ err }, 'email could not be sent');
    throw new AppError('EMAIL_UNAVAILABLE', 'The email could not be sent, please try again later');
  }
}

export const sendInviteEmail = (
  deps: AppDeps,
  invite: { to: string; token: string; name: string; invitedBy: string },
) =>
  sendLink(deps, {
    kind: 'invite',
    to: invite.to,
    token: invite.token,
    subject: 'You are invited to GharKhata',
    lines: [
      `Hi ${invite.name},`,
      `${invite.invitedBy} invited you to keep your household expenses together in GharKhata.`,
      'The link works once and for 30 days. If you do not know this person, ignore this email.',
    ],
    button: 'Join the household',
  });

export const sendVerifyEmail = (deps: AppDeps, to: string, token: string) =>
  sendLink(deps, {
    kind: 'verify',
    to,
    token,
    subject: 'Confirm your email for GharKhata',
    lines: [
      'Please confirm your email, so that you can reset your password if you forget it.',
      'The link works for 24 hours. If you did not sign up, ignore this email.',
    ],
    button: 'Confirm email',
  });

export const sendResetEmail = (deps: AppDeps, to: string, username: string, token: string) =>
  sendLink(deps, {
    kind: 'reset',
    to,
    token,
    subject: 'Reset your GharKhata password',
    lines: [
      `Your username is ${username}.`,
      'The link works once and for 30 minutes. If you did not ask for it, ignore this email.',
    ],
    button: 'Set a new password',
  });
