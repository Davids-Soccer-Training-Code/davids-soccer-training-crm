import { randomInt } from 'node:crypto';
import { wrapParentSms } from './parent-sms';

export type AppAccessKind = 'parent' | 'staff';

/** No 0/O, 1/l/I or i/o, so a password read off a phone can't be misread. */
export const TEMP_PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
export const TEMP_PASSWORD_LENGTH = 10;
export const TEMP_PASSWORD_TTL_DAYS = 7;

export function parseKind(value: string): AppAccessKind | null {
  return value === 'parent' || value === 'staff' ? value : null;
}

/** Login matching is by lower(trim(email)) or the last 10 phone digits. */
export function normalizeContact(
  email: string | null,
  phone: string | null
): { email: string | null; phone: string | null } {
  const digits = (phone ?? '').replace(/\D/g, '');
  return {
    email: (email ?? '').trim().toLowerCase() || null,
    phone: digits.length >= 10 ? digits.slice(-10) : null,
  };
}

export function generateTempPassword(): string {
  let out = '';
  for (let i = 0; i < TEMP_PASSWORD_LENGTH; i++) {
    out += TEMP_PASSWORD_ALPHABET[randomInt(TEMP_PASSWORD_ALPHABET.length)];
  }
  return out;
}

export function formatNameList(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function firstName(full: string | null): string {
  return (full ?? '').trim().split(/\s+/)[0] || 'there';
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type InviteEmailInput = {
  kind: AppAccessKind;
  name: string | null;
  email: string;
  tempPassword: string;
  playerNames: string[];
  loginUrl: string;
};

function inviteCopy(input: InviteEmailInput) {
  const intro =
    input.kind === 'parent'
      ? "Coach David set up your training app account."
      : 'Coach David set up your coach login for the training app.';
  const kids = formatNameList(input.playerNames);
  const after =
    input.kind === 'parent' && kids
      ? `After logging in you'll pick your own password and fill in a few details about ${kids}.`
      : "After logging in you'll pick your own password.";
  return { intro, after };
}

export function buildInviteEmail(input: InviteEmailInput) {
  const hi = `Hi ${firstName(input.name)},`;
  const { intro, after } = inviteCopy(input);

  const text = [
    hi,
    '',
    intro,
    '',
    `Log in: ${input.loginUrl}`,
    `Email: ${input.email}`,
    `Temporary password: ${input.tempPassword} (works for ${TEMP_PASSWORD_TTL_DAYS} days)`,
    '',
    after,
  ].join('\n');

  const html = `
<p>${escapeHtml(hi)}</p>
<p>${escapeHtml(intro)}</p>
<p>
  Log in: <a href="${escapeHtml(input.loginUrl)}">${escapeHtml(input.loginUrl)}</a><br>
  Email: ${escapeHtml(input.email)}<br>
  Temporary password: <strong style="font-family:monospace;font-size:16px">${escapeHtml(input.tempPassword)}</strong>
  (works for ${TEMP_PASSWORD_TTL_DAYS} days)
</p>
<p>${escapeHtml(after)}</p>`.trim();

  return { subject: "Your David's Soccer Training app account", text, html };
}

/** The same login details as the email, as a text to their phone. */
export function buildInviteSms(input: InviteEmailInput): string {
  const { intro, after } = inviteCopy(input);
  return wrapParentSms([
    `👋 Hi ${firstName(input.name)}! ${intro}`,
    `Log in: ${input.loginUrl}`,
    `Email: ${input.email}`,
    `Temporary password: ${input.tempPassword} (works for ${TEMP_PASSWORD_TTL_DAYS} days)`,
    after,
  ]);
}
