import bcrypt from 'bcryptjs';
import { getClient, query } from '@/lib/db';
import { sendEmail } from '@/lib/email';
import { normalizeUsPhoneNumber, sendSmsViaTwilio } from '@/lib/twilio';
import {
  buildInviteEmail,
  buildInviteSms,
  generateTempPassword,
  normalizeContact,
  TEMP_PASSWORD_TTL_DAYS,
  type AppAccessKind,
} from '@/lib/appAccessCore';

export type AppAccessStatus = {
  enabled: boolean;
  hasLogin: boolean;
  invitedAt: string | null;
  lastLoginAt: string | null;
  mustFinishSetup: boolean;
};

export class AppAccessError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

type Subject = {
  id: number;
  name: string | null;
  email: string | null;
  phone: string | null;
  appEnabled: boolean;
  playerNames: string[];
};

const LOGIN_COLUMN: Record<AppAccessKind, 'crm_parent_id' | 'crm_staff_id'> = {
  parent: 'crm_parent_id',
  staff: 'crm_staff_id',
};

async function loadSubject(kind: AppAccessKind, id: number): Promise<Subject> {
  if (kind === 'parent') {
    const r = await query(
      `SELECT p.id, p.name, p.email, p.phone, p.app_enabled,
              COALESCE(ARRAY(SELECT k.name FROM crm_players k WHERE k.parent_id = p.id ORDER BY k.created_at), '{}') AS player_names
         FROM crm_parents p WHERE p.id = $1`,
      [id]
    );
    const row = r.rows[0];
    if (!row) throw new AppAccessError('Contact not found', 404);
    return { id: row.id, name: row.name, email: row.email, phone: row.phone, appEnabled: row.app_enabled, playerNames: row.player_names };
  }
  const r = await query(`SELECT id, name, email, phone FROM crm_staff WHERE id = $1`, [id]);
  const row = r.rows[0];
  if (!row) throw new AppAccessError('Staff member not found', 404);
  return { id: row.id, name: row.name, email: row.email, phone: row.phone, appEnabled: true, playerNames: [] };
}

export async function getAppAccess(kind: AppAccessKind, id: number): Promise<AppAccessStatus> {
  const subject = await loadSubject(kind, id);
  const r = await query(
    `SELECT invited_at, last_login_at, must_finish_setup FROM app_logins WHERE ${LOGIN_COLUMN[kind]} = $1`,
    [id]
  );
  const login = r.rows[0];
  const hasLogin = Boolean(login);
  return {
    enabled: hasLogin && subject.appEnabled,
    hasLogin,
    invitedAt: login?.invited_at ? new Date(login.invited_at).toISOString() : null,
    lastLoginAt: login?.last_login_at ? new Date(login.last_login_at).toISOString() : null,
    mustFinishSetup: Boolean(login?.must_finish_setup),
  };
}

/**
 * The training app matches a login against staff first, then parents, by email
 * or phone, so a clash between ANY two holders (across kinds too) breaks login.
 */
async function assertNoClash(kind: AppAccessKind, subject: Subject) {
  const { email, phone } = normalizeContact(subject.email, subject.phone);
  if (!email && !phone) return;
  const r = await query(
    `SELECT name, kind FROM (
       SELECT p.id, p.name, p.email, p.phone, 'parent' AS kind
         FROM crm_parents p JOIN app_logins l ON l.crm_parent_id = p.id
        WHERE p.app_enabled = true
       UNION ALL
       SELECT s.id, s.name, s.email, s.phone, 'staff' AS kind
         FROM crm_staff s JOIN app_logins l ON l.crm_staff_id = s.id
     ) h
      WHERE NOT (h.kind = $1 AND h.id = $2)
        AND (
          ($3::text IS NOT NULL AND lower(trim(h.email)) = $3)
          OR ($4::text IS NOT NULL AND right(regexp_replace(coalesce(h.phone, ''), '\\D', '', 'g'), 10) = $4)
        )
      LIMIT 1`,
    [kind, subject.id, email, phone]
  );
  if (r.rows[0]) {
    throw new AppAccessError(
      `${r.rows[0].name} (${r.rows[0].kind}) already has app access with this email or phone. Fix the duplicate first.`,
      409
    );
  }
}

export async function grantAppAccess(kind: AppAccessKind, id: number, loginUrl: string) {
  const subject = await loadSubject(kind, id);
  if (!subject.email) throw new AppAccessError('Add an email address first. The invite is sent by email.', 400);
  await assertNoClash(kind, subject);

  const tempPassword = generateTempPassword();
  const passwordHash = await bcrypt.hash(tempPassword, 10);
  const column = LOGIN_COLUMN[kind];

  const client = await getClient();
  try {
    await client.query('BEGIN');
    if (kind === 'parent') {
      await client.query(`UPDATE crm_parents SET app_enabled = true, updated_at = now() WHERE id = $1`, [id]);
    }
    await client.query(
      `INSERT INTO app_logins (${column}, password_hash, must_finish_setup, temp_password_expires_at, invited_at)
       VALUES ($1, $2, true, now() + make_interval(days => $3), now())
       ON CONFLICT (${column}) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             must_finish_setup = true,
             temp_password_expires_at = EXCLUDED.temp_password_expires_at,
             invited_at = now(),
             updated_at = now()`,
      [id, passwordHash, TEMP_PASSWORD_TTL_DAYS]
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  const invite = {
    kind,
    name: subject.name,
    email: subject.email,
    tempPassword,
    playerNames: subject.playerNames,
    loginUrl,
  };
  const mail = buildInviteEmail(invite);
  const to = subject.email;

  // Email and text are sent independently: either one reaching them is enough.
  const [email, text] = await Promise.all([
    sendEmail({ to, subject: mail.subject, html: mail.html, text: mail.text })
      .then(() => ({ sent: true, error: null as string | null }))
      .catch((error: Error) => {
        console.error('App access invite email failed', { kind, id, message: error.message });
        return { sent: false, error: error.message };
      }),
    sendInviteText(subject.phone, buildInviteSms(invite), kind, id),
  ]);

  return {
    tempPassword,
    emailSent: email.sent,
    emailError: email.error,
    textedTo: text.sent ? subject.phone : null,
    textError: text.error,
  };
}

/** No phone (or one Twilio can't use) is not an error: the email still went. */
async function sendInviteText(
  phone: string | null,
  body: string,
  kind: AppAccessKind,
  id: number
): Promise<{ sent: boolean; error: string | null }> {
  if (!normalizeUsPhoneNumber(phone)) return { sent: false, error: null };
  try {
    const result = await sendSmsViaTwilio(phone!, body);
    if (result.ok) return { sent: true, error: null };
    console.error('App access invite text failed', { kind, id, message: result.error });
    return { sent: false, error: result.error ?? 'unknown error' };
  } catch (error) {
    console.error('App access invite text failed', { kind, id, message: (error as Error).message });
    return { sent: false, error: (error as Error).message };
  }
}

export async function revokeAppAccess(kind: AppAccessKind, id: number) {
  await loadSubject(kind, id);
  if (kind === 'parent') {
    await query(`UPDATE crm_parents SET app_enabled = false, updated_at = now() WHERE id = $1`, [id]);
  } else {
    await query(`DELETE FROM app_logins WHERE crm_staff_id = $1`, [id]);
  }
}
