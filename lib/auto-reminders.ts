import { query } from "@/lib/db";
import {
  RETIRED_SESSION_REMINDER_TYPES,
  SESSION_REMINDER_TYPES,
} from "@/lib/reminders";

export interface ReminderDefaultRow {
  reminder_type: string;
  message_template: string;
  is_active: boolean;
  updated_at: string;
}

export interface CustomMessageTemplateRow {
  id: number;
  name: string;
  message_template: string;
  created_at: string;
  updated_at: string;
}

export interface PlaceholderValidationResult {
  ok: boolean;
  expected: string[];
  found: string[];
  missing: string[];
  extra: string[];
}

export const SESSION_REMINDER_TYPE_LABELS: Record<string, string> = {
  session_48h: "48 hours before session",
  session_24h: "24 hours before session",
  session_6h: "6 hours before session",
  session_start: "At session start (parent)",
  coach_session_24h: "24 hours before session (coach)",
  coach_session_6h: "6 hours before session (coach)",
  coach_session_start: "At session start (coach)",
  parent_session_plus_120m: "180 minutes after end (parent)",
};

const LEGACY_SESSION_START_TEMPLATE = [
  "Session time for {{player_name}}.",
  "Profile: {{profile_url}}",
  "Session Plan: {{session_plan_url}}",
  "{{first_session_note}}",
].join("\n");

const LEGACY_PARENT_SESSION_PLUS_120M_TEMPLATE = [
  "Thank you for training with David today, {{parent_name}}.",
  "Today's feedback: {{notes_summary}}",
  "Profile: {{profile_url}}",
  "Feedback: {{feedback_url}}",
  "Tests: {{tests_url}}",
].join("\n");

const PREVIOUS_COACH_SESSION_START_TEMPLATE =
  "Coach reminder: {{player_name}} with {{parent_name}} starts now ({{session_time}}). Get photos, videos, and sports drink ready.";

const PREVIOUS_PARENT_SESSION_PLUS_120M_TEMPLATE =
  "Thank you for training with David today, {{parent_name}}. When you're ready, reach out to schedule your next sessions.";

// {{session_time}} renders as "Thu, Dec 18 at 4:30 PM". Parent texts get the
// parent's and kids' first names; coach texts get full names.
export const SESSION_REMINDER_DEFAULT_TEMPLATES: Record<string, string> = {
  session_48h: [
    "👋 Hi {{parent_name}}! Quick heads up: {{player_name}} has training in 2 days, on {{session_time}}.",
    "We're looking forward to it! ⚽",
  ].join("\n"),
  session_24h: [
    "⚽ Tomorrow's the day! {{player_name}} trains {{session_time}}.",
    "📍 {{location}}",
    "💧 Don't forget a water bottle and cleats!",
  ].join("\n"),
  session_6h: [
    "⏰ Almost time, {{parent_name}}! {{player_name}}'s session is today, {{session_time}}.",
    "📍 {{location}}",
    "See you soon! 🙌",
  ].join("\n"),
  session_start: "🟢 It's go time! {{player_name}}'s session is starting now. Have fun out there! ⚽🔥",
  parent_session_plus_120m: [
    "🙏 Thanks for training with us today, {{parent_name}}! We loved having {{player_name}} out there. ⚽",
    "⭐ If you have a minute, a quick Google review means the world to us: https://g.page/r/CbrmGhQt_77aEAI/review",
    "📅 Ready for the next one? Just reach out and we'll get it booked!",
  ].join("\n"),
  // Coach texts keep their line breaks. All three push the same thing: come
  // away with photos and video, because that's what families see in the app.
  coach_session_24h: [
    "⚽ Tomorrow: {{player_name}} ({{parent_name}}), {{session_time}}",
    "📍 {{location}}",
    "📸 Heads up: we need photos + video from this one. Think about which drills you'll film.",
  ].join("\n"),
  coach_session_6h: [
    "⏰ In 6 hours: {{player_name}} ({{parent_name}}), {{session_time}}",
    "📍 {{location}}",
    "🔋 Charge your phone and clear some space. 📸🎥 Photos + video today!",
  ].join("\n"),
  coach_session_start: [
    "🚨 Starting now: {{player_name}} ({{parent_name}}) ⚽",
    "🎥 Get VIDEO + 📸 PHOTOS: a few action shots and a clip of every drill. Families love seeing them!",
  ].join("\n"),
};

// Earlier built-in copy. A settings row still holding one of these was never
// edited by hand, so it's upgraded to the current default on the next run.
const LEGACY_DEFAULT_TEMPLATES: Record<string, string[]> = {
  session_48h: ["48-hour reminder for {{player_name}}: session at {{session_time}}."],
  session_24h: [
    "24-hour reminder for {{player_name}}: session at {{session_time}}.",
    "24-hour reminder for {{player_name}}: session at {{session_time}}.\n📍 {{location}}",
  ],
  session_6h: [
    "6-hour reminder for {{player_name}}: session at {{session_time}}.",
    "6-hour reminder for {{player_name}}: session at {{session_time}}.\n📍 {{location}}",
  ],
  session_start: [
    LEGACY_SESSION_START_TEMPLATE,
    "Session time reminder for {{player_name}}: session starts now at {{session_time}}.",
  ],
  coach_session_start: [PREVIOUS_COACH_SESSION_START_TEMPLATE],
  parent_session_plus_120m: [
    LEGACY_PARENT_SESSION_PLUS_120M_TEMPLATE,
    PREVIOUS_PARENT_SESSION_PLUS_120M_TEMPLATE,
    "Thank you for training with David today, {{parent_name}}. Feel free to reach out to schedule again. If you have a minute, please leave a review: https://g.page/r/CbrmGhQt_77aEAI/review",
  ],
};

function uniqueSorted(values: string[]): string[] {
  return Array.from(new Set(values)).sort((a, b) => a.localeCompare(b));
}

export function extractTemplatePlaceholders(template: string): string[] {
  const matches = template.match(/\{\{\s*(\w+)\s*\}\}/g) || [];
  const names = matches.map((match) =>
    match.replace(/\{\{\s*|\s*\}\}/g, "").trim()
  );
  return uniqueSorted(names.filter(Boolean));
}

export function getLockedPlaceholdersForReminderType(
  reminderType: string
): string[] {
  const baseTemplate = SESSION_REMINDER_DEFAULT_TEMPLATES[reminderType] || "";
  return extractTemplatePlaceholders(baseTemplate);
}

export function validateLockedPlaceholders(
  reminderType: string,
  candidateTemplate: string
): PlaceholderValidationResult {
  const expected = getLockedPlaceholdersForReminderType(reminderType);
  const found = extractTemplatePlaceholders(candidateTemplate);
  const expectedSet = new Set(expected);
  const foundSet = new Set(found);

  const missing = expected.filter((name) => !foundSet.has(name));
  const extra = found.filter((name) => !expectedSet.has(name));

  return {
    ok: missing.length === 0 && extra.length === 0,
    expected,
    found,
    missing,
    extra,
  };
}

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureAutoRemindersSchema() {
  if (schemaReadyPromise) return schemaReadyPromise;

  schemaReadyPromise = (async () => {
    await query(`
      CREATE TABLE IF NOT EXISTS crm_reminder_defaults (
        reminder_type TEXT PRIMARY KEY,
        message_template TEXT NOT NULL,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await query(`
      ALTER TABLE crm_reminders
      ADD COLUMN IF NOT EXISTS custom_message TEXT
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS crm_custom_message_templates (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        message_template TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS crm_custom_scheduled_messages (
        id BIGSERIAL PRIMARY KEY,
        parent_id BIGINT NOT NULL REFERENCES crm_parents(id) ON DELETE CASCADE,
        title TEXT,
        message_content TEXT NOT NULL,
        scheduled_for TIMESTAMP NOT NULL,
        sent BOOLEAN NOT NULL DEFAULT FALSE,
        sent_at TIMESTAMPTZ,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await query(`
      CREATE INDEX IF NOT EXISTS idx_crm_custom_scheduled_messages_due
      ON crm_custom_scheduled_messages (sent, scheduled_for)
    `);

    await query(`
      CREATE INDEX IF NOT EXISTS idx_crm_custom_scheduled_messages_parent
      ON crm_custom_scheduled_messages (parent_id, sent, scheduled_for)
    `);

    for (const reminderType of SESSION_REMINDER_TYPES) {
      const defaultTemplate =
        SESSION_REMINDER_DEFAULT_TEMPLATES[reminderType] ??
        `${reminderType} reminder: {{session_time}}`;
      const legacyTemplates = LEGACY_DEFAULT_TEMPLATES[reminderType];

      if (legacyTemplates) {
        await query(
          `
            INSERT INTO crm_reminder_defaults (reminder_type, message_template)
            VALUES ($1, $2)
            ON CONFLICT (reminder_type) DO UPDATE
            SET message_template = EXCLUDED.message_template,
                updated_at = CURRENT_TIMESTAMP
            WHERE crm_reminder_defaults.message_template = ANY($3::text[])
          `,
          [reminderType, defaultTemplate, legacyTemplates]
        );
        continue;
      }

      await query(
        `
          INSERT INTO crm_reminder_defaults (reminder_type, message_template)
          VALUES ($1, $2)
          ON CONFLICT (reminder_type) DO NOTHING
        `,
        [reminderType, defaultTemplate]
      );
    }

    // Drop templates for reminder types we no longer schedule so they can't be
    // rendered for leftover rows or shown on the settings page.
    await query(
      `DELETE FROM crm_reminder_defaults WHERE reminder_type = ANY($1::text[])`,
      [RETIRED_SESSION_REMINDER_TYPES as unknown as string[]]
    );
  })().catch((error) => {
    schemaReadyPromise = null;
    throw error;
  });

  return schemaReadyPromise;
}

export async function getSessionReminderDefaults(): Promise<ReminderDefaultRow[]> {
  await ensureAutoRemindersSchema();
  const result = await query(
    `
      SELECT reminder_type, message_template, is_active, updated_at
      FROM crm_reminder_defaults
      WHERE reminder_type = ANY($1::text[])
      ORDER BY reminder_type ASC
    `,
    [SESSION_REMINDER_TYPES]
  );

  return result.rows as ReminderDefaultRow[];
}

export async function getSessionReminderDefaultsMap(): Promise<
  Record<string, ReminderDefaultRow>
> {
  const rows = await getSessionReminderDefaults();
  return rows.reduce<Record<string, ReminderDefaultRow>>((acc, row) => {
    acc[row.reminder_type] = row;
    return acc;
  }, {});
}
