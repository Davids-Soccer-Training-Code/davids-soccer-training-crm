import { NextRequest } from 'next/server';
import { query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import { ensurePayrollTables, MEMO_COLUMNS } from '@/lib/payroll';

export const dynamic = 'force-dynamic';

const METHODS = new Set(['Venmo', 'Zelle', 'Cash', 'Check', 'Other']);

function isValidDateString(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Save a coach's memo for a week or month (one per coach per period). Paid
 * tracking only applies to weeks — that's how often coaches get paid.
 */
export async function PUT(request: NextRequest) {
  try {
    await ensurePayrollTables();
    const body = await request.json();

    const staffId = Number(body.staff_id);
    if (!Number.isInteger(staffId) || staffId <= 0) return errorResponse('staff_id is required', 400);

    const periodType = body.period_type;
    if (periodType !== 'week' && periodType !== 'month') {
      return errorResponse("period_type must be 'week' or 'month'", 400);
    }

    const periodStart = body.period_start;
    if (!isValidDateString(periodStart)) return errorResponse('period_start (YYYY-MM-DD) is required', 400);
    if (periodType === 'week' && weekdayOf(periodStart) !== 1) {
      return errorResponse('A week memo must start on a Monday', 400);
    }
    if (periodType === 'month' && !periodStart.endsWith('-01')) {
      return errorResponse('A month memo must start on the 1st', 400);
    }

    const staff = await query(`SELECT COALESCE(is_owner, false) AS is_owner FROM crm_staff WHERE id = $1`, [staffId]);
    if (staff.rows.length === 0) return errorResponse('Coach not found', 404);
    if (staff.rows[0].is_owner) return errorResponse('The owner is not on payroll', 400);

    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;

    let paid = false;
    let amountPaid: number | null = null;
    let paidOn: string | null = null;
    let method: string | null = null;
    if (periodType === 'week' && body.paid === true) {
      paid = true;
      const amount = Number(body.amount_paid);
      if (!Number.isFinite(amount) || amount < 0) return errorResponse('amount_paid must be a positive number', 400);
      amountPaid = Math.round(amount * 100) / 100;
      paidOn = isValidDateString(body.paid_on) ? body.paid_on : null;
      method = typeof body.method === 'string' && METHODS.has(body.method) ? body.method : null;
    }

    const result = await query(
      `INSERT INTO crm_payroll_memos (staff_id, period_type, period_start, note, paid, amount_paid, paid_on, method)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (staff_id, period_type, period_start) DO UPDATE SET
         note = EXCLUDED.note,
         paid = EXCLUDED.paid,
         amount_paid = EXCLUDED.amount_paid,
         paid_on = EXCLUDED.paid_on,
         method = EXCLUDED.method,
         updated_at = NOW()
       RETURNING ${MEMO_COLUMNS}`,
      [staffId, periodType, periodStart, note, paid, amountPaid, paidOn, method]
    );

    return jsonResponse(result.rows[0]);
  } catch (error) {
    console.error('Error saving payroll memo:', error);
    return errorResponse('Failed to save payroll memo');
  }
}
