"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { LiveDiamond, OutsDots } from "@/components/LiveDiamond";
import {
  type LivePublicGame,
  US_LABEL,
  battingTeam,
  batterLabel,
  currentBatter,
  halfLabel,
} from "@/lib/liveGame";

const POLL_MS = 10_000;

export default function LivePage() {
  // undefined = loading, null = no game
  const [game, setGame] = useState<LivePublicGame | null | undefined>(undefined);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const r = await fetch("/api/live");
        if (r.ok && active) setGame(await r.json());
      } catch { }
    }
    load();
    const id = setInterval(load, POLL_MS);
    const onVis = () => {
      if (!document.hidden) load();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      active = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  return (
    <section className="px-4 pt-6 pb-10">
      <div className="mb-5 text-center">
        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-team-green/60">
          AFC Urgent Care
        </div>
        <h1 className="mt-1 text-2xl font-bold text-team-green-dark">
          Live Game
        </h1>
      </div>

      {game === undefined ? (
        <div className="flex flex-col gap-4">
          <div className="h-28 animate-pulse rounded-2xl bg-team-green/10" />
          <div className="h-56 animate-pulse rounded-2xl bg-team-green/10" />
        </div>
      ) : game === null ? (
        <div className="mx-auto rounded-2xl border border-dashed border-team-green/30 bg-white/50 p-8 text-center">
          <div className="text-2xl">🥎</div>
          <div className="mt-2 text-sm font-semibold text-team-green-dark">
            No game in progress
          </div>
          <div className="mt-1 text-[13px] text-team-green/60">
            The scoreboard lights up here when the coach starts a game.
          </div>
        </div>
      ) : (
        <LiveScoreboard game={game} />
      )}
    </section>
  );
}

function LiveScoreboard({ game }: { game: LivePublicGame }) {
  const live = game.status === "live";
  const weBat = battingTeam(game) === "us";
  const batter = live && weBat ? currentBatter(game) : null;

  return (
    <div className="flex flex-col gap-4">
      {/* Scoreboard */}
      <div className="overflow-hidden rounded-2xl border border-team-green/15 bg-white shadow-card">
        <div className="flex items-center justify-between bg-team-green px-4 py-2">
          {live ? (
            <span className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-team-gold">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
              Live · {game.half === "top" ? "▲" : "▼"}{" "}
              {halfLabel(game.inning, game.half)}
            </span>
          ) : (
            <span className="text-[11px] font-black uppercase tracking-wider text-team-gold">
              Final
            </span>
          )}
          <span className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-team-cream/70">
            Outs <OutsDots outs={game.outs} />
          </span>
        </div>

        <div className="grid grid-cols-2 divide-x divide-team-green/10 py-4 tabular-nums">
          <div className="text-center">
            <div
              className={clsx(
                "text-[11px] font-bold uppercase tracking-wider",
                live && weBat ? "text-team-gold-dark" : "text-team-green/50"
              )}
            >
              {US_LABEL}
              {live && weBat && " · batting"}
            </div>
            <div className="text-4xl font-black text-team-green-dark">
              {game.us}
            </div>
          </div>
          <div className="text-center">
            <div
              className={clsx(
                "text-[11px] font-bold uppercase tracking-wider",
                live && !weBat ? "text-team-gold-dark" : "text-team-green/50"
              )}
            >
              Them
              {live && !weBat && " · batting"}
            </div>
            <div className="text-4xl font-black text-team-green-dark">
              {game.them}
            </div>
          </div>
        </div>
      </div>

      {/* Diamond */}
      {live && (
        <div className="rounded-2xl border border-team-green/15 bg-white p-4 shadow-card">
          <LiveDiamond bases={game.bases} />
          {batter && (
            <div className="mt-2 rounded-xl bg-team-green px-4 py-2.5 text-center">
              <span className="text-[10px] font-bold uppercase tracking-widest text-team-gold">
                At bat
              </span>
              <span className="ml-2 text-[15px] font-black text-team-cream">
                {batterLabel(batter)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Run log */}
      {game.runLog.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-team-green/15 bg-white shadow-card">
          <div className="bg-team-green/5 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-team-green/50">
            {US_LABEL} runs
          </div>
          {[...game.runLog].reverse().map((e) => (
            <div
              key={e.id}
              className="flex items-center justify-between border-t border-team-green/5 px-4 py-2.5"
            >
              <span className="flex items-center gap-2.5 text-[13px] font-bold text-team-green-dark">
                <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-green-600" />
                {e.text}
              </span>
              <span className="text-[11px] text-team-green/50">
                {halfLabel(e.inning, e.half)}
              </span>
            </div>
          ))}
        </div>
      )}

      <p className="text-center text-[11px] text-team-green/40">
        Updates automatically every few seconds.
      </p>
    </div>
  );
}
