import { query } from '@/lib/db';
import { jsonResponse, errorResponse } from '@/lib/api-helpers';
import { NextRequest } from 'next/server';
import {
  computeAgeFromBirthday,
  fetchPlayerById,
  fetchPlayersByParent,
  pickPlayerDetails,
  upsertPlayerDetails,
} from '@/lib/playerDetails';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    return jsonResponse(await fetchPlayersByParent(id));
  } catch (error) {
    console.error('Error fetching players:', error);
    return errorResponse('Failed to fetch players');
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    // Verify parent exists
    const parent = await query('SELECT id FROM crm_parents WHERE id = $1', [id]);
    if (parent.rows.length === 0) {
      return errorResponse('Contact not found', 404);
    }

    const body = await request.json();
    const { name, birthday, team, gender, notes } = body;
    // When a birthday is saved, keep the stored age in step with it.
    const age = (birthday ? computeAgeFromBirthday(birthday) : null) ?? body.age;

    if (!name) {
      return errorResponse('Player name is required', 400);
    }

    let details;
    try {
      details = pickPlayerDetails(body);
    } catch (error) {
      return errorResponse(error instanceof Error ? error.message : 'Invalid player details', 400);
    }

    const result = await query(
      `INSERT INTO crm_players (parent_id, name, age, birthday, team, gender, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [id, name, age || null, birthday || null, team || null, gender || null, notes || null]
    );

    await upsertPlayerDetails(result.rows[0].id, details);

    return jsonResponse(await fetchPlayerById(result.rows[0].id), 201);
  } catch (error) {
    console.error('Error creating player:', error);
    return errorResponse('Failed to add player');
  }
}
