import { query } from "@/lib/db";

export function normalizeToUtcDate(dateValue: string | Date): Date {
  if (dateValue instanceof Date) {
    // `timestamp without time zone` values from pg are parsed into Date using the
    // runtime's local timezone. Rebuild using local date parts as UTC so behavior
    // is stable across local dev and Vercel (UTC).
    return new Date(
      Date.UTC(
        dateValue.getFullYear(),
        dateValue.getMonth(),
        dateValue.getDate(),
        dateValue.getHours(),
        dateValue.getMinutes(),
        dateValue.getSeconds(),
        dateValue.getMilliseconds()
      )
    );
  }

  // DB timestamp strings may not include timezone info. Treat those as UTC.
  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/.test(dateValue);
  const normalized = hasTimezone
    ? dateValue
    : `${dateValue.replace(" ", "T")}Z`;

  return new Date(normalized);
}

export const SESSION_REMINDER_INTERVALS = [
  { type: "session_48h", offsetMinutes: -48 * 60 },
  { type: "session_24h", offsetMinutes: -24 * 60 },
  { type: "session_6h", offsetMinutes: -6 * 60 },
  { type: "session_start", offsetMinutes: 0 },
  { type: "coach_session_24h", offsetMinutes: -24 * 60 },
  { type: "coach_session_6h", offsetMinutes: -6 * 60 },
  { type: "coach_session_start", offsetMinutes: 0 },
  { type: "parent_session_plus_120m", offsetMinutes: 180 },
] as const;

export const SESSION_REMINDER_TYPES = SESSION_REMINDER_INTERVALS.map(
  (interval) => interval.type
);

/**
 * Reminder types we no longer schedule. Rows for these may still exist from
 * before they were retired, so the send job skips them and the nightly cleanup
 * removes any that are still unsent.
 */
export const RETIRED_SESSION_REMINDER_TYPES = [
  "coach_session_plus_60m",
] as const;

export type SessionReminderType = (typeof SESSION_REMINDER_INTERVALS)[number]["type"];

/**
 * Intervals that text the coach rather than the parent. These are scheduled
 * once per session (off the host parent), never once per attending family.
 */
export const COACH_SESSION_REMINDER_TYPES = new Set<string>([
  "coach_session_24h",
  "coach_session_6h",
  "coach_session_start",
]);

export async function createSessionReminders(
  parentId: number,
  sessionDate: string | Date,
  opts: {
    firstSessionId?: number;
    sessionId?: number;
    sessionEndDate?: string | Date | null;
    /**
     * Skip the coach-facing intervals. Set when scheduling reminders for an
     * "extra" parent whose player was added onto someone else's session: they
     * should get the parent texts, but the coach must only be texted once for
     * the session, not once per family attending it.
     */
    skipCoachReminders?: boolean;
  }
) {
  // Session times are stored as UTC-coded values. Keep reminder offsets in UTC math
  // so 48h/24h/6h always align with the actual session instant in production.
  const sessionDateUtc = normalizeToUtcDate(sessionDate);
  const sessionEndDateRaw = opts.sessionEndDate
    ? normalizeToUtcDate(opts.sessionEndDate)
    : new Date(sessionDateUtc.getTime() + 60 * 60 * 1000);
  const sessionEndDateUtc =
    sessionEndDateRaw.getTime() > sessionDateUtc.getTime()
      ? sessionEndDateRaw
      : new Date(sessionDateUtc.getTime() + 60 * 60 * 1000);
  let createdCount = 0;

  for (const interval of SESSION_REMINDER_INTERVALS) {
    if (opts.skipCoachReminders && COACH_SESSION_REMINDER_TYPES.has(interval.type)) {
      continue;
    }

    const anchorUtc =
      interval.type === "parent_session_plus_120m"
        ? sessionEndDateUtc
        : sessionDateUtc;
    const dueAtUtc = new Date(
      anchorUtc.getTime() + interval.offsetMinutes * 60 * 1000
    );

    const insertResult = await query(
      `INSERT INTO crm_reminders (parent_id, first_session_id, session_id, reminder_type, reminder_category, due_at)
       SELECT $1::int, $2::int, $3::int, $4::text, 'session_reminder', ($5::timestamptz AT TIME ZONE 'UTC')
       WHERE NOT EXISTS (
         SELECT 1
         FROM crm_reminders
       WHERE parent_id = $1::int
           AND first_session_id IS NOT DISTINCT FROM $2::int
           AND session_id IS NOT DISTINCT FROM $3::int
           AND reminder_type = $4::text
           AND reminder_category = 'session_reminder'
           AND due_at = ($5::timestamptz AT TIME ZONE 'UTC')
       )`,
      [
        parentId,
        opts.firstSessionId || null,
        opts.sessionId || null,
        interval.type,
        dueAtUtc.toISOString(),
      ]
    );

    createdCount += insertResult.rowCount || 0;
  }

  return createdCount;
}

export async function createFollowUpReminders(
  _parentId: number,
  _category: string,
  _opts?: {
    anchorDate?: string | Date;
    skipPastIntervals?: boolean;
    anchorTimezone?: "utc" | "arizona_local";
  }
) {
  void _parentId;
  void _category;
  void _opts;

  return 0;
}

/**
 * Queues the parent's "you're booked" text for a newly created session. It
 * goes out with the next run of the send-reminders cron rather than right
 * away, so scheduling a whole package of sessions in one go becomes a single
 * text that lists every date instead of one text per session.
 */
export const SESSION_BOOKED_TYPE = "session_booked";

export async function queueSessionBookedNotice(
  parentIds: number[],
  opts: { sessionId?: number; firstSessionId?: number }
): Promise<void> {
  for (const parentId of new Set(parentIds)) {
    await query(
      `INSERT INTO crm_reminders (parent_id, first_session_id, session_id, reminder_type, reminder_category, due_at)
       SELECT $1::int, $2::int, $3::int, $4::text, 'session_reminder', (now() AT TIME ZONE 'UTC')
       WHERE NOT EXISTS (
         SELECT 1 FROM crm_reminders
         WHERE parent_id = $1::int
           AND first_session_id IS NOT DISTINCT FROM $2::int
           AND session_id IS NOT DISTINCT FROM $3::int
           AND reminder_type = $4::text
       )`,
      [parentId, opts.firstSessionId || null, opts.sessionId || null, SESSION_BOOKED_TYPE]
    );
  }
}
