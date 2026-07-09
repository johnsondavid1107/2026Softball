import { NextResponse } from "next/server";
import { getLiveGame } from "@/lib/kv";
import { toPublicGame } from "@/lib/liveGame";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public read-only live game state. Undo history is stripped and the event
 * log is filtered down to our runs (the parent-facing run log).
 * Returns null when no game has been started.
 */
export async function GET() {
  const game = await getLiveGame();
  return NextResponse.json(game ? toPublicGame(game) : null, {
    headers: { "Cache-Control": "no-store" },
  });
}
