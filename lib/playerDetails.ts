import { query } from '@/lib/db';
import { ARIZONA_TIMEZONE } from '@/lib/timezone';

// The training app's player_details table (keyed by crm_player_id) owns these
// app-only fields. The CRM reads them with a LEFT JOIN and upserts them on edit.
export const PLAYER_DETAIL_FIELDS = [
  'position',
  'secondary_position',
  'dominant_foot',
  'shirt_size',
  'location',
] as const;

export type PlayerDetailField = (typeof PLAYER_DETAIL_FIELDS)[number];

export const DOMINANT_FOOT_VALUES = ['Right', 'Left', 'Both'] as const;

// Age shown to users: computed from birthday (whole years, Arizona today) when set,
// otherwise the stored age.
export const PLAYER_DISPLAY_AGE_SQL = `CASE WHEN cp.birthday IS NOT NULL
  THEN EXTRACT(YEAR FROM age((now() AT TIME ZONE '${ARIZONA_TIMEZONE}')::date, cp.birthday))::int
  ELSE cp.age END`;

// SELECT list + JOIN for reading a player with its app fields. Use alias `cp` for crm_players.
export const PLAYER_SELECT_SQL = `
  cp.id, cp.parent_id, cp.name, ${PLAYER_DISPLAY_AGE_SQL} AS age,
  to_char(cp.birthday, 'YYYY-MM-DD') AS birthday,
  cp.team, cp.gender, cp.notes, cp.coach_id, cp.created_at, cp.updated_at,
  pd.position, pd.secondary_position, pd.dominant_foot, pd.shirt_size,
  pd.location, pd.photo_url`;

export const PLAYER_FROM_SQL = `crm_players cp
  LEFT JOIN player_details pd ON pd.crm_player_id = cp.id`;

export function computeAgeFromBirthday(birthday: unknown): number | null {
  if (birthday == null || birthday === '') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(birthday));
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: ARIZONA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const [ty, tm, td] = today.split('-').map(Number);
  let years = ty - y;
  if (tm < m || (tm === m && td < d)) years -= 1;
  return years >= 0 ? years : null;
}

function cleanString(value: unknown): string | null {
  if (value == null) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

// Returns only the detail fields present in the body, trimmed ('' -> null).
// Throws an Error with a user-facing message on an invalid dominant foot.
export function pickPlayerDetails(body: Record<string, unknown>): Partial<Record<PlayerDetailField, string | null>> {
  const out: Partial<Record<PlayerDetailField, string | null>> = {};
  for (const field of PLAYER_DETAIL_FIELDS) {
    if (!(field in body)) continue;
    const value = cleanString(body[field]);
    if (field === 'dominant_foot' && value !== null && !(DOMINANT_FOOT_VALUES as readonly string[]).includes(value)) {
      throw new Error('Dominant foot must be Right, Left, or Both');
    }
    out[field] = value;
  }
  return out;
}

// Upserts only the fields provided into player_details.
export async function upsertPlayerDetails(
  crmPlayerId: number | string,
  details: Partial<Record<PlayerDetailField, string | null>>
): Promise<void> {
  const fields = PLAYER_DETAIL_FIELDS.filter((f) => f in details);
  if (fields.length === 0) return;
  const values: unknown[] = [crmPlayerId, ...fields.map((f) => details[f] ?? null)];
  const cols = fields.join(', ');
  const placeholders = fields.map((_, i) => `$${i + 2}`).join(', ');
  const updates = fields.map((f) => `${f} = EXCLUDED.${f}`).join(', ');
  await query(
    `INSERT INTO player_details (crm_player_id, ${cols}, updated_at)
     VALUES ($1, ${placeholders}, now())
     ON CONFLICT (crm_player_id) DO UPDATE SET ${updates}, updated_at = now()`,
    values
  );
}

export async function fetchPlayerById(id: number | string) {
  const result = await query(`SELECT ${PLAYER_SELECT_SQL} FROM ${PLAYER_FROM_SQL} WHERE cp.id = $1`, [id]);
  return result.rows[0] ?? null;
}

export async function fetchPlayersByParent(parentId: number | string) {
  const result = await query(
    `SELECT ${PLAYER_SELECT_SQL} FROM ${PLAYER_FROM_SQL} WHERE cp.parent_id = $1 ORDER BY cp.created_at`,
    [parentId]
  );
  return result.rows;
}
