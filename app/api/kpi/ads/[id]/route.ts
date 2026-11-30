import { NextRequest } from 'next/server';
import { getClient, query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import {
  asMediaType,
  ensureKpiSchema,
  isValidDateString,
  normalizeKeywords,
  parseId,
  type KpiMediaType,
} from '@/lib/kpi-db';

export const dynamic = 'force-dynamic';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureKpiSchema();

    const id = parseId((await params).id);
    if (!id) return errorResponse('Invalid ad id', 400);

    const body = await request.json();

    const existing = await query(
      `SELECT id, media_type, started_on::text AS started_on, ended_on::text AS ended_on
       FROM crm_kpi_ads WHERE id = $1`,
      [id]
    );
    if (existing.rows.length === 0) return errorResponse('Ad not found', 404);
    const current = existing.rows[0];

    const fields: string[] = [];
    const values: unknown[] = [];
    let index = 1;

    let mediaType: KpiMediaType = asMediaType(current.media_type) ?? 'photo';
    if (body.media_type !== undefined) {
      const parsed = asMediaType(body.media_type);
      if (!parsed) return errorResponse('Media type must be photo or video', 400);
      mediaType = parsed;
      fields.push(`media_type = $${index++}`);
      values.push(parsed);
    }

    if (body.name !== undefined) {
      const name = String(body.name ?? '').trim();
      if (!name) return errorResponse('Ad name is required', 400);
      fields.push(`name = $${index++}`);
      values.push(name);
    }

    let startedOn = String(current.started_on).slice(0, 10);
    if (body.started_on !== undefined) {
      const value = String(body.started_on ?? '');
      if (!isValidDateString(value)) return errorResponse('Invalid start date', 400);
      startedOn = value;
      fields.push(`started_on = $${index++}`);
      values.push(value);
    }

    if (body.ended_on !== undefined) {
      const raw = body.ended_on;
      if (raw == null || raw === '') {
        fields.push(`ended_on = NULL`);
      } else {
        const value = String(raw);
        if (!isValidDateString(value)) return errorResponse('Invalid end date', 400);
        if (value < startedOn) {
          return errorResponse('End date cannot be before the start date', 400);
        }
        fields.push(`ended_on = $${index++}`);
        values.push(value);
      }
    }

    if (body.platform !== undefined) {
      const platform = String(body.platform ?? '').trim() || 'instagram';
      fields.push(`platform = $${index++}`);
      values.push(platform);
    }

    if (body.post_url !== undefined) {
      const postUrl = body.post_url == null ? null : String(body.post_url).trim() || null;
      fields.push(`post_url = $${index++}`);
      values.push(postUrl);
    }

    if (body.notes !== undefined) {
      const notes = body.notes == null ? null : String(body.notes).trim() || null;
      fields.push(`notes = $${index++}`);
      values.push(notes);
    }

    const keywords =
      body.keywords === undefined ? null : normalizeKeywords(body.keywords, mediaType);
    if (keywords !== null && keywords.length === 0) {
      return errorResponse('At least one keyword is required', 400);
    }

    if (fields.length === 0 && keywords === null) {
      return errorResponse('No fields to update', 400);
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');

      if (fields.length > 0) {
        fields.push(`updated_at = CURRENT_TIMESTAMP`);
        values.push(id);
        await client.query(
          `UPDATE crm_kpi_ads SET ${fields.join(', ')} WHERE id = $${index}`,
          values
        );
      }

      if (keywords !== null) {
        // Keep the keyword rows the user still wants so their leads stay
        // attached, and drop only the ones they removed (whose leads then fall
        // back to "no keyword" rather than disappearing).
        const lowered = keywords.map((keyword) => keyword.toLowerCase());
        await client.query(
          `DELETE FROM crm_kpi_ad_keywords
           WHERE ad_id = $1 AND lower(keyword) <> ALL($2::text[])`,
          [id, lowered]
        );
        for (const keyword of keywords) {
          await client.query(
            `INSERT INTO crm_kpi_ad_keywords (ad_id, keyword)
             VALUES ($1, $2)
             ON CONFLICT (ad_id, lower(keyword)) DO NOTHING`,
            [id, keyword]
          );
        }
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    return jsonResponse({ id });
  } catch (error) {
    console.error('Error updating KPI ad:', error);
    return errorResponse('Failed to update ad');
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureKpiSchema();

    const id = parseId((await params).id);
    if (!id) return errorResponse('Invalid ad id', 400);

    // Keywords and leads cascade with the ad.
    const result = await query(
      `DELETE FROM crm_kpi_ads WHERE id = $1 RETURNING id`,
      [id]
    );
    if (result.rows.length === 0) return errorResponse('Ad not found', 404);

    return jsonResponse({ id });
  } catch (error) {
    console.error('Error deleting KPI ad:', error);
    return errorResponse('Failed to delete ad');
  }
}
