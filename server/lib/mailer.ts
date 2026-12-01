import { query } from '../db/index.js';
import { getSetting, uid } from './repo.js';

/**
 * Transactional email without a vendor lock-in or a new dependency.
 *
 * Delivery providers are configured with environment variables (never with a
 * value committed to the repository):
 *   MAIL_FROM            the verified sender, e.g. "I4nnova <assets@i4nnova.com>"
 *   RESEND_API_KEY       sends through https://api.resend.com
 *   MAIL_WEBHOOK_URL     POSTs { to, subject, text } to any internal relay
 *   MAIL_WEBHOOK_TOKEN   optional Bearer token for that relay
 *   APP_URL              public origin used to build links (default 127.0.0.1:5173)
 *   MAIL_TEST_TO         test mode: every notice is redirected to this one
 *                        address (a provider without a verified domain only
 *                        accepts the account owner's own address)
 *
 * Every attempt is written to email_log first, keyed by a deterministic dedupe
 * key, so a retried action never sends the same notice twice and a delivery
 * failure is recorded instead of corrupting the request or stock transaction.
 */

export type MailInput = {
  to: string | null | undefined;
  subject: string;
  body: string;
  dedupeKey: string;
  /** Optional documents attached to the message, e.g. a bundle request PDF. */
  attachments?: { filename: string; content: Buffer }[];
};

export type MailResult = 'sent' | 'skipped' | 'failed' | 'duplicate' | 'invalid';

export type MailStatus = {
  /** Which provider would deliver a message right now, if any. */
  provider: 'resend' | 'webhook' | null;
  from: string;
  /** Set while testing without a domain: every message goes to this address. */
  testTo: string | null;
  appUrl: string;
};

const APP_URL = (process.env.APP_URL ?? 'http://127.0.0.1:5173').replace(/\/+$/, '');

function isEmail(value: string | null | undefined): value is string {
  return !!value && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}

function mailFrom(): string {
  return process.env.MAIL_FROM ?? 'I4nnova Asset Management <no-reply@i4nnova.local>';
}

function testRecipient(): string | null {
  const value = (process.env.MAIL_TEST_TO ?? '').trim();
  return value || null;
}

/** What the settings screen shows about delivery, without exposing the key. */
export function mailStatus(): MailStatus {
  return {
    provider: process.env.RESEND_API_KEY ? 'resend' : process.env.MAIL_WEBHOOK_URL ? 'webhook' : null,
    from: mailFrom(),
    testTo: testRecipient(),
    appUrl: APP_URL,
  };
}

export function appUrl(path: string): string {
  return `${APP_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

export function mailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY || process.env.MAIL_WEBHOOK_URL);
}

/**
 * The wording every notice is wrapped in. An administrator edits these three
 * pieces in Settings, so the greeting and footer are not hard-coded in the code.
 */
export type MailTemplate = {
  /** Added in front of every subject line, e.g. "[I4nnova] ". */
  subjectPrefix: string;
  /** The opening block of the message. */
  intro: string;
  /** The closing block of the message. */
  footer: string;
};

export const DEFAULT_MAIL_TEMPLATE: MailTemplate = {
  subjectPrefix: '',
  intro: 'I4nnova Asset Management',
  footer: 'This is an automated message from the asset management system.',
};

export async function mailTemplate(): Promise<MailTemplate> {
  const [subjectPrefix, intro, footer] = await Promise.all([
    getSetting('mail_subject_prefix', DEFAULT_MAIL_TEMPLATE.subjectPrefix),
    getSetting('mail_intro', DEFAULT_MAIL_TEMPLATE.intro),
    getSetting('mail_footer', DEFAULT_MAIL_TEMPLATE.footer),
  ]);
  return { subjectPrefix, intro, footer };
}

/** Put the administrator's wording around one message. */
export function applyTemplate(template: MailTemplate, subject: string, body: string): { subject: string; body: string } {
  const prefix = template.subjectPrefix.trim();
  const parts = [template.intro.trim(), body.trim(), template.footer.trim()].filter(Boolean);
  // The stored prefix is trimmed, so one space keeps "[I4nnova]" and a subject apart.
  return { subject: prefix ? `${prefix} ${subject}` : subject, body: parts.join('\n\n') };
}

export async function sendMail(input: MailInput): Promise<MailResult> {
  if (!isEmail(input.to)) return 'invalid';

  // Test mode: a provider without a verified domain only accepts the account
  // owner's own address, so every notice is redirected to one inbox. The
  // email_log row still records who the notice was really written for.
  const testTo = testRecipient();
  if (testTo && !isEmail(testTo)) return 'invalid';
  const recipient = testTo ?? input.to;

  // One edit in Settings changes the greeting and closing of every notice.
  let template = DEFAULT_MAIL_TEMPLATE;
  try {
    template = await mailTemplate();
  } catch (error) {
    console.error('[mail] could not read the email template, using the default wording', error);
  }
  const composed = applyTemplate(template, input.subject, input.body);
  const subject = testTo ? `[test] ${composed.subject}` : composed.subject;
  const body = testTo
    ? `Test mode: this message was addressed to ${input.to} and redirected to ${testTo}.\n\n${composed.body}`
    : composed.body;

  const id = uid();
  let inserted: { id: string }[];
  try {
    inserted = await query<{ id: string }>(
      `insert into email_log (id, dedupe_key, to_email, subject, body, status)
       values ($1,$2,$3,$4,$5,'queued')
       on conflict (dedupe_key) do nothing
       returning id`,
      [id, input.dedupeKey, input.to, input.subject, input.body],
    );
  } catch (error) {
    console.error('[mail] could not queue message', error);
    return 'failed';
  }
  // Another action already queued this exact notice.
  if (!inserted.length) return 'duplicate';

  if (!mailConfigured()) {
    await mark(id, 'skipped', null);
    if (process.env.NODE_ENV !== 'production') {
      console.info(`[mail:skipped] ${input.subject} → ${input.to}`);
    }
    return 'skipped';
  }

  try {
    await deliver({ to: recipient, subject, body, attachments: input.attachments });
    await mark(id, 'sent', null);
    if (process.env.NODE_ENV !== 'production') console.info(`[mail:sent] ${subject} → ${recipient}`);
    return 'sent';
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[mail] delivery failed for ${input.to}: ${message}`);
    await mark(id, 'failed', message.slice(0, 500));
    return 'failed';
  }
}

async function mark(id: string, status: 'sent' | 'failed' | 'skipped', error: string | null) {
  try {
    await query(
      `update email_log
          set status = $2, attempts = attempts + 1, error = $3,
              sent_at = case when $2 = 'sent' then now() else sent_at end
        where id = $1`,
      [id, status, error],
    );
  } catch (e) {
    console.error('[mail] could not record delivery result', e);
  }
}

async function deliver(message: {
  to: string;
  subject: string;
  body: string;
  attachments?: { filename: string; content: Buffer }[];
}): Promise<void> {
  const from = mailFrom();
  const resendKey = process.env.RESEND_API_KEY;
  const webhook = process.env.MAIL_WEBHOOK_URL;

  if (resendKey) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${resendKey}` },
      body: JSON.stringify({
        from,
        to: [message.to],
        subject: message.subject,
        text: message.body,
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                content: a.content.toString('base64'),
              })),
            }
          : {}),
      }),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw new Error(`Resend responded ${res.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`);
    }
    return;
  }

  if (webhook) {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(process.env.MAIL_WEBHOOK_TOKEN ? { authorization: `Bearer ${process.env.MAIL_WEBHOOK_TOKEN}` } : {}),
      },
      body: JSON.stringify({
        from,
        to: message.to,
        subject: message.subject,
        text: message.body,
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((a) => ({
                filename: a.filename,
                contentType: 'application/pdf',
                content: a.content.toString('base64'),
              })),
            }
          : {}),
      }),
    });
    if (!res.ok) throw new Error(`Mail webhook responded ${res.status}`);
    return;
  }

  throw new Error('No email provider is configured.');
}

/** Email addresses for a set of staff ids, ignoring people who have left. */
export async function emailsForStaff(ids: (string | null | undefined)[]): Promise<string[]> {
  const unique = [...new Set(ids.filter((id): id is string => !!id))];
  if (!unique.length) return [];
  const rows = await query<{ email: string }>(
    `select email from staff where id = any($1::uuid[]) and left_at is null`,
    [unique],
  );
  return rows.map((r) => r.email);
}

export async function emailsForRoles(roles: string[]): Promise<string[]> {
  if (!roles.length) return [];
  const rows = await query<{ email: string }>(
    `select distinct s.email
       from staff_role sr join staff s on s.id = sr.staff_id
      where sr.role = any($1::text[]) and s.left_at is null`,
    [roles],
  );
  return rows.map((r) => r.email);
}

/**
 * The lines that make up a notice. The greeting and closing are added by
 * sendMail from the template the administrator edited, so they are not repeated
 * in each message.
 */
export function mailBody(lines: string[]): string {
  return lines.filter(Boolean).join('\n');
}
