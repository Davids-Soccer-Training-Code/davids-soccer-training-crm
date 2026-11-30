import { NextRequest } from 'next/server';
import { query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import { ensureKpiSchema, parseId, resolveRange } from '@/lib/kpi-db';

export const dynamic = 'force-dynamic';

/**
 * Everything the KPI report needs for one date range: overall totals, a row per
 * ad, and a row per keyword. Leads are counted by when the person used the
 * keyword (used_at), not by when the ad started, so an old ad still shows the
 * leads it pulled in this week.
 */

interface AdReportRow {
  ad_id: number;
  name: string;
  media_type: string;
  platform: string;
  started_on: string;
  ended_on: string | null;
  post_url: string | null;
  keyword_count: number;
  leads: number;
  responded: number;
  worth_yes: number;
  worth_no: number;
  worth_maybe: number;
  first_lead_at: string | null;
  last_lead_at: string | null;
}

interface KeywordReportRow extends Omit<AdReportRow, 'keyword_count' | 'ad_id'> {
  ad_id: number;
  keyword_id: number | null;
  keyword: string | null;
}

function rate(part: number, whole: number): number {
  if (whole <= 0) return 0;
  return Math.round((part / whole) * 1000) / 10;
}

export async function GET(request: NextRequest) {
  try {
    await ensureKpiSchema();

    const params = request.nextUrl.searchParams;
    const range = resolveRange(params.get('from'), params.get('to'));
    const adId = parseId(params.get('ad_id'));

    const adFilter = adId ? 'AND a.id = $3' : '';
    const values: unknown[] = adId
      ? [range.startIso, range.endIso, adId]
      : [range.startIso, range.endIso];

    const [totalsResult, adsResult, keywordsResult] = await Promise.all([
      query(
        `
          SELECT
            COUNT(l.id)::int AS leads,
            COUNT(l.id) FILTER (WHERE l.responded)::int AS responded,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'yes')::int AS worth_yes,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'no')::int AS worth_no,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'maybe')::int AS worth_maybe,
            COUNT(DISTINCT l.instagram_username)::int AS unique_people,
            COUNT(DISTINCT l.ad_id)::int AS ads_with_leads
          FROM crm_kpi_leads l
          JOIN crm_kpi_ads a ON a.id = l.ad_id
          WHERE l.used_at >= $1::timestamptz
            AND l.used_at < $2::timestamptz
            ${adFilter}
        `,
        values
      ),
      query(
        `
          SELECT
            a.id AS ad_id,
            a.name,
            a.media_type,
            a.platform,
            a.started_on::text AS started_on,
            a.ended_on::text AS ended_on,
            a.post_url,
            (SELECT COUNT(*)::int FROM crm_kpi_ad_keywords k WHERE k.ad_id = a.id) AS keyword_count,
            COUNT(l.id)::int AS leads,
            COUNT(l.id) FILTER (WHERE l.responded)::int AS responded,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'yes')::int AS worth_yes,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'no')::int AS worth_no,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'maybe')::int AS worth_maybe,
            MIN(l.used_at) AS first_lead_at,
            MAX(l.used_at) AS last_lead_at
          FROM crm_kpi_ads a
          LEFT JOIN crm_kpi_leads l
            ON l.ad_id = a.id
           AND l.used_at >= $1::timestamptz
           AND l.used_at < $2::timestamptz
          WHERE TRUE ${adFilter}
          GROUP BY a.id
          ORDER BY leads DESC, a.started_on DESC, a.id DESC
        `,
        values
      ),
      query(
        `
          SELECT
            a.id AS ad_id,
            a.name,
            a.media_type,
            a.platform,
            a.started_on::text AS started_on,
            a.ended_on::text AS ended_on,
            a.post_url,
            k.id AS keyword_id,
            k.keyword,
            COUNT(l.id)::int AS leads,
            COUNT(l.id) FILTER (WHERE l.responded)::int AS responded,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'yes')::int AS worth_yes,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'no')::int AS worth_no,
            COUNT(l.id) FILTER (WHERE l.worth_it = 'maybe')::int AS worth_maybe,
            MIN(l.used_at) AS first_lead_at,
            MAX(l.used_at) AS last_lead_at
          FROM crm_kpi_ads a
          JOIN crm_kpi_ad_keywords k ON k.ad_id = a.id
          LEFT JOIN crm_kpi_leads l
            ON l.keyword_id = k.id
           AND l.used_at >= $1::timestamptz
           AND l.used_at < $2::timestamptz
          WHERE TRUE ${adFilter}
          GROUP BY a.id, k.id
          ORDER BY leads DESC, k.keyword ASC
        `,
        values
      ),
    ]);

    const totals = totalsResult.rows[0] ?? {};
    const totalLeads = Number(totals.leads ?? 0);
    const totalResponded = Number(totals.responded ?? 0);

    const ads = (adsResult.rows as AdReportRow[]).map((row) => ({
      ad_id: Number(row.ad_id),
      name: row.name,
      media_type: row.media_type,
      platform: row.platform,
      started_on: String(row.started_on).slice(0, 10),
      ended_on: row.ended_on ? String(row.ended_on).slice(0, 10) : null,
      post_url: row.post_url,
      keyword_count: Number(row.keyword_count ?? 0),
      leads: Number(row.leads ?? 0),
      responded: Number(row.responded ?? 0),
      response_rate: rate(Number(row.responded ?? 0), Number(row.leads ?? 0)),
      worth_yes: Number(row.worth_yes ?? 0),
      worth_no: Number(row.worth_no ?? 0),
      worth_maybe: Number(row.worth_maybe ?? 0),
      first_lead_at: row.first_lead_at,
      last_lead_at: row.last_lead_at,
    }));

    const keywords = (keywordsResult.rows as KeywordReportRow[]).map((row) => ({
      ad_id: Number(row.ad_id),
      ad_name: row.name,
      media_type: row.media_type,
      keyword_id: row.keyword_id == null ? null : Number(row.keyword_id),
      keyword: row.keyword,
      started_on: String(row.started_on).slice(0, 10),
      leads: Number(row.leads ?? 0),
      responded: Number(row.responded ?? 0),
      response_rate: rate(Number(row.responded ?? 0), Number(row.leads ?? 0)),
      worth_yes: Number(row.worth_yes ?? 0),
      worth_no: Number(row.worth_no ?? 0),
      worth_maybe: Number(row.worth_maybe ?? 0),
      share_of_leads: rate(Number(row.leads ?? 0), totalLeads),
      first_lead_at: row.first_lead_at,
      last_lead_at: row.last_lead_at,
    }));

    return jsonResponse({
      range: { from: range.from, to: range.to },
      totals: {
        leads: totalLeads,
        responded: totalResponded,
        response_rate: rate(totalResponded, totalLeads),
        worth_yes: Number(totals.worth_yes ?? 0),
        worth_no: Number(totals.worth_no ?? 0),
        worth_maybe: Number(totals.worth_maybe ?? 0),
        unique_people: Number(totals.unique_people ?? 0),
        ads_with_leads: Number(totals.ads_with_leads ?? 0),
      },
      ads,
      keywords,
    });
  } catch (error) {
    console.error('Error building KPI report:', error);
    return errorResponse('Failed to build report');
  }
}
