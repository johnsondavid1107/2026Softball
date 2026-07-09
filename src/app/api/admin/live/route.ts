import { NextRequest, NextResponse } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getLiveGame, setLiveGame, clearLiveGame } from "@/lib/kv";
import type { LiveGame } from "@/lib/liveGame";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Full game state including undo history — coach panel resumes from this. */
export async function GET(req: NextRequest) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await getLiveGame(), {
    headers: { "Cache-Control": "no-store" },
  });
}

/** Persist the full game state. The client owns all game logic. */
export async function POST(req: NextRequest) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const game = (await req.json()) as LiveGame;
  if (
    !game ||
    (game.status !== "live" && game.status !== "final") ||
    !Array.isArray(game.bases) ||
    game.bases.length !== 3 ||
    !Array.isArray(game.battingOrder) ||
    !Array.isArray(game.events) ||
    !Array.isArray(game.history) ||
    typeof game.inning !== "number"
  ) {
    return NextResponse.json({ error: "invalid body" }, { status: 400 });
  }
  await setLiveGame(game);
  return NextResponse.json({ ok: true });
}

/** Discard the game entirely (no record kept). */
export async function DELETE(req: NextRequest) {
  if (!isAuthenticated(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  await clearLiveGame();
  return NextResponse.json({ ok: true });
}
