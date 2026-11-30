import { NextRequest } from 'next/server';
import { getClient, query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import {
  asMediaType,
  ensureKpiSchema,
  isValidDateString,
  normalizeKeywords,
  resolveRange,
} from '@/lib/kpi-db';

export const dynamic = 'force-dynamic';

interface AdRow {
  id: number;
  name: string;
  media_type: string;
  platform: string;
  started_on: string;
  ended_on: string | null;
  post_url: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  keywords: Array<{ id: number; keyword: string }> | null;
  total_leads: number;
  range_leads: number;
  range_responded: number;
}

function mapAd(row: AdRow) {
  return {
    id: Number(row.id),
    name: row.name,
    media_type: row.media_type,
    platform: row.platform,
    started_on: String(row.started_on).slice(0, 10),
    ended_on: row.ended_on ? String(row.ended_on).slice(0, 10) : null,
    post_url: row.post_url,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
    keywords: (row.keywords ?? []).map((keyword) => ({
      id: Number(keyword.id),
      keyword: keyword.keyword,
    })),
    total_leads: Number(row.total_leads ?? 0),
    range_leads: Number(row.range_leads ?? 0),
    range_responded: Number(row.range_responded ?? 0),
  };
}

export async function GET(request: NextRequest) {
  try {
    await ensureKpiSchema();

    const params = request.nextUrl.searchParams;
    const range = resolveRange(params.get('from'), params.get('to'));

    const result = await query(
      `
        SELECT
          a.id,
          a.name,
          a.media_type,
          a.platform,
          a.started_on::text AS started_on,
          a.ended_on::text AS ended_on,
          a.post_url,
          a.notes,
          a.created_at,
          a.updated_at,
          COALESCE(k.keywords, '[]'::json) AS keywords,
          COALESCE(l.total_leads, 0)::int AS total_leads,
          COALESCE(l.range_leads, 0)::int AS range_leads,
          COALESCE(l.range_responded, 0)::int AS range_responded
        FROM crm_kpi_ads a
        LEFT JOIN (
          SELECT
            ad_id,
            json_agg(json_build_object('id', id, 'keyword', keyword) ORDER BY keyword) AS keywords
          FROM crm_kpi_ad_keywords
          GROUP BY ad_id
        ) k ON k.ad_id = a.id
        LEFT JOIN (
          SELECT
            ad_id,
            COUNT(*) AS total_leads,
            COUNT(*) FILTER (WHERE used_at >= $1::timestamptz AND used_at < $2::timestamptz) AS range_leads,
            COUNT(*) FILTER (
              WHERE used_at >= $1::timestamptz
                AND used_at < $2::timestamptz
                AND responded
            ) AS range_responded
          FROM crm_kpi_leads
          GROUP BY ad_id
        ) l ON l.ad_id = a.id
        ORDER BY a.started_on DESC, a.id DESC
      `,
      [range.startIso, range.endIso]
    );

    return jsonResponse({
      range: { from: range.from, to: range.to },
      ads: (result.rows as AdRow[]).map(mapAd),
    });
  } catch (error) {
    console.error('Error fetching KPI ads:', error);
    return errorResponse('Failed to fetch ads');
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureKpiSchema();

    const body = await request.json();
    const name = String(body.name ?? '').trim();
    const mediaType = asMediaType(body.media_type);
    const startedOn = String(body.started_on ?? '');
    const endedOn = body.ended_on == null || body.ended_on === '' ? null : String(body.ended_on);
    const platform = String(body.platform ?? 'instagram').trim() || 'instagram';
    const postUrl = body.post_url == null ? null : String(body.post_url).trim() || null;
    const notes = body.notes == null ? null : String(body.notes).trim() || null;

    if (!name) return errorResponse('Ad name is required', 400);
    if (!mediaType) return errorResponse('Media type must be photo or video', 400);
    if (!isValidDateString(startedOn)) return errorResponse('Start date is required', 400);
    if (endedOn !== null && !isValidDateString(endedOn)) {
      return errorResponse('Invalid end date', 400);
    }
    if (endedOn !== null && endedOn < startedOn) {
      return errorResponse('End date cannot be before the start date', 400);
    }

    const keywords = normalizeKeywords(body.keywords, mediaType);
    if (keywords.length === 0) {
      return errorResponse('At least one keyword is required', 400);
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');

      const adResult = await client.query(
        `
          INSERT INTO crm_kpi_ads (name, media_type, platform, started_on, ended_on, post_url, notes)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id
        `,
        [name, mediaType, platform, startedOn, endedOn, postUrl, notes]
      );

      const adId = Number(adResult.rows[0].id);

      for (const keyword of keywords) {
        await client.query(
          `INSERT INTO crm_kpi_ad_keywords (ad_id, keyword) VALUES ($1, $2)`,
          [adId, keyword]
        );
      }

      await client.query('COMMIT');
      return jsonResponse({ id: adId }, 201);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Error creating KPI ad:', error);
    return errorResponse('Failed to create ad');
  }
}
