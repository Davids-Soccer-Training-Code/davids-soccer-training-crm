import { query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import { NextRequest } from 'next/server';
import {
  computeAgeFromBirthday,
  fetchPlayerById,
  pickPlayerDetails,
  upsertPlayerDetails,
} from '@/lib/playerDetails';

export const dynamic = 'force-dynamic';

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await request.json();

    const fields: string[] = [];
    const values: unknown[] = [];
    let paramIndex = 1;

    const allowedFields = ['name', 'age', 'birthday', 'team', 'gender', 'notes'];

    // When a birthday is saved, keep the stored age in step with it.
    const savedBody: Record<string, unknown> = { ...body };
    if (savedBody.birthday) {
      const computedAge = computeAgeFromBirthday(savedBody.birthday);
      if (computedAge != null) savedBody.age = computedAge;
    }

    for (const field of allowedFields) {
      if (field in savedBody) {
        fields.push(`${field} = $${paramIndex}`);
        values.push(savedBody[field]);
        paramIndex++;
      }
    }

    let details;
    try {
      details = pickPlayerDetails(body);
    } catch (error) {
      return errorResponse(error instanceof Error ? error.message : 'Invalid player details', 400);
    }

    if (fields.length === 0 && Object.keys(details).length === 0) {
      return errorResponse('No fields to update', 400);
    }

    if (fields.length > 0) {
      fields.push(`updated_at = CURRENT_TIMESTAMP`);
      values.push(id);

      const result = await query(
        `UPDATE crm_players SET ${fields.join(', ')} WHERE id = $${paramIndex} RETURNING id`,
        values
      );

      if (result.rows.length === 0) {
        return errorResponse('Player not found', 404);
      }
    } else {
      const exists = await query('SELECT id FROM crm_players WHERE id = $1', [id]);
      if (exists.rows.length === 0) {
        return errorResponse('Player not found', 404);
      }
    }

    await upsertPlayerDetails(id, details);

    return jsonResponse(await fetchPlayerById(id));
  } catch (error) {
    console.error('Error updating player:', error);
    return errorResponse('Failed to update player');
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const result = await query('DELETE FROM crm_players WHERE id = $1 RETURNING id', [id]);
    if (result.rows.length === 0) {
      return errorResponse('Player not found', 404);
    }
    return jsonResponse({ deleted: true });
  } catch (error) {
    console.error('Error deleting player:', error);
    return errorResponse('Failed to delete player');
  }
}
