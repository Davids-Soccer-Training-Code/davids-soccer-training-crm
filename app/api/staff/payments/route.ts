import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import { DEFAULT_PAYOUT_RATE } from '@/app/api/staff/route';
import { getPayLines, type CoachSource } from '@/lib/payroll';
import { parseDateAsArizona } from '@/lib/timezone';
import { NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

type SessionKind = 'first' | 'package' | 'session';

interface WeekSession {
  id: number;
  kind: SessionKind;
  session_date: string;
  parent_name: string;
  player_names: string[];
  value: number;
  coach_source: CoachSource | null;
}

interface CoachGroup {
  coach_id: number | null;
  coach_name: string | null;
  is_owner: boolean;
  payout_rate: number;
  sessions: WeekSession[];
  total_value: number;
  coach_payout: number;
}

// Validate a YYYY-MM-DD string; defaults to null when malformed.
function isValidDateString(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export async function GET(request: NextRequest) {
  try {
    const weekStartParam = request.nextUrl.searchParams.get('week_start');
    if (!isValidDateString(weekStartParam)) {
      return errorResponse('week_start query param (YYYY-MM-DD) is required', 400);
    }

    // Arizona has no DST, so adding 7 * 24h to the week-start midnight lands
    // cleanly on the next Monday midnight.
    const startIso = parseDateAsArizona(weekStartParam);
    const endIso = new Date(new Date(startIso).getTime() + WEEK_MS).toISOString();

    // Same valuation and coach resolution as the Payroll page; group trainings
    // aren't part of this weekly view.
    const lines = await getPayLines(startIso, endIso);

    const groups = new Map<string, CoachGroup>();

    const addSession = (
      coachId: number | null,
      coachName: string | null,
      isOwner: boolean,
      payoutRate: number,
      session: WeekSession
    ) => {
      const key = coachId == null ? 'unassigned' : String(coachId);
      let group = groups.get(key);
      if (!group) {
        group = {
          coach_id: coachId,
          coach_name: coachName,
          is_owner: isOwner,
          payout_rate: payoutRate,
          sessions: [],
          total_value: 0,
          coach_payout: 0,
        };
        groups.set(key, group);
      }
      group.sessions.push(session);
      group.total_value += session.value;
    };

    for (const line of lines) {
      if (line.kind === 'group') continue;
      addSession(line.coach_id, line.coach_name, line.coach_is_owner, line.payout_rate, {
        id: line.id,
        kind: line.kind,
        session_date: line.session_date,
        parent_name: line.parent_name,
        player_names: line.player_names,
        value: line.value,
        coach_source: line.coach_source,
      });
    }

    // Payout rule: the owner takes no cut and keeps 100% of their own sessions;
    // every other coach is paid their own payout_rate share of their session
    // value (50% unless their staff row says otherwise). "Unassigned" sessions
    // aren't owed to anyone yet, so they carry no payout.
    const coaches = Array.from(groups.values())
      .map((group) => ({
        ...group,
        coach_payout:
          group.coach_id == null || group.is_owner
            ? 0
            : group.total_value * group.payout_rate,
        sessions: group.sessions.sort(
          (a, b) => new Date(a.session_date).getTime() - new Date(b.session_date).getTime()
        ),
      }))
      .sort((a, b) => {
        if (a.coach_id == null) return 1;
        if (b.coach_id == null) return -1;
        return (a.coach_name || '').localeCompare(b.coach_name || '');
      });

    const grandTotalValue = coaches.reduce((sum, c) => sum + c.total_value, 0);
    // What must actually be paid out to the (non-owner) coaches.
    const owedToCoaches = coaches.reduce((sum, c) => sum + c.coach_payout, 0);
    // The owner keeps everything that isn't owed to another coach: their own
    // sessions at 100% plus the remainder of every other coach's sessions.
    const ownerTake = grandTotalValue - owedToCoaches;

    return jsonResponse({
      week_start: startIso,
      week_end: endIso,
      default_payout_rate: DEFAULT_PAYOUT_RATE,
      grand_total_value: grandTotalValue,
      owed_to_coaches: owedToCoaches,
      owner_take: ownerTake,
      coaches,
    });
  } catch (error) {
    console.error('Error computing coach payments:', error);
    return errorResponse('Failed to compute coach payments');
  }
}
