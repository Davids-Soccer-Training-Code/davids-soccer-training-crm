import { query } from '@/lib/db';
import { parseDateAsArizona } from '@/lib/timezone';

/**
 * KPI tracking for Instagram ads.
 *
 * An ad is one post: a photo can carry several keywords, a video carries one
 * (Instagram only lets a Reel auto-reply on a single trigger word). Every
 * person who DMs a keyword becomes a lead row, so "how many people used that
 * keyword" is just a COUNT over crm_kpi_leads.
 */

export const KPI_MEDIA_TYPES = ['photo', 'video'] as const;
export type KpiMediaType = (typeof KPI_MEDIA_TYPES)[number];

export const KPI_WORTH_VALUES = ['yes', 'no', 'maybe'] as const;
export type KpiWorthValue = (typeof KPI_WORTH_VALUES)[number];

let schemaReadyPromise: Promise<void> | null = null;

export async function ensureKpiSchema() {
  if (schemaReadyPromise) return schemaReadyPromise;

  schemaReadyPromise = (async () => {
    await query(`
      CREATE TABLE IF NOT EXISTS crm_kpi_ads (
        id BIGSERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        media_type TEXT NOT NULL CHECK (media_type IN ('photo', 'video')),
        platform TEXT NOT NULL DEFAULT 'instagram',
        started_on DATE NOT NULL,
        ended_on DATE,
        post_url TEXT,
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS crm_kpi_ad_keywords (
        id BIGSERIAL PRIMARY KEY,
        ad_id BIGINT NOT NULL REFERENCES crm_kpi_ads(id) ON DELETE CASCADE,
        keyword TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await query(`
      CREATE TABLE IF NOT EXISTS crm_kpi_leads (
        id BIGSERIAL PRIMARY KEY,
        ad_id BIGINT NOT NULL REFERENCES crm_kpi_ads(id) ON DELETE CASCADE,
        keyword_id BIGINT REFERENCES crm_kpi_ad_keywords(id) ON DELETE SET NULL,
        instagram_username TEXT NOT NULL,
        used_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        responded BOOLEAN NOT NULL DEFAULT FALSE,
        worth_it TEXT CHECK (worth_it IN ('yes', 'no', 'maybe')),
        notes TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    await query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_crm_kpi_ad_keywords_unique
      ON crm_kpi_ad_keywords (ad_id, lower(keyword))
    `);

    await query(`
      CREATE INDEX IF NOT EXISTS idx_crm_kpi_leads_ad
      ON crm_kpi_leads (ad_id, used_at DESC)
    `);

    await query(`
      CREATE INDEX IF NOT EXISTS idx_crm_kpi_leads_keyword
      ON crm_kpi_leads (keyword_id)
    `);

    await query(`
      CREATE INDEX IF NOT EXISTS idx_crm_kpi_leads_used_at
      ON crm_kpi_leads (used_at DESC)
    `);
  })().catch((error) => {
    schemaReadyPromise = null;
    throw error;
  });

  return schemaReadyPromise;
}

export function isValidDateString(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime());
}

export function parseId(rawId: string | null | undefined): number | null {
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) return null;
  return id;
}

/**
 * Date-range filters arrive as Arizona calendar days (YYYY-MM-DD) but leads are
 * stored as TIMESTAMPTZ, so the range becomes [from 00:00 AZ, to+1 00:00 AZ).
 */
export interface KpiRange {
  from: string;
  to: string;
  startIso: string;
  endIso: string;
}

export function resolveRange(
  fromParam: string | null,
  toParam: string | null
): KpiRange {
  const to = toParam && isValidDateString(toParam) ? toParam : todayInArizona();
  const from =
    fromParam && isValidDateString(fromParam) ? fromParam : shiftDays(to, -29);

  const [start, end] = from <= to ? [from, to] : [to, from];

  return {
    from: start,
    to: end,
    startIso: parseDateAsArizona(start),
    endIso: parseDateAsArizona(shiftDays(end, 1)),
  };
}

export function todayInArizona(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Phoenix',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function shiftDays(dateString: string, days: number): string {
  const base = new Date(`${dateString}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

export function normalizeKeywords(raw: unknown, mediaType: KpiMediaType): string[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/[\n,]/)
      : [];

  const seen = new Set<string>();
  const keywords: string[] = [];

  for (const entry of list) {
    const keyword = String(entry ?? '').trim();
    if (!keyword) continue;
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
  }

  return mediaType === 'video' ? keywords.slice(0, 1) : keywords;
}

export function asMediaType(value: unknown): KpiMediaType | null {
  const raw = String(value ?? '').trim().toLowerCase();
  return (KPI_MEDIA_TYPES as readonly string[]).includes(raw)
    ? (raw as KpiMediaType)
    : null;
}

export function asWorthValue(value: unknown): KpiWorthValue | null {
  const raw = String(value ?? '').trim().toLowerCase();
  return (KPI_WORTH_VALUES as readonly string[]).includes(raw)
    ? (raw as KpiWorthValue)
    : null;
}

/** Instagram handles are stored bare: no leading @, no spaces, lowercased. */
export function normalizeInstagramUsername(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/^@+/, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}
