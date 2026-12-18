import { query } from "@/lib/db";
import { errorResponse, jsonResponse } from "@/lib/api-helpers";
import {
  ensureAutoRemindersSchema,
  getSessionReminderDefaultsMap,
  ReminderDefaultRow,
  SESSION_REMINDER_DEFAULT_TEMPLATES,
} from "@/lib/auto-reminders";
import { RETIRED_SESSION_REMINDER_TYPES, SESSION_BOOKED_TYPE } from "@/lib/reminders";
import { ensureSessionExtrasTables } from "@/lib/session-extras";
import { formatArizonaDateTime, getDateBoundsArizona } from "@/lib/timezone";
import {
  getCoachPhoneNumber,
  normalizeUsPhoneNumber,
  sendSmsViaTwilio,
} from "@/lib/twilio";
import { formatInTimeZone } from "date-fns-tz";
import { GOOGLE_REVIEW_URL, PARENT_SMS_PREFIX, PARENT_SMS_SUFFIX } from "@/lib/parent-sms";
import { processGroupSessionReminders } from "@/lib/group-session-reminders";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const preferredRegion = "iad1";

const MESSAGE_PREFIX = PARENT_SMS_PREFIX;
const MESSAGE_SUFFIX = PARENT_SMS_SUFFIX;

interface DueReminderRow {
  id: number;
  parent_id: number;
  session_id: number | null;
  first_session_id: number | null;
  reminder_type: string;
  due_at: string | Date;
  custom_message: string | null;
  parent_name: string;
  secondary_parent_name: string | null;
  parent_phone: string | null;
  session_date: string | Date | null;
  primary_crm_player_id: number | null;
  /**
   * The players on this session that belong to THIS reminder's parent. A
   * session can carry "extras" from other families, and each parent's text
   * should name their own kid, not the whole field.
   */
  player_names: string[] | null;
  /** Every player on the session, host roster plus extras. Coach-facing only. */
  roster_player_names: string[] | null;
  /** The session's assigned coach's phone, if any. Coach texts go there. */
  coach_phone: string | null;
  location: string | null;
  total_sessions_through_current: number | null;
}

interface PreparedMessage {
  to: string;
  body: string;
}

interface ReminderProcessingOptions {
  lowerBoundIso: string;
  upperBoundIso: string;
  dryRun: boolean;
  markSent: boolean;
  overrideTo: string | null;
  parentId: number | null;
  sessionId: number | null;
  firstSessionId: number | null;
  reminderTypes: string[];
}

interface ReminderStats {
  fetched: number;
  sent: number;
  skipped: number;
  failed: number;
  previewed: number;
  preview: Array<{
    id: number;
    reminderType: string;
    dueAt: string;
    to: string;
  }>;
}

interface AppReminderContext {
  crmPlayerId: number;
  latestSessionId: string | null;
  latestFeedbackId: string | null;
  latestFeedbackTitle: string | null;
  latestFeedbackBlurb: string | null;
}

interface CustomScheduledMessageRow {
  id: number;
  parent_id: number;
  title: string | null;
  message_content: string;
  scheduled_for: string | Date;
  parent_name: string;
  secondary_parent_name: string | null;
  parent_phone: string | null;
}

interface CustomMessageStats {
  fetched: number;
  sent: number;
  skipped: number;
  failed: number;
  previewed: number;
  preview: Array<{
    id: number;
    dueAt: string;
    to: string;
  }>;
}

function normalizeUtcDate(dateValue: string | Date): Date {
  if (dateValue instanceof Date) {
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

  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2})$/.test(dateValue);
  const normalized = hasTimezone
    ? dateValue
    : `${dateValue.replace(" ", "T")}Z`;

  return new Date(normalized);
}

function compactWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function clip(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, maxLength - 1)}...`;
}

function renderTemplate(
  template: string,
  variables: Record<string, string>
): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_full, key: string) => {
    return Object.prototype.hasOwnProperty.call(variables, key)
      ? variables[key] || ""
      : "";
  });
}

// A pin line left empty by a session with no location on file.
const EMPTY_LOCATION_LINE = /^📍\s*:?\s*$/u;

function normalizeTemplateOutput(value: string): string {
  return value
    .split("\n")
    .map((line) => compactWhitespace(line))
    .filter((line) => line && !EMPTY_LOCATION_LINE.test(line))
    .join("\n")
    .trim();
}

function wrapMessage(coreMessage: string): string {
  return `${MESSAGE_PREFIX}\n${compactWhitespace(coreMessage)}\n${MESSAGE_SUFFIX}`;
}

function wrapMessageLines(lines: string[]): string {
  const content = lines
    .map((line) => compactWhitespace(line))
    .filter(Boolean)
    .join("\n");
  return `${MESSAGE_PREFIX}\n${content}\n${MESSAGE_SUFFIX}`;
}

function wrapCoachMessage(coreMessage: string): string {
  return coreMessage
    .split("\n")
    .map((line) => compactWhitespace(line))
    .filter(Boolean)
    .join("\n");
}

/**
 * Coach texts go to the coach running the session, falling back to the
 * main coach line when the session has no coach (or the coach has no phone).
 */
function coachDestination(row: DueReminderRow): string {
  return normalizeUsPhoneNumber(row.coach_phone) || getCoachPhoneNumber();
}

function stripSmsLinks(body: string): string {
  const urlPattern =
    /(?:https?:\/\/|www\.)\S+|\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:\/\S*)?/gi;
  const allowedUrls = new Set([GOOGLE_REVIEW_URL]);

  return body
    .split("\n")
    .map((line) => {
      urlPattern.lastIndex = 0;
      const hadUrl = urlPattern.test(line);

      if (
        hadUrl &&
        /^(Profile|Session Plan|Session|Feedback|Tests)\s*:/i.test(line.trim())
      ) {
        return "";
      }

      return line
        .replace(urlPattern, (match) => {
          const strippedTrailingPunctuation = match.replace(/[.,!?]+$/, "");
          return allowedUrls.has(strippedTrailingPunctuation) ? match : "";
        })
        .replace(/\s+([.,!?])/g, "$1")
        .replace(/\s{2,}/g, " ")
        .trim();
    })
    .filter(Boolean)
    .join("\n")
    .trim();
}

function toPlayerLabel(playerNames: string[] | null): string {
  const names = (playerNames || []).map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) return "your player";
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

function toCombinedParentDisplayName(
  parentName: string,
  secondaryParentName: string | null
): string {
  if (secondaryParentName && secondaryParentName.trim()) {
    return `${parentName} and ${secondaryParentName.trim()}`;
  }
  return parentName;
}

function toParentDisplayName(row: DueReminderRow): string {
  return toCombinedParentDisplayName(row.parent_name, row.secondary_parent_name);
}

function templateUrl(
  template: string | undefined,
  vars: Record<string, string>
): string | null {
  if (!template) return null;

  const value = template.replace(/\{(\w+)\}/g, (full, key: string) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : full;
  });

  try {
    const parsed = new URL(value);
    return parsed.toString();
  } catch {
    return null;
  }
}

function parsePositiveInt(
  value: string | null,
  defaultValue: number,
  min: number,
  max: number
): number {
  const parsed = Number(value ?? defaultValue);
  if (!Number.isFinite(parsed)) return defaultValue;
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

function parseOptionalInt(value: string | null): number | null {
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return Math.trunc(parsed);
}

function parseReminderTypes(value: string | null): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

let appTableStatusPromise:
  | Promise<{ hasCrmKeyedPlayerTests: boolean }>
  | null = null;

const appReminderContextCache = new Map<number, Promise<AppReminderContext | null>>();

async function getAppTableStatus() {
  if (!appTableStatusPromise) {
    appTableStatusPromise = (async () => {
      const result = await query(
        `
          SELECT
            EXISTS (
              SELECT 1
              FROM information_schema.columns
              WHERE table_schema = 'public'
                AND table_name = 'player_tests'
                AND column_name = 'crm_player_id'
            ) AS has_crm_keyed_player_tests
        `
      );

      const row = result.rows[0] as {
        has_crm_keyed_player_tests: boolean;
      };

      return {
        hasCrmKeyedPlayerTests: Boolean(row?.has_crm_keyed_player_tests),
      };
    })();
  }

  return appTableStatusPromise;
}

async function fetchAppReminderContext(
  crmPlayerId: number | null
): Promise<AppReminderContext | null> {
  if (!crmPlayerId) return null;

  const cached = appReminderContextCache.get(crmPlayerId);
  if (cached) return cached;

  const pending = (async (): Promise<AppReminderContext | null> => {
    const tableStatus = await getAppTableStatus();
    if (!tableStatus.hasCrmKeyedPlayerTests) {
      return null;
    }

    // App links only exist for kids whose parent has app access.
    const appEnabledResult = await query(
      `
        SELECT 1
        FROM crm_players pl
        JOIN crm_parents p ON p.id = pl.parent_id
        WHERE pl.id = $1
          AND COALESCE(p.app_enabled, false) = true
        LIMIT 1
      `,
      [crmPlayerId]
    );
    if (appEnabledResult.rows.length === 0) {
      return null;
    }

    const latestSessionResult = await query(
      `
        WITH combined AS (
          SELECT s.id::text AS session_id, s.session_date
          FROM crm_sessions s
          LEFT JOIN crm_session_players sp ON sp.session_id = s.id
          WHERE (sp.player_id = $1 OR s.player_id = $1)
            AND COALESCE(s.cancelled, false) = false
            AND (s.status IS NULL OR s.status NOT IN ('cancelled', 'no_show'))
          UNION ALL
          SELECT fs.id::text AS session_id, fs.session_date
          FROM crm_first_sessions fs
          LEFT JOIN crm_first_session_players fsp ON fsp.first_session_id = fs.id
          WHERE (fsp.player_id = $1 OR fs.player_id = $1)
            AND COALESCE(fs.cancelled, false) = false
            AND (fs.status IS NULL OR fs.status NOT IN ('cancelled', 'no_show'))
        )
        SELECT session_id
        FROM combined
        ORDER BY session_date DESC
        LIMIT 1
      `,
      [crmPlayerId]
    );

    // player_feedback is retired and has no CRM-keyed column, so there is no feedback context.
    const latestFeedbackId: string | null = null;
    const latestFeedbackTitle: string | null = null;
    const latestFeedbackBlurb: string | null = null;

    const latestSessionId =
      (latestSessionResult.rows[0] as { session_id?: string } | undefined)?.session_id ?? null;

    return {
      crmPlayerId,
      latestSessionId,
      latestFeedbackId,
      latestFeedbackTitle,
      latestFeedbackBlurb,
    };
  })();

  appReminderContextCache.set(crmPlayerId, pending);
  return pending;
}

async function getSameDayNotes(parentId: number, sessionDate: Date): Promise<string[]> {
  const { start, end } = getDateBoundsArizona(sessionDate);

  const result = await query(
    `SELECT notes
     FROM (
       SELECT notes, session_date
       FROM crm_first_sessions
       WHERE parent_id = $1
         AND session_date >= $2
         AND session_date <= $3
         AND COALESCE(cancelled, false) = false
         AND notes IS NOT NULL
         AND TRIM(notes) <> ''
       UNION ALL
       SELECT notes, session_date
       FROM crm_sessions
       WHERE parent_id = $1
         AND session_date >= $2
         AND session_date <= $3
         AND COALESCE(cancelled, false) = false
         AND notes IS NOT NULL
         AND TRIM(notes) <> ''
     ) combined
     ORDER BY session_date DESC`,
    [parentId, start, end]
  );

  return result.rows
    .map((row: { notes: unknown }) =>
      typeof row.notes === "string" ? compactWhitespace(row.notes) : ""
    )
    .filter(Boolean);
}

/** "Thu, Dec 18 at 4:30 PM" in Arizona time. */
function formatReminderTime(dateValue: string | Date): string {
  const date = normalizeUtcDate(dateValue);
  return `${formatInTimeZone(date, "America/Phoenix", "EEE, MMM d")} at ${formatInTimeZone(date, "America/Phoenix", "h:mm a")}`;
}

function firstName(name: string | null | undefined): string {
  const trimmed = String(name ?? "").trim();
  return trimmed.split(/\s+/)[0] || trimmed;
}

/** Parents get their kids by first name: "Leo and Mia". */
function toFirstNamesLabel(playerNames: string[] | null): string {
  return toPlayerLabel((playerNames || []).map(firstName));
}

async function buildMessage(
  row: DueReminderRow,
  defaultsMap: Record<string, ReminderDefaultRow>
): Promise<PreparedMessage | null> {
  if (!row.session_date) {
    return null;
  }

  const sessionDate = normalizeUtcDate(row.session_date);
  const sessionTimeText = formatReminderTime(sessionDate);
  const parentDisplay = toParentDisplayName(row);
  const playerLabel = toFirstNamesLabel(row.player_names);
  const parentFirst = firstName(row.parent_name) || "there";
  const rosterLabel = toPlayerLabel(row.roster_player_names || row.player_names);
  const dateKey = formatInTimeZone(sessionDate, "America/Phoenix", "yyyy-MM-dd");

  const profileUrl = templateUrl(process.env.PARENT_PROFILE_URL_TEMPLATE, {
    parentId: String(row.parent_id),
    date: dateKey,
    sessionId: row.session_id ? String(row.session_id) : "",
    firstSessionId: row.first_session_id ? String(row.first_session_id) : "",
  });
  const feedbackUrl = templateUrl(process.env.PARENT_FEEDBACK_URL_TEMPLATE, {
    parentId: String(row.parent_id),
    date: dateKey,
    sessionId: row.session_id ? String(row.session_id) : "",
    firstSessionId: row.first_session_id ? String(row.first_session_id) : "",
  });
  const testsUrl = templateUrl(process.env.PARENT_TESTS_URL_TEMPLATE, {
    parentId: String(row.parent_id),
    date: dateKey,
    sessionId: row.session_id ? String(row.session_id) : "",
    firstSessionId: row.first_session_id ? String(row.first_session_id) : "",
  });

  const templateOverride = (row.custom_message || "").trim();
  const templateDefault =
    defaultsMap[row.reminder_type]?.is_active !== false
      ? (defaultsMap[row.reminder_type]?.message_template || "").trim()
      : "";
  // Fall back to the built-in copy so a missing settings row never changes
  // what goes out.
  const templateToUse =
    templateOverride ||
    templateDefault ||
    (SESSION_REMINDER_DEFAULT_TEMPLATES[row.reminder_type] || "").trim();

  if (templateToUse) {
    const needsCoachRecipient = row.reminder_type.startsWith("coach_");
    const destination = needsCoachRecipient
      ? coachDestination(row)
      : normalizeUsPhoneNumber(row.parent_phone);
    if (!destination) return null;

    const includesAppLinks =
      /\{\{\s*(profile_url|session_plan_url|feedback_url|tests_url|player_profile_url|player_sessions_url|player_feedback_url|player_tests_url)\s*\}\}/.test(
        templateToUse
      );
    const appContext = includesAppLinks
      ? await fetchAppReminderContext(row.primary_crm_player_id)
      : null;
    const basePlayerUrl = appContext
      ? `https://app.davidssoccertraining.com/player/${encodeURIComponent(String(appContext.crmPlayerId))}`
      : profileUrl;
    const sessionPlanUrl = appContext
      ? appContext.latestSessionId
        ? `${basePlayerUrl}#tab=sessions&sessionId=${encodeURIComponent(appContext.latestSessionId)}`
        : `${basePlayerUrl}#tab=sessions`
      : profileUrl;
    const feedbackTabUrl = appContext
      ? appContext.latestFeedbackId
        ? `${basePlayerUrl}#feedback:${encodeURIComponent(appContext.latestFeedbackId)}`
        : `${basePlayerUrl}#feedback`
      : feedbackUrl;
    const testsTabUrl = appContext ? `${basePlayerUrl}#tests` : testsUrl;

    const notes = await getSameDayNotes(row.parent_id, sessionDate);
    const notesSummary = notes.length
      ? clip(notes.join(" | "), 220)
      : "Coach David will follow up with any notes from today's session.";
    const firstSessionNote =
      row.total_sessions_through_current === 1
        ? "Since this is your first session, reach out to Coach David with any questions."
        : "";
    const reviewPrompt =
      row.total_sessions_through_current === 3
        ? "This is session #3, ask for a review and capture quick feedback."
        : "";

    const rendered = normalizeTemplateOutput(
      renderTemplate(templateToUse, {
        reminder_type: row.reminder_type,
        player_name: needsCoachRecipient ? rosterLabel : playerLabel,
        parent_name: needsCoachRecipient ? parentDisplay : parentFirst,
        session_time: sessionTimeText,
        location: row.location || "",
        date_key: dateKey,
        profile_url: basePlayerUrl || profileUrl || "",
        session_plan_url: sessionPlanUrl || profileUrl || "",
        feedback_url: feedbackTabUrl || feedbackUrl || "",
        tests_url: testsTabUrl || testsUrl || "",
        notes_summary: notesSummary,
        first_session_note: firstSessionNote,
        review_prompt: reviewPrompt,
        coach_phone: getCoachPhoneNumber(),
      })
    );

    if (!rendered) return null;

    return {
      to: destination,
      body: needsCoachRecipient
        ? wrapCoachMessage(rendered)
        : wrapMessageLines(rendered.split("\n")),
    };
  }

  return null;
}

/**
 * One "you're booked" text for every session queued for this parent in this
 * run, so a package scheduled in one go reads as one message. Sessions already
 * in the past (logged after the fact) are left out.
 */
function buildBookedMessage(group: DueReminderRow[]): PreparedMessage | null {
  const now = Date.now();
  const upcoming = group
    .filter((r) => r.session_date && normalizeUtcDate(r.session_date).getTime() > now)
    .sort((a, b) => normalizeUtcDate(a.session_date!).getTime() - normalizeUtcDate(b.session_date!).getTime());
  if (upcoming.length === 0) return null;

  const to = normalizeUsPhoneNumber(upcoming[0].parent_phone);
  if (!to) return null;

  const parent = firstName(upcoming[0].parent_name) || "there";
  const kids = Array.from(new Set(upcoming.flatMap((r) => (r.player_names || []).map(firstName)).filter(Boolean)));
  const who = toPlayerLabel(kids);
  const locations = Array.from(new Set(upcoming.map((r) => r.location || "")));
  const sharedLocation = locations.length === 1 ? locations[0] : null;
  const isFirst = upcoming.length === 1 && upcoming[0].first_session_id != null;
  const lines: string[] = [];

  if (upcoming.length === 1) {
    const when = formatReminderTime(upcoming[0].session_date!);
    lines.push(
      isFirst
        ? `🎉 You're booked, ${parent}! ${who}'s first session with us is ${when}.`
        : `🎉 You're booked, ${parent}! ${who} is all set for training ${when}.`
    );
  } else {
    lines.push(`🎉 You're booked, ${parent}! ${who} is all set for ${upcoming.length} sessions:`);
    for (const r of upcoming) {
      lines.push(`• ${formatReminderTime(r.session_date!)}${!sharedLocation && r.location ? ` 📍 ${r.location}` : ""}`);
    }
  }
  if (sharedLocation) lines.push(`📍 ${sharedLocation}`);
  lines.push(
    isFirst
      ? "👟 Just bring cleats, a water bottle and lots of energy. We'll text a reminder before it starts! ⚽"
      : upcoming.length === 1
        ? "We'll text a reminder before it starts. See you there! ⚽"
        : "We'll text a reminder before each one. See you there! ⚽"
  );

  return { to, body: wrapMessageLines(lines) };
}

async function markReminderSent(reminderId: number, note: string) {
  await query(
    `UPDATE crm_reminders
     SET sent = true,
         sent_at = CURRENT_TIMESTAMP,
         notes = CASE
           WHEN notes IS NULL OR notes = '' THEN $2
           ELSE notes || E'\n' || $2
         END
     WHERE id = $1`,
    [reminderId, note]
  );
}

async function appendReminderNote(reminderId: number, note: string) {
  await query(
    `UPDATE crm_reminders
     SET notes = CASE
       WHEN notes IS NULL OR notes = '' THEN $2
       ELSE notes || E'\n' || $2
     END
     WHERE id = $1`,
    [reminderId, note]
  );
}

async function markCustomMessageSent(messageId: number, note: string) {
  await query(
    `UPDATE crm_custom_scheduled_messages
     SET sent = true,
         sent_at = CURRENT_TIMESTAMP,
         notes = CASE
           WHEN notes IS NULL OR notes = '' THEN $2
           ELSE notes || E'\n' || $2
         END,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [messageId, note]
  );
}

async function appendCustomMessageNote(messageId: number, note: string) {
  await query(
    `UPDATE crm_custom_scheduled_messages
     SET notes = CASE
       WHEN notes IS NULL OR notes = '' THEN $2
       ELSE notes || E'\n' || $2
     END,
     updated_at = CURRENT_TIMESTAMP
     WHERE id = $1`,
    [messageId, note]
  );
}

async function processDueCustomMessages(
  limit: number,
  options: ReminderProcessingOptions
): Promise<CustomMessageStats> {
  const dueMessages = await query(
    `
      SELECT
        m.id,
        m.parent_id,
        m.title,
        m.message_content,
        m.scheduled_for,
        p.name as parent_name,
        p.secondary_parent_name,
        p.phone as parent_phone
      FROM crm_custom_scheduled_messages m
      JOIN crm_parents p ON p.id = m.parent_id
      WHERE m.sent = false
        AND m.scheduled_for >= ($2::timestamptz AT TIME ZONE 'UTC')
        AND m.scheduled_for <= ($3::timestamptz AT TIME ZONE 'UTC')
        AND ($4::int IS NULL OR m.parent_id = $4::int)
        AND COALESCE(p.is_dead, false) = false
      ORDER BY m.scheduled_for ASC, m.id ASC
      LIMIT $1
    `,
    [limit, options.lowerBoundIso, options.upperBoundIso, options.parentId]
  );

  const stats: CustomMessageStats = {
    fetched: dueMessages.rows.length,
    sent: 0,
    skipped: 0,
    failed: 0,
    previewed: 0,
    preview: [],
  };

  for (const row of dueMessages.rows as CustomScheduledMessageRow[]) {
    const parentPhone = normalizeUsPhoneNumber(row.parent_phone);
    if (!parentPhone) {
      if (!options.dryRun && options.markSent) {
        await markCustomMessageSent(
          row.id,
          "auto-skipped: missing recipient phone number"
        );
      }
      stats.skipped += 1;
      continue;
    }

    const parentDisplay = toCombinedParentDisplayName(
      row.parent_name,
      row.secondary_parent_name
    );
    const scheduledForText = formatArizonaDateTime(normalizeUtcDate(row.scheduled_for));
    const rendered = normalizeTemplateOutput(
      renderTemplate(row.message_content, {
        parent_name: parentDisplay,
        scheduled_time: scheduledForText,
        coach_phone: getCoachPhoneNumber(),
      })
    );
    if (!rendered) {
      if (!options.dryRun && options.markSent) {
        await markCustomMessageSent(row.id, "auto-skipped: empty message content");
      }
      stats.skipped += 1;
      continue;
    }

    const destination = options.overrideTo || parentPhone;
    const body = stripSmsLinks(wrapMessage(rendered));

    if (options.dryRun) {
      stats.previewed += 1;
      if (stats.preview.length < 25) {
        stats.preview.push({
          id: row.id,
          dueAt: normalizeUtcDate(row.scheduled_for).toISOString(),
          to: destination,
        });
      }
      continue;
    }

    try {
      const smsResult = await sendSmsViaTwilio(destination, body);

      if (smsResult.ok) {
        const detail = `sms-sent:${smsResult.sid || "ok"}:${smsResult.status || "queued"}`;
        if (options.markSent) {
          await markCustomMessageSent(row.id, detail);
        }
        stats.sent += 1;
      } else {
        if (options.markSent) {
          await appendCustomMessageNote(
            row.id,
            `sms-failed:${clip(smsResult.error || "unknown", 300)}`
          );
        }
        stats.failed += 1;
      }
    } catch (error) {
      if (options.markSent) {
        const message =
          error instanceof Error ? error.message : "Unknown SMS send exception";
        await appendCustomMessageNote(row.id, `sms-exception:${clip(message, 300)}`);
      }
      stats.failed += 1;
    }
  }

  return stats;
}

async function processDueReminders(
  limit: number,
  options: ReminderProcessingOptions
): Promise<ReminderStats> {
  // The query below reads the session-extras tables.
  await ensureSessionExtrasTables();
  const defaultsMap = await getSessionReminderDefaultsMap();
  const dueReminders = await query(
    `SELECT
      r.id,
      r.parent_id,
      r.session_id,
      r.first_session_id,
      r.reminder_type,
      r.due_at,
      r.custom_message,
      p.name as parent_name,
      p.secondary_parent_name,
      p.phone as parent_phone,
      COALESCE(s.session_date, fs.session_date) as session_date,
      COALESCE(
        CASE
          WHEN r.session_id IS NOT NULL THEN (
            SELECT sp.player_id
            FROM crm_session_players sp
            WHERE sp.session_id = r.session_id
            ORDER BY sp.created_at ASC, sp.id ASC
            LIMIT 1
          )
          WHEN r.first_session_id IS NOT NULL THEN (
            SELECT fsp.player_id
            FROM crm_first_session_players fsp
            WHERE fsp.first_session_id = r.first_session_id
            ORDER BY fsp.created_at ASC, fsp.id ASC
            LIMIT 1
          )
          ELSE NULL
        END,
        s.player_id,
        fs.player_id
      ) as primary_crm_player_id,
      -- Players on this session belonging to THIS reminder's parent. Extras
      -- put other families on the same session, so an extra parent's text has
      -- to name their own kid. Falls back to the host roster when the parent
      -- has no player explicitly attached (older rows).
      COALESCE(
        NULLIF(
          CASE
            WHEN r.session_id IS NOT NULL THEN (
              SELECT ARRAY_AGG(mine.name ORDER BY mine.created_at)
              FROM (
                SELECT pl.name, pl.created_at
                FROM crm_session_players sp
                JOIN crm_players pl ON pl.id = sp.player_id
                WHERE sp.session_id = r.session_id AND pl.parent_id = r.parent_id
                UNION
                SELECT pl.name, pl.created_at
                FROM crm_session_extras x
                JOIN crm_players pl ON pl.id = x.player_id
                WHERE x.session_id = r.session_id AND pl.parent_id = r.parent_id
              ) mine
            )
            WHEN r.first_session_id IS NOT NULL THEN (
              SELECT ARRAY_AGG(mine.name ORDER BY mine.created_at)
              FROM (
                SELECT pl.name, pl.created_at
                FROM crm_first_session_players fsp
                JOIN crm_players pl ON pl.id = fsp.player_id
                WHERE fsp.first_session_id = r.first_session_id AND pl.parent_id = r.parent_id
                UNION
                SELECT pl.name, pl.created_at
                FROM crm_first_session_extras x
                JOIN crm_players pl ON pl.id = x.player_id
                WHERE x.first_session_id = r.first_session_id AND pl.parent_id = r.parent_id
              ) mine
            )
            ELSE NULL
          END,
          '{}'
        ),
        CASE
          WHEN r.session_id IS NOT NULL THEN (
            SELECT ARRAY_AGG(pl.name ORDER BY pl.created_at)
            FROM crm_session_players sp
            JOIN crm_players pl ON pl.id = sp.player_id
            WHERE sp.session_id = r.session_id
          )
          WHEN r.first_session_id IS NOT NULL THEN (
            SELECT ARRAY_AGG(pl.name ORDER BY pl.created_at)
            FROM crm_first_session_players fsp
            JOIN crm_players pl ON pl.id = fsp.player_id
            WHERE fsp.first_session_id = r.first_session_id
          )
          ELSE NULL
        END
      ) as player_names,
      -- Everyone on the session, host roster plus extras. The coach's text
      -- names the whole group.
      CASE
        WHEN r.session_id IS NOT NULL THEN (
          SELECT ARRAY_AGG(everyone.name ORDER BY everyone.created_at)
          FROM (
            SELECT pl.name, pl.created_at
            FROM crm_session_players sp
            JOIN crm_players pl ON pl.id = sp.player_id
            WHERE sp.session_id = r.session_id
            UNION
            SELECT pl.name, pl.created_at
            FROM crm_session_extras x
            JOIN crm_players pl ON pl.id = x.player_id
            WHERE x.session_id = r.session_id
          ) everyone
        )
        WHEN r.first_session_id IS NOT NULL THEN (
          SELECT ARRAY_AGG(everyone.name ORDER BY everyone.created_at)
          FROM (
            SELECT pl.name, pl.created_at
            FROM crm_first_session_players fsp
            JOIN crm_players pl ON pl.id = fsp.player_id
            WHERE fsp.first_session_id = r.first_session_id
            UNION
            SELECT pl.name, pl.created_at
            FROM crm_first_session_extras x
            JOIN crm_players pl ON pl.id = x.player_id
            WHERE x.first_session_id = r.first_session_id
          ) everyone
        )
        ELSE NULL
      END as roster_player_names,
      (
        SELECT st.phone FROM crm_staff st
        WHERE st.id = COALESCE(s.coach_id, fs.coach_id)
      ) as coach_phone,
      NULLIF(btrim(COALESCE(s.location, fs.location)), '') as location,
      (
        SELECT COUNT(*)::int
        FROM (
          SELECT fs2.id
          FROM crm_first_sessions fs2
          WHERE fs2.parent_id = r.parent_id
            AND COALESCE(fs2.cancelled, false) = false
            AND (fs2.status IS NULL OR fs2.status NOT IN ('cancelled', 'no_show'))
            AND fs2.session_date <= COALESCE(s.session_date, fs.session_date)
          UNION ALL
          SELECT s2.id
          FROM crm_sessions s2
          WHERE s2.parent_id = r.parent_id
            AND COALESCE(s2.cancelled, false) = false
            AND (s2.status IS NULL OR s2.status NOT IN ('cancelled', 'no_show'))
            AND s2.session_date <= COALESCE(s.session_date, fs.session_date)
        ) session_counts
      ) as total_sessions_through_current
    FROM crm_reminders r
    JOIN crm_parents p ON p.id = r.parent_id
    LEFT JOIN crm_sessions s ON s.id = r.session_id
    LEFT JOIN crm_first_sessions fs ON fs.id = r.first_session_id
    WHERE r.sent = false
      AND r.reminder_category = 'session_reminder'
      AND r.due_at >= ($2::timestamptz AT TIME ZONE 'UTC')
      AND r.due_at <= ($3::timestamptz AT TIME ZONE 'UTC')
      AND ($4::int IS NULL OR r.parent_id = $4::int)
      AND ($5::int IS NULL OR r.session_id = $5::int)
      AND ($6::int IS NULL OR r.first_session_id = $6::int)
      AND (
        COALESCE(array_length($7::text[], 1), 0) = 0
        OR r.reminder_type = ANY($7::text[])
      )
      AND r.reminder_type <> ALL($8::text[])
      AND COALESCE(p.is_dead, false) = false
      AND (
        r.session_id IS NULL
        OR (
          COALESCE(s.cancelled, false) = false
          AND (s.status IS NULL OR s.status NOT IN ('cancelled', 'no_show'))
        )
      )
      AND (
        r.first_session_id IS NULL
        OR (
          COALESCE(fs.cancelled, false) = false
          AND (fs.status IS NULL OR fs.status NOT IN ('cancelled', 'no_show'))
        )
      )
    ORDER BY r.due_at ASC, r.id ASC
    LIMIT $1`,
    [
      limit,
      options.lowerBoundIso,
      options.upperBoundIso,
      options.parentId,
      options.sessionId,
      options.firstSessionId,
      options.reminderTypes,
      RETIRED_SESSION_REMINDER_TYPES as unknown as string[],
    ]
  );

  const stats: ReminderStats = {
    fetched: dueReminders.rows.length,
    sent: 0,
    skipped: 0,
    failed: 0,
    previewed: 0,
    preview: [],
  };

  const rows = dueReminders.rows as DueReminderRow[];

  // Booked notices go out one text per parent. The first row for a parent
  // carries the whole group; the rest are closed once that text is sent.
  const bookedByParent = new Map<number, DueReminderRow[]>();
  for (const row of rows) {
    if (row.reminder_type !== SESSION_BOOKED_TYPE) continue;
    const group = bookedByParent.get(row.parent_id) ?? [];
    group.push(row);
    bookedByParent.set(row.parent_id, group);
  }
  const bookedLeadSent = new Set<number>();
  const bookedLeadSeen = new Set<number>();

  for (const row of rows) {
    let prepared: PreparedMessage | null;
    if (row.reminder_type === SESSION_BOOKED_TYPE) {
      if (bookedLeadSeen.has(row.parent_id)) {
        // Folded into the lead's text. If that text failed, leave this row
        // open so the next run retries the whole group together.
        if (bookedLeadSent.has(row.parent_id) && !options.dryRun && options.markSent) {
          await markReminderSent(row.id, "merged into booked notice");
        }
        stats.skipped += 1;
        continue;
      }
      bookedLeadSeen.add(row.parent_id);
      prepared = buildBookedMessage(bookedByParent.get(row.parent_id) ?? [row]);
      if (!prepared) bookedLeadSent.add(row.parent_id);
    } else {
      prepared = await buildMessage(row, defaultsMap);
    }

    if (!prepared) {
      if (!options.dryRun && options.markSent) {
        await markReminderSent(
          row.id,
          "auto-skipped: missing recipient phone or unsupported type"
        );
      }
      stats.skipped += 1;
      continue;
    }

    const destination = options.overrideTo || prepared.to;

    if (options.dryRun) {
      stats.previewed += 1;
      if (stats.preview.length < 25) {
        stats.preview.push({
          id: row.id,
          reminderType: row.reminder_type,
          dueAt: normalizeUtcDate(row.due_at).toISOString(),
          to: destination,
        });
      }
      continue;
    }

    try {
      const smsResult = await sendSmsViaTwilio(
        destination,
        stripSmsLinks(prepared.body)
      );

      if (smsResult.ok) {
        if (options.markSent) {
          await markReminderSent(
            row.id,
            `sms-sent:${smsResult.sid || "ok"}:${smsResult.status || "queued"}`
          );
        }
        if (row.reminder_type === SESSION_BOOKED_TYPE) bookedLeadSent.add(row.parent_id);
        stats.sent += 1;
      } else {
        if (options.markSent) {
          await appendReminderNote(
            row.id,
            `sms-failed:${clip(smsResult.error || "unknown", 300)}`
          );
        }
        stats.failed += 1;
      }
    } catch (error) {
      if (options.markSent) {
        const message =
          error instanceof Error ? error.message : "Unknown SMS send exception";
        await appendReminderNote(row.id, `sms-exception:${clip(message, 300)}`);
      }
      stats.failed += 1;
    }
  }

  return stats;
}

export async function POST(request: Request) {
  try {
    await ensureAutoRemindersSchema();
    const cronHeader = request.headers.get("x-vercel-cron");
    const authHeader = request.headers.get("authorization");
    const url = new URL(request.url);

    const isVercelCron = cronHeader === "1";
    const isManualWithSecret = authHeader === `Bearer ${process.env.CRON_SECRET}`;

    if (!isVercelCron && !isManualWithSecret) {
      return new Response("Unauthorized", { status: 401 });
    }

    const testMode = url.searchParams.get("test_mode") === "1";
    if (testMode && !isManualWithSecret) {
      return new Response("Unauthorized test mode", { status: 401 });
    }

    const batchSize = parsePositiveInt(
      url.searchParams.get("batch_size"),
      parsePositiveInt(process.env.SMS_REMINDER_BATCH_SIZE ?? null, 60, 1, 200),
      1,
      200
    );

    const windowMinutes = parsePositiveInt(
      url.searchParams.get("window_minutes"),
      parsePositiveInt(process.env.SMS_REMINDER_WINDOW_MINUTES ?? null, 15, 1, 120),
      1,
      120
    );

    const lookaheadMinutes = parsePositiveInt(
      url.searchParams.get("lookahead_minutes"),
      testMode ? 180 : 0,
      0,
      30 * 24 * 60
    );

    const dryRunParam = url.searchParams.get("dry_run");
    const dryRun = dryRunParam === null ? testMode : dryRunParam === "1";

    const markSentParam = url.searchParams.get("mark_sent");
    const markSent = dryRun
      ? false
      : markSentParam === null
        ? !testMode
        : markSentParam === "1";

    const overrideTo = testMode
      ? normalizeUsPhoneNumber(
          url.searchParams.get("test_to") || process.env.COACH_PHONE_NUMBER || "7206122979"
        )
      : null;

    const parentId = parseOptionalInt(url.searchParams.get("parent_id"));
    const sessionId = parseOptionalInt(url.searchParams.get("session_id"));
    const firstSessionId = parseOptionalInt(url.searchParams.get("first_session_id"));
    const reminderTypes = parseReminderTypes(url.searchParams.get("types"));
    const includeCustomMessagesParam = url.searchParams.get(
      "include_custom_messages"
    );
    const includeCustomMessages =
      includeCustomMessagesParam === null
        ? true
        : includeCustomMessagesParam === "1";
    const groupSessionId = parseOptionalInt(url.searchParams.get("group_session_id"));
    // Group reminders are skipped when the run is narrowed to one private
    // parent/session/type, so debugging those never texts group families.
    const includeGroupSessions =
      url.searchParams.get("include_group_sessions") !== "0" &&
      parentId === null &&
      sessionId === null &&
      firstSessionId === null &&
      reminderTypes.length === 0;

    if (testMode && !overrideTo) {
      return errorResponse("Invalid test_to phone number", 400);
    }

    const now = new Date();
    const lowerBoundIso = testMode
      ? now.toISOString()
      : new Date(now.getTime() - windowMinutes * 60 * 1000).toISOString();
    const upperBoundIso = testMode
      ? new Date(now.getTime() + lookaheadMinutes * 60 * 1000).toISOString()
      : now.toISOString();

    const stats = await processDueReminders(batchSize, {
      lowerBoundIso,
      upperBoundIso,
      dryRun,
      markSent,
      overrideTo,
      parentId,
      sessionId,
      firstSessionId,
      reminderTypes,
    });
    const customMessageStats = includeCustomMessages
      ? await processDueCustomMessages(batchSize, {
          lowerBoundIso,
          upperBoundIso,
          dryRun,
          markSent,
          overrideTo,
          parentId,
          sessionId,
          firstSessionId,
          reminderTypes,
        })
      : null;
    // Isolated so a group-side failure can't hide what the private run sent.
    const groupSessionStats = includeGroupSessions
      ? await processGroupSessionReminders({
          dryRun,
          markSent,
          overrideTo,
          lookaheadMinutes,
          groupSessionId,
        }).catch((error) => {
          console.error("Error sending group session reminders:", error);
          return { error: error instanceof Error ? error.message : "unknown" };
        })
      : null;

    return jsonResponse({
      success: true,
      timestamp: new Date().toISOString(),
      arizonaNow: formatInTimeZone(new Date(), "America/Phoenix", "yyyy-MM-dd HH:mm:ss zzz"),
      batchSize,
      windowMinutes,
      lookaheadMinutes,
      lowerBoundIso,
      upperBoundIso,
      testMode,
      dryRun,
      markSent,
      overrideTo,
      parentId,
      sessionId,
      firstSessionId,
      reminderTypes,
      includeCustomMessages,
      stats,
      customMessageStats,
      groupSessionStats,
    });
  } catch (error) {
    console.error("Error in send reminders cron:", error);
    return errorResponse("Failed to send reminders");
  }
}

export async function GET(request: Request) {
  const cronHeader = request.headers.get("x-vercel-cron");
  const authHeader = request.headers.get("authorization");
  const isManualWithSecret = authHeader === `Bearer ${process.env.CRON_SECRET}`;

  if (cronHeader === "1" || isManualWithSecret) {
    const headers = new Headers();
    if (cronHeader === "1") {
      headers.set("x-vercel-cron", "1");
    }
    if (isManualWithSecret && authHeader) {
      headers.set("authorization", authHeader);
    }

    const cronRequest = new Request(request.url, {
      method: "POST",
      headers,
    });
    return POST(cronRequest);
  }

  const url = new URL(request.url);
  const secret = url.searchParams.get("secret");

  if (secret !== process.env.CRON_SECRET) {
    return new Response("Unauthorized - add ?secret=YOUR_CRON_SECRET to test", {
      status: 401,
    });
  }

  const mockRequest = new Request(request.url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.CRON_SECRET}`,
    },
  });

  return POST(mockRequest);
}
