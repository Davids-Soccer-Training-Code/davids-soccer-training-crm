import { NextRequest } from 'next/server';
import { query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import {
  asWorthValue,
  ensureKpiSchema,
  normalizeInstagramUsername,
  parseId,
} from '@/lib/kpi-db';

export const dynamic = 'force-dynamic';

function parseTimestamp(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureKpiSchema();

    const id = parseId((await params).id);
    if (!id) return errorResponse('Invalid lead id', 400);

    const existing = await query(`SELECT id, ad_id FROM crm_kpi_leads WHERE id = $1`, [id]);
    if (existing.rows.length === 0) return errorResponse('Lead not found', 404);
    const adId = Number(existing.rows[0].ad_id);

    const body = await request.json();
    const fields: string[] = [];
    const values: unknown[] = [];
    let index = 1;

    if (body.instagram_username !== undefined) {
      const username = normalizeInstagramUsername(body.instagram_username);
      if (!username) return errorResponse('Instagram username is required', 400);
      fields.push(`instagram_username = $${index++}`);
      values.push(username);
    }

    if (body.keyword_id !== undefined) {
      const keywordId =
        body.keyword_id == null || body.keyword_id === '' ? null : parseId(body.keyword_id);
      if (keywordId) {
        const keywordCheck = await query(
          `SELECT id FROM crm_kpi_ad_keywords WHERE id = $1 AND ad_id = $2`,
          [keywordId, adId]
        );
        if (keywordCheck.rows.length === 0) {
          return errorResponse('Keyword does not belong to that ad', 400);
        }
      }
      fields.push(`keyword_id = $${index++}`);
      values.push(keywordId);
    }

    if (body.used_at !== undefined) {
      const usedAt = parseTimestamp(body.used_at);
      if (!usedAt) return errorResponse('Invalid date/time', 400);
      fields.push(`used_at = $${index++}`);
      values.push(usedAt);
    }

    if (body.responded !== undefined) {
      fields.push(`responded = $${index++}`);
      values.push(Boolean(body.responded));
    }

    if (body.worth_it !== undefined) {
      if (body.worth_it == null || body.worth_it === '') {
        fields.push(`worth_it = NULL`);
      } else {
        const worthIt = asWorthValue(body.worth_it);
        if (!worthIt) return errorResponse('Worth it must be yes, no, or maybe', 400);
        fields.push(`worth_it = $${index++}`);
        values.push(worthIt);
      }
    }

    if (body.notes !== undefined) {
      const notes = body.notes == null ? null : String(body.notes).trim() || null;
      fields.push(`notes = $${index++}`);
      values.push(notes);
    }

    if (fields.length === 0) return errorResponse('No fields to update', 400);

    fields.push(`updated_at = CURRENT_TIMESTAMP`);
    values.push(id);

    await query(`UPDATE crm_kpi_leads SET ${fields.join(', ')} WHERE id = $${index}`, values);

    return jsonResponse({ id });
  } catch (error) {
    console.error('Error updating KPI lead:', error);
    return errorResponse('Failed to update lead');
  }
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await ensureKpiSchema();

    const id = parseId((await params).id);
    if (!id) return errorResponse('Invalid lead id', 400);

    const result = await query(
      `DELETE FROM crm_kpi_leads WHERE id = $1 RETURNING id`,
      [id]
    );
    if (result.rows.length === 0) return errorResponse('Lead not found', 404);

    return jsonResponse({ id });
  } catch (error) {
    console.error('Error deleting KPI lead:', error);
    return errorResponse('Failed to delete lead');
  }
}
