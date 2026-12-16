import { NextRequest } from 'next/server';
import { errorResponse, jsonResponse } from '@/lib/api-helpers';
import { parseKind, type AppAccessKind } from '@/lib/appAccessCore';
import { AppAccessError, getAppAccess, grantAppAccess, revokeAppAccess } from '@/lib/appAccess';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ kind: string; id: string }> };

async function target(ctx: Ctx): Promise<{ kind: AppAccessKind; id: number }> {
  const { kind, id } = await ctx.params;
  const parsedKind = parseKind(kind);
  const parsedId = Number(id);
  if (!parsedKind || !Number.isInteger(parsedId) || parsedId <= 0) {
    throw new AppAccessError('Not found', 404);
  }
  return { kind: parsedKind, id: parsedId };
}

function fail(error: unknown) {
  if (error instanceof AppAccessError) return errorResponse(error.message, error.status);
  console.error('app-access route error', error);
  return errorResponse('Something went wrong', 500);
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  try {
    const { kind, id } = await target(ctx);
    return jsonResponse(await getAppAccess(kind, id));
  } catch (error) {
    return fail(error);
  }
}

export async function POST(_req: NextRequest, ctx: Ctx) {
  try {
    const { kind, id } = await target(ctx);
    const base = process.env.TRAINING_APP_URL;
    if (!base) return errorResponse('TRAINING_APP_URL is not set in the CRM.', 500);
    const result = await grantAppAccess(kind, id, `${base.replace(/\/$/, '')}/login`);
    return jsonResponse({
      status: await getAppAccess(kind, id),
      emailSent: result.emailSent,
      emailError: result.emailError,
      // Shown once so it can be texted by hand; only when the email failed.
      tempPassword: result.emailSent ? null : result.tempPassword,
    });
  } catch (error) {
    return fail(error);
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  try {
    const { kind, id } = await target(ctx);
    await revokeAppAccess(kind, id);
    return jsonResponse(await getAppAccess(kind, id));
  } catch (error) {
    return fail(error);
  }
}
