import { NextRequest } from 'next/server';
import { query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import {
  asWorthValue,
  ensureKpiSchema,
  normalizeInstagramUsername,
  parseId,
  resolveRange,
} from '@/lib/kpi-db';

export const dynamic = 'force-dynamic';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

interface LeadRow {
  id: number;
  ad_id: number;
  ad_name: string;
  media_type: string;
  keyword_id: number | null;
  keyword: string | null;
  instagram_username: string;
  used_at: string;
  responded: boolean;
  worth_it: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

function mapLead(row: LeadRow) {
  return {
    id: Number(row.id),
    ad_id: Number(row.ad_id),
    ad_name: row.ad_name,
    media_type: row.media_type,
    keyword_id: row.keyword_id == null ? null : Number(row.keyword_id),
    keyword: row.keyword,
    instagram_username: row.instagram_username,
    used_at: row.used_at,
    responded: Boolean(row.responded),
    worth_it: row.worth_it,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function parseTimestamp(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export async function GET(request: NextRequest) {
  try {
    await ensureKpiSchema();

    const params = request.nextUrl.searchParams;
    const range = resolveRange(params.get('from'), params.get('to'));
    const adId = parseId(params.get('ad_id'));
    const keywordId = parseId(params.get('keyword_id'));
    const respondedParam = params.get('responded');

    const limitRaw = Number(params.get('limit') ?? DEFAULT_LIMIT);
    const offsetRaw = Number(params.get('offset') ?? 0);
    const limit = Number.isFinite(limitRaw)
      ? Math.max(1, Math.min(MAX_LIMIT, Math.trunc(limitRaw)))
      : DEFAULT_LIMIT;
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0;

    const conditions = ['l.used_at >= $1::timestamptz', 'l.used_at < $2::timestamptz'];
    const values: unknown[] = [range.startIso, range.endIso];
    let index = 3;

    if (adId) {
      conditions.push(`l.ad_id = $${index++}`);
      values.push(adId);
    }
    if (keywordId) {
      conditions.push(`l.keyword_id = $${index++}`);
      values.push(keywordId);
    }
    if (respondedParam === 'true' || respondedParam === 'false') {
      conditions.push(`l.responded = $${index++}`);
      values.push(respondedParam === 'true');
    }

    const where = conditions.join(' AND ');

    const [leadsResult, countResult] = await Promise.all([
      query(
        `
          SELECT
            l.id,
            l.ad_id,
            a.name AS ad_name,
            a.media_type,
            l.keyword_id,
            k.keyword,
            l.instagram_username,
            l.used_at,
            l.responded,
            l.worth_it,
            l.notes,
            l.created_at,
            l.updated_at
          FROM crm_kpi_leads l
          JOIN crm_kpi_ads a ON a.id = l.ad_id
          LEFT JOIN crm_kpi_ad_keywords k ON k.id = l.keyword_id
          WHERE ${where}
          ORDER BY l.used_at DESC, l.id DESC
          LIMIT $${index++}
          OFFSET $${index}
        `,
        [...values, limit, offset]
      ),
      query(
        `
          SELECT COUNT(*)::int AS total_count
          FROM crm_kpi_leads l
          WHERE ${where}
        `,
        values
      ),
    ]);

    return jsonResponse({
      range: { from: range.from, to: range.to },
      leads: (leadsResult.rows as LeadRow[]).map(mapLead),
      total_count: Number(countResult.rows[0]?.total_count ?? 0),
      limit,
      offset,
    });
  } catch (error) {
    console.error('Error fetching KPI leads:', error);
    return errorResponse('Failed to fetch leads');
  }
}

export async function POST(request: NextRequest) {
  try {
    await ensureKpiSchema();

    const body = await request.json();
    const adId = parseId(body.ad_id);
    const keywordId = body.keyword_id == null || body.keyword_id === '' ? null : parseId(body.keyword_id);
    const username = normalizeInstagramUsername(body.instagram_username);
    const usedAt = parseTimestamp(body.used_at) ?? new Date().toISOString();
    const responded = Boolean(body.responded);
    const worthIt = body.worth_it == null || body.worth_it === '' ? null : asWorthValue(body.worth_it);
    const notes = body.notes == null ? null : String(body.notes).trim() || null;

    if (!adId) return errorResponse('Ad is required', 400);
    if (!username) return errorResponse('Instagram username is required', 400);
    if (body.worth_it != null && body.worth_it !== '' && worthIt === null) {
      return errorResponse('Worth it must be yes, no, or maybe', 400);
    }

    // The keyword has to belong to the ad, otherwise a lead would be counted
    // against an ad it never came from.
    if (keywordId) {
      const keywordCheck = await query(
        `SELECT id FROM crm_kpi_ad_keywords WHERE id = $1 AND ad_id = $2`,
        [keywordId, adId]
      );
      if (keywordCheck.rows.length === 0) {
        return errorResponse('Keyword does not belong to that ad', 400);
      }
    }

    const result = await query(
      `
        INSERT INTO crm_kpi_leads (
          ad_id, keyword_id, instagram_username, used_at, responded, worth_it, notes
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id
      `,
      [adId, keywordId, username, usedAt, responded, worthIt, notes]
    );

    return jsonResponse({ id: Number(result.rows[0].id) }, 201);
  } catch (error) {
    console.error('Error creating KPI lead:', error);
    return errorResponse('Failed to create lead');
  }
}
