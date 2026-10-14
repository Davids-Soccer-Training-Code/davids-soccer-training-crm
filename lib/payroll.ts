/**
 * Coach pay lines.
 *
 * One row per thing a coach gets paid for, valued and split the same way
 * everywhere: the Staff page's weekly Coach Payments section and the Payroll
 * page both build on `getPayLines`, so their numbers can't drift apart.
 *
 * Rules:
 *  - Private / package sessions: the coach is the session's own coach_id, else
 *    the coach on its package, else the coach most of its players are assigned
 *    to (tie-break lowest staff id). Package sessions are valued at the
 *    package's per-session rate (price / total_sessions), others at their own
 *    price.
 *  - First (trial) sessions: their own coach_id and price.
 *  - Group trainings (opt-in): each coach assigned to the group earns a flat
 *    GROUP_SESSION_COACH_PAY.
 *  - Cancelled sessions never count. The owner keeps 100% of their own work, so
 *    their payout is 0; every other coach is paid their payout_rate share.
 */
import { query } from '@/lib/db';
import { ensureStaffTables, DEFAULT_PAYOUT_RATE } from '@/app/api/staff/route';
import { ensureSessionCalendarColumns } from '@/lib/session-calendar-fields';
import { ensureFirstSessionCalendarColumns } from '@/lib/first-session-calendar-fields';
import { ensureGroupSessionCoachTables } from '@/lib/group-session-coaches';

/** What a non-owner coach earns for each group training they're on. */
export const GROUP_SESSION_COACH_PAY = 40;

export type PayLineKind = 'first' | 'package' | 'session' | 'group';
export type CoachSource = 'session' | 'package' | 'player';

export interface PayLine {
  /** Unique across kinds, e.g. "session-12" or "group-32-7". */
  key: string;
  id: number;
  kind: PayLineKind;
  session_date: string;
  coach_id: number | null;
  coach_name: string | null;
  coach_is_owner: boolean;
  payout_rate: number;
  /** Where the coach came from, for a UI hint on inferred ones. */
  coach_source: CoachSource | null;
  parent_name: string;
  player_names: string[];
  value: number;
  payout: number;
}

/** A coach's own split, defaulting to the standard rate when unset. */
export function coachRate(value: unknown): number {
  const parsed = value == null ? NaN : Number(value);
  return Number.isFinite(parsed) ? parsed : DEFAULT_PAYOUT_RATE;
}

function payoutFor(coachId: number | null, isOwner: boolean, rate: number, value: number, kind: PayLineKind): number {
  if (coachId == null || isOwner) return 0;
  return kind === 'group' ? value : value * rate;
}

function toIso(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

/**
 * Every pay line with a session_date in [startIso, endIso), oldest first.
 * Group trainings are only included when `includeGroups` is set.
 */
export async function getPayLines(
  startIso: string,
  endIso: string,
  opts: { includeGroups?: boolean } = {}
): Promise<PayLine[]> {
  await ensureStaffTables();
  await ensureSessionCalendarColumns();
  await ensureFirstSessionCalendarColumns();

  const regularResult = await query(
    `WITH player_coach AS (
       SELECT session_id, coach_id FROM (
         SELECT
           sp.session_id,
           pl.coach_id,
           ROW_NUMBER() OVER (
             PARTITION BY sp.session_id
             ORDER BY COUNT(*) DESC, pl.coach_id ASC
           ) AS rn
         FROM crm_session_players sp
         JOIN crm_players pl ON pl.id = sp.player_id
         WHERE pl.coach_id IS NOT NULL
         GROUP BY sp.session_id, pl.coach_id
       ) ranked
       WHERE rn = 1
     )
     SELECT
       s.id,
       s.session_date,
       s.coach_id AS own_coach_id,
       pkg.coach_id AS package_coach_id,
       pc.coach_id AS player_coach_id,
       COALESCE(s.coach_id, pkg.coach_id, pc.coach_id) AS coach_id,
       est.name AS coach_name,
       COALESCE(est.is_owner, false) AS coach_is_owner,
       est.payout_rate AS coach_payout_rate,
       p.name AS parent_name,
       (s.package_id IS NOT NULL) AS is_package,
       CASE
         WHEN s.package_id IS NOT NULL
           THEN pkg.price::numeric / NULLIF(pkg.total_sessions, 0)
         ELSE s.price
       END AS value,
       ARRAY_AGG(pl.name) FILTER (WHERE pl.name IS NOT NULL) AS player_names
     FROM crm_sessions s
     JOIN crm_parents p ON p.id = s.parent_id
     LEFT JOIN crm_packages pkg ON pkg.id = s.package_id
     LEFT JOIN player_coach pc ON pc.session_id = s.id
     LEFT JOIN crm_staff est ON est.id = COALESCE(s.coach_id, pkg.coach_id, pc.coach_id)
     LEFT JOIN crm_session_players sp ON sp.session_id = s.id
     LEFT JOIN crm_players pl ON pl.id = sp.player_id
     WHERE s.session_date >= $1 AND s.session_date < $2
       AND COALESCE(s.cancelled, false) = false
       AND COALESCE(s.status, '') <> 'cancelled'
     GROUP BY s.id, s.coach_id, pkg.coach_id, pc.coach_id, est.name, est.is_owner, est.payout_rate, p.name, pkg.price, pkg.total_sessions
     ORDER BY s.session_date`,
    [startIso, endIso]
  );

  const firstResult = await query(
    `SELECT
       fs.id,
       fs.session_date,
       fs.coach_id,
       st.name AS coach_name,
       COALESCE(st.is_owner, false) AS coach_is_owner,
       st.payout_rate AS coach_payout_rate,
       p.name AS parent_name,
       fs.price AS value
     FROM crm_first_sessions fs
     JOIN crm_parents p ON p.id = fs.parent_id
     LEFT JOIN crm_staff st ON st.id = fs.coach_id
     WHERE fs.session_date >= $1 AND fs.session_date < $2
       AND COALESCE(fs.cancelled, false) = false
       AND COALESCE(fs.status, '') <> 'cancelled'
     ORDER BY fs.session_date`,
    [startIso, endIso]
  );

  const lines: PayLine[] = [];

  for (const row of regularResult.rows) {
    const value = row.value == null ? 0 : Number(row.value);
    const kind: PayLineKind = row.is_package ? 'package' : 'session';
    const isOwner = row.coach_is_owner === true;
    const rate = coachRate(row.coach_payout_rate);
    let coachSource: CoachSource | null = null;
    if (row.coach_id != null) {
      if (row.own_coach_id != null) coachSource = 'session';
      else if (row.package_coach_id != null) coachSource = 'package';
      else coachSource = 'player';
    }
    lines.push({
      key: `session-${row.id}`,
      id: row.id,
      kind,
      session_date: toIso(row.session_date),
      coach_id: row.coach_id,
      coach_name: row.coach_name,
      coach_is_owner: isOwner,
      payout_rate: rate,
      coach_source: coachSource,
      parent_name: row.parent_name,
      player_names: Array.isArray(row.player_names) ? row.player_names : [],
      value,
      payout: payoutFor(row.coach_id, isOwner, rate, value, kind),
    });
  }

  for (const row of firstResult.rows) {
    const value = row.value == null ? 0 : Number(row.value);
    const isOwner = row.coach_is_owner === true;
    const rate = coachRate(row.coach_payout_rate);
    lines.push({
      key: `first-${row.id}`,
      id: row.id,
      kind: 'first',
      session_date: toIso(row.session_date),
      coach_id: row.coach_id,
      coach_name: row.coach_name,
      coach_is_owner: isOwner,
      payout_rate: rate,
      coach_source: row.coach_id != null ? 'session' : null,
      parent_name: row.parent_name,
      player_names: [],
      value,
      payout: payoutFor(row.coach_id, isOwner, rate, value, 'first'),
    });
  }

  if (opts.includeGroups) {
    await ensureGroupSessionCoachTables();
    const groupResult = await query(
      `SELECT
         gs.id,
         gs.session_date,
         gs.title,
         st.id AS coach_id,
         st.name AS coach_name,
         COALESCE(st.is_owner, false) AS coach_is_owner,
         st.payout_rate AS coach_payout_rate
       FROM group_session_coaches gc
       JOIN group_sessions gs ON gs.id = gc.group_session_id
       JOIN crm_staff st ON st.id = gc.staff_id
       WHERE gs.session_date >= $1 AND gs.session_date < $2
       ORDER BY gs.session_date`,
      [startIso, endIso]
    );
    for (const row of groupResult.rows) {
      const isOwner = row.coach_is_owner === true;
      const value = isOwner ? 0 : GROUP_SESSION_COACH_PAY;
      lines.push({
        key: `group-${row.id}-${row.coach_id}`,
        id: Number(row.id),
        kind: 'group',
        session_date: toIso(row.session_date),
        coach_id: row.coach_id,
        coach_name: row.coach_name,
        coach_is_owner: isOwner,
        payout_rate: coachRate(row.coach_payout_rate),
        coach_source: 'session',
        parent_name: 'Group training',
        player_names: [],
        value,
        payout: payoutFor(row.coach_id, isOwner, 1, value, 'group'),
      });
    }
  }

  return lines.sort(
    (a, b) => new Date(a.session_date).getTime() - new Date(b.session_date).getTime()
  );
}

let ensurePayrollPromise: Promise<void> | null = null;

/** Weekly/monthly payroll memos: a note, plus paid tracking on weeks. */
export async function ensurePayrollTables(): Promise<void> {
  if (ensurePayrollPromise) {
    await ensurePayrollPromise;
    return;
  }
  ensurePayrollPromise = (async () => {
    await ensureStaffTables();
    await query(`
      CREATE TABLE IF NOT EXISTS crm_payroll_memos (
        id SERIAL PRIMARY KEY,
        staff_id INTEGER NOT NULL REFERENCES crm_staff(id) ON DELETE CASCADE,
        period_type TEXT NOT NULL CHECK (period_type IN ('week', 'month')),
        period_start DATE NOT NULL,
        note TEXT,
        paid BOOLEAN NOT NULL DEFAULT false,
        amount_paid NUMERIC(10,2),
        paid_on DATE,
        method TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (staff_id, period_type, period_start)
      )
    `);
  })().catch((error) => {
    ensurePayrollPromise = null;
    throw error;
  });
  await ensurePayrollPromise;
}

export interface PayrollMemo {
  staff_id: number;
  period_type: 'week' | 'month';
  period_start: string;
  note: string | null;
  paid: boolean;
  amount_paid: number | null;
  paid_on: string | null;
  method: string | null;
}

export const MEMO_COLUMNS = `staff_id, period_type, to_char(period_start, 'YYYY-MM-DD') AS period_start,
  note, paid, amount_paid::float8 AS amount_paid, to_char(paid_on, 'YYYY-MM-DD') AS paid_on, method`;
