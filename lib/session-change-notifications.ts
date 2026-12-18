import { query } from '@/lib/db';
import { normalizeToUtcDate } from '@/lib/reminders';
import { ensureSessionExtrasTables } from '@/lib/session-extras';
import { normalizeUsPhoneNumber, sendSmsViaTwilio } from '@/lib/twilio';
import { formatInTimeZone } from 'date-fns-tz';

/**
 * Texts the families on a session (host and extras) and its coach when an
 * upcoming session moves to a new time or a new location. Called from the
 * session and first-session edit routes after the update has been saved.
 *
 * Only a real change counts: the edit form re-sends session_date on every
 * save, so the caller passes in before/after values and nothing goes out
 * unless one of them actually differs.
 */

const MESSAGE_PREFIX = 'Davids Soccer Training. DO NOT REPLY';
const MESSAGE_SUFFIX = 'For any questions, reach out to Coach David at 720 612 2979.';

type SessionKind = 'session' | 'first';

const TABLES = {
  session: { session: 'crm_sessions', players: 'crm_session_players', extras: 'crm_session_extras', fk: 'session_id' },
  first: {
    session: 'crm_first_sessions',
    players: 'crm_first_session_players',
    extras: 'crm_first_session_extras',
    fk: 'first_session_id',
  },
} as const;

export interface SessionSnapshot {
  session_date: string | Date;
  location: string | null;
}

interface FamilyRow {
  parent_id: number;
  phone: string | null;
  player_names: string[] | null;
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? 'your player';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

function firstNames(names: string[]): string[] {
  return names.map((n) => n.trim().split(/\s+/)[0] || n.trim());
}

/** "Thu, Dec 18 at 4:30 PM" in Arizona time. */
export function formatSessionWhen(value: string | Date): string {
  const d = normalizeToUtcDate(value);
  return `${formatInTimeZone(d, 'America/Phoenix', 'EEE, MMM d')} at ${formatInTimeZone(d, 'America/Phoenix', 'h:mm a')}`;
}

function cleanLocation(value: string | null | undefined): string | null {
  const trimmed = String(value ?? '').trim();
  return trimmed || null;
}

export function buildParentRescheduleSms(opts: {
  playerNames: string[];
  when: string;
  location: string | null;
  timeChanged: boolean;
}): string {
  const who = joinNames(firstNames(opts.playerNames));
  const lines = opts.timeChanged
    ? [`📅 ${who}'s session has been rescheduled.`, `🕒 New time: ${opts.when}`]
    : [`📍 Location change for ${who}'s session on ${opts.when}.`];
  if (opts.location) lines.push(`📍 ${opts.timeChanged ? 'Location' : 'New location'}: ${opts.location}`);
  return `${MESSAGE_PREFIX}\n${lines.join('\n')}\n${MESSAGE_SUFFIX}`;
}

export function buildCoachRescheduleSms(opts: {
  playerNames: string[];
  when: string;
  location: string | null;
  timeChanged: boolean;
}): string {
  const who = joinNames(opts.playerNames);
  const lines = [
    opts.timeChanged ? `🔁 Rescheduled: ${who} is now ${opts.when}` : `📍 Location change: ${who} on ${opts.when}`,
  ];
  if (opts.location) lines.push(`📍 ${opts.location}`);
  return lines.join('\n');
}

export async function notifySessionChanged(
  kind: SessionKind,
  sessionId: number,
  before: SessionSnapshot,
  after: SessionSnapshot & {
    status: string | null;
    cancelled: boolean | null;
    coach_id: number | null;
  },
  opts: { coachJustAssigned: boolean }
): Promise<void> {
  try {
    const timeChanged =
      normalizeToUtcDate(before.session_date).getTime() !== normalizeToUtcDate(after.session_date).getTime();
    const location = cleanLocation(after.location);
    const locationChanged = cleanLocation(before.location) !== location;
    if (!timeChanged && !locationChanged) return;

    // Nothing to tell anyone about a session that's over or off.
    if (after.cancelled || ['cancelled', 'completed', 'no_show'].includes(after.status ?? '')) return;
    if (normalizeToUtcDate(after.session_date).getTime() <= Date.now()) return;

    await ensureSessionExtrasTables();
    const t = TABLES[kind];
    const when = formatSessionWhen(after.session_date);

    // Every family on the session with their own kids, host roster plus extras.
    const families = (
      await query(
        `SELECT pa.id AS parent_id, pa.phone,
                ARRAY_AGG(DISTINCT pl.name) FILTER (WHERE pl.name IS NOT NULL) AS player_names
         FROM (
           SELECT player_id FROM ${t.players} WHERE ${t.fk} = $1
           UNION
           SELECT player_id FROM ${t.extras} WHERE ${t.fk} = $1
         ) roster
         JOIN crm_players pl ON pl.id = roster.player_id
         JOIN crm_parents pa ON pa.id = pl.parent_id
         WHERE COALESCE(pa.is_dead, false) = false
         GROUP BY pa.id, pa.phone
         UNION ALL
         -- A host parent with no player attached still hears about it.
         SELECT pa.id, pa.phone, NULL
         FROM ${t.session} s
         JOIN crm_parents pa ON pa.id = s.parent_id
         WHERE s.id = $1
           AND COALESCE(pa.is_dead, false) = false
           AND NOT EXISTS (
             SELECT 1 FROM ${t.players} sp JOIN crm_players pl ON pl.id = sp.player_id
             WHERE sp.${t.fk} = $1 AND pl.parent_id = pa.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM ${t.extras} x JOIN crm_players pl ON pl.id = x.player_id
             WHERE x.${t.fk} = $1 AND pl.parent_id = pa.id
           )`,
        [sessionId]
      )
    ).rows as FamilyRow[];

    const texted = new Set<string>();
    const roster: string[] = [];
    for (const family of families) {
      const names = family.player_names ?? [];
      roster.push(...names);
      const phone = normalizeUsPhoneNumber(family.phone);
      if (!phone || texted.has(phone)) continue;
      texted.add(phone);
      const result = await sendSmsViaTwilio(
        phone,
        buildParentRescheduleSms({ playerNames: names, when, location, timeChanged })
      );
      if (!result.ok) console.error(`Reschedule SMS to parent ${family.parent_id} failed: ${result.error}`);
    }

    // The coach running it, unless this same edit just assigned them — the
    // assignment text already carries the new time and place.
    if (after.coach_id != null && !opts.coachJustAssigned) {
      const coach = (await query('SELECT phone FROM crm_staff WHERE id = $1 LIMIT 1', [after.coach_id])).rows[0] as
        | { phone: string | null }
        | undefined;
      const coachPhone = normalizeUsPhoneNumber(coach?.phone);
      if (coachPhone) {
        const result = await sendSmsViaTwilio(
          coachPhone,
          buildCoachRescheduleSms({ playerNames: roster, when, location, timeChanged })
        );
        if (!result.ok) console.error(`Reschedule SMS to coach ${after.coach_id} failed: ${result.error}`);
      }
    }
  } catch (error) {
    // Best-effort: the session is already saved.
    console.error('notifySessionChanged failed:', error);
  }
}
