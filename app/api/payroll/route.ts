import { NextRequest } from 'next/server';
import { query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import { parseDateAsArizona } from '@/lib/timezone';
import { ensurePayrollTables, getPayLines, MEMO_COLUMNS } from '@/lib/payroll';

export const dynamic = 'force-dynamic';

const DAY_MS = 24 * 60 * 60 * 1000;

function isValidDateString(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/**
 * Pay lines for every non-owner coach (plus unassigned sessions) and their
 * payroll memos. `from` / `to` are inclusive Arizona dates; without them this
 * returns all history through the end of next month.
 */
export async function GET(request: NextRequest) {
  try {
    await ensurePayrollTables();

    const fromParam = request.nextUrl.searchParams.get('from');
    const toParam = request.nextUrl.searchParams.get('to');

    let startIso: string;
    if (isValidDateString(fromParam)) {
      startIso = parseDateAsArizona(fromParam);
    } else {
      // Read back as a plain date (a day early for slack) so the server's own
      // timezone can't shift it past the first session.
      const earliest = await query(
        `SELECT to_char(LEAST(
           (SELECT MIN(session_date) FROM crm_sessions),
           (SELECT MIN(session_date) FROM crm_first_sessions)
         ) - INTERVAL '1 day', 'YYYY-MM-DD') AS earliest`
      );
      const value = earliest.rows[0]?.earliest;
      startIso = value ? parseDateAsArizona(value) : new Date(0).toISOString();
    }

    let endIso: string;
    if (isValidDateString(toParam)) {
      // Arizona has no DST, so +24h from the `to` midnight is the next midnight.
      endIso = new Date(new Date(parseDateAsArizona(toParam)).getTime() + DAY_MS).toISOString();
    } else {
      const now = new Date();
      endIso = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1, 7)).toISOString();
    }

    const [lines, coachesResult, memosResult] = await Promise.all([
      getPayLines(startIso, endIso, { includeGroups: true }),
      query(
        `SELECT id, name, payout_rate::float8 AS payout_rate
         FROM crm_staff
         WHERE COALESCE(is_owner, false) = false
         ORDER BY name`
      ),
      query(`SELECT ${MEMO_COLUMNS} FROM crm_payroll_memos ORDER BY period_start`),
    ]);

    return jsonResponse({
      coaches: coachesResult.rows,
      // The owner keeps 100% of their own work, so it isn't payroll.
      lines: lines.filter((line) => !line.coach_is_owner),
      memos: memosResult.rows,
    });
  } catch (error) {
    console.error('Error loading payroll:', error);
    return errorResponse('Failed to load payroll');
  }
}
