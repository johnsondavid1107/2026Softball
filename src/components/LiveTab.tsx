"use client";

import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import type { Player } from "@/lib/players";
import { loadStoredOrder, applyStoredOrder } from "@/lib/lineupOrder";
import { LiveDiamond, OutsDots } from "@/components/LiveDiamond";
import { AudioProvider, useAudioPlayer } from "@/components/AudioProvider";
import {
  type BaseIndex,
  type LiveEvent,
  type LiveGame,
  US_LABEL,
  addOpponentRunner,
  batterLabel,
  battingTeam,
  canUndo,
  createGame,
  currentBatter,
  finalizeGame,
  halfLabel,
  manualRun,
  moveRunner,
  onDeckBatter,
  pushBatterDown,
  recordBatterResult,
  recordTeamOut,
  runnerOut,
  switchSides,
  undo,
} from "@/lib/liveGame";

/**
 * Coach-side live scoring. One-thumb design: the current batter is derived
 * from the Lineup tab's batting order, so during a game every play is a
 * single tap (plus one tap on a runner sheet for base running).
 */

type LiveTabProps = {
  players: Player[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  absentIds: Set<string>;
  setAbsentIds: React.Dispatch<React.SetStateAction<Set<string>>>;
  loaded: boolean;
  setLoaded: React.Dispatch<React.SetStateAction<boolean>>;
};

type SheetState =
  | { kind: "runner"; base: BaseIndex }
  | { kind: "switch" }
  | { kind: "final" }
  | { kind: "discard" }
  | null;

const BASE_NAMES = ["1st", "2nd", "3rd"] as const;

/** Accidental double-tap window (ms). A second scoring tap sooner than this is ignored. */
const DOUBLE_TAP_MS = 300;

export function LiveTab({
  players,
  setPlayers,
  absentIds,
  loaded,
  setLoaded,
}: LiveTabProps) {
  const [game, setGame] = useState<LiveGame | null>(null);
  const [gameLoaded, setGameLoaded] = useState(false);
  const [view, setView] = useState<"score" | "log">("score");
  const [logFilter, setLogFilter] = useState<"key" | "all">("key");
  const [sheet, setSheet] = useState<SheetState>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [showStart, setShowStart] = useState(false);

  // Load the roster in lineup order if the Lineup tab hasn't done it yet this session.
  useEffect(() => {
    if (loaded) return;
    (async () => {
      try {
        const r = await fetch("/api/roster");
        if (r.ok) {
          const data = (await r.json()) as Player[];
          const savedIds = loadStoredOrder();
          const ordered = savedIds
            ? applyStoredOrder(data, savedIds)
            : [...data].sort((a, b) => a.jerseyNumber - b.jerseyNumber);
          setPlayers(ordered);
          setLoaded(true);
        }
      } catch { }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Resume any in-progress game from KV.
  useEffect(() => {
    fetch("/api/admin/live")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setGame(d))
      .catch(() => { })
      .finally(() => setGameLoaded(true));
  }, []);

  // Persist writes sequentially so a slow request can't overwrite a newer one.
  const saveChain = useRef<Promise<void>>(Promise.resolve());
  function queuePersist(next: LiveGame) {
    saveChain.current = saveChain.current.then(async () => {
      try {
        const r = await fetch("/api/admin/live", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(next),
        });
        setSaveFailed(!r.ok);
      } catch {
        setSaveFailed(true);
      }
    });
  }

  // Swallow accidental double-taps: a second scoring tap within DOUBLE_TAP_MS of
  // the previous one is ignored, so a fat-fingered OUT can't register twice
  // (which would both add an extra out and skip the next batter). Undo is exempt.
  const lastActionAt = useRef(0);
  function apply(next: LiveGame, opts?: { debounce?: boolean }) {
    if (!game || next === game) return;
    if (opts?.debounce !== false) {
      const now = Date.now();
      if (now - lastActionAt.current < DOUBLE_TAP_MS) return;
      lastActionAt.current = now;
    }
    setGame(next);
    queuePersist(next);
    if (next.status === "live" && next.outs >= 3) {
      setSheet({ kind: "switch" });
    }
  }

  function start(weBatFirst: boolean) {
    const order = players
      .filter((p) => !absentIds.has(p.id))
      .map((p) => ({ playerId: p.id, name: p.firstName, jersey: p.jerseyNumber }));
    if (order.length === 0) return;
    const g = createGame(order, weBatFirst);
    setGame(g);
    setShowStart(false);
    setView("score");
    queuePersist(g);
  }

  async function discard() {
    setGame(null);
    setSheet(null);
    setShowStart(false);
    try {
      const r = await fetch("/api/admin/live", { method: "DELETE" });
      setSaveFailed(!r.ok);
    } catch {
      setSaveFailed(true);
    }
  }

  if (!gameLoaded || !loaded) {
    return (
      <section>
        <SectionHeading>Live Scoring</SectionHeading>
        <div className="h-64 animate-pulse rounded-2xl bg-team-green/10" />
      </section>
    );
  }

  const weBat = game ? battingTeam(game) === "us" : false;

  function handleBaseTap(base: BaseIndex) {
    if (!game || game.status !== "live") return;
    if (game.bases[base]) {
      setSheet({ kind: "runner", base });
    } else if (weBat) {
      // Empty base tap = current batter ended up there (1st/2nd/3rd)
      apply(recordBatterResult(game, (["single", "double", "triple"] as const)[base]));
    } else {
      apply(addOpponentRunner(game, base));
    }
  }

  return (
    <section>
      <SectionHeading>Live Scoring</SectionHeading>

      {saveFailed && game && (
        <button
          type="button"
          onClick={() => {
            setSaveFailed(false);
            queuePersist(game);
          }}
          className="tap mb-3 w-full rounded-xl bg-red-600 py-2.5 text-[13px] font-bold text-white active:bg-red-700"
        >
          Not saved — tap to retry
        </button>
      )}

      {game ? (
        <>
          {/* Score | Log toggle */}
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl border border-team-green/15 bg-white p-1">
            {(["score", "log"] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={clsx(
                  "tap rounded-lg py-2 text-[13px] font-bold capitalize transition-colors",
                  view === v
                    ? "bg-team-green text-team-gold"
                    : "text-team-green/50"
                )}
              >
                {v === "log" ? `Log (${game.events.length})` : "Score"}
              </button>
            ))}
          </div>

          {view === "score" ? (
            <AudioProvider>
              <ScorePanel
                game={game}
                players={players}
                weBat={weBat}
                onBaseTap={handleBaseTap}
                onBatter={(r) => apply(recordBatterResult(game, r))}
                onPush={() => apply(pushBatterDown(game))}
                onRun={() => apply(manualRun(game))}
                onTeamOut={() => apply(recordTeamOut(game))}
                onUndo={() => apply(undo(game), { debounce: false })}
                onEndHalf={() => setSheet({ kind: "switch" })}
                onFinal={() => setSheet({ kind: "final" })}
                onDiscard={() => setSheet({ kind: "discard" })}
                onStartNew={() => setShowStart(true)}
              />
            </AudioProvider>
          ) : (
            <LogPanel
              events={game.events}
              filter={logFilter}
              setFilter={setLogFilter}
            />
          )}

          {/* Start-new section shown under a final game */}
          {game.status === "final" && showStart && (
            <div className="mt-4">
              <StartCard players={players} absentIds={absentIds} onStart={start} />
            </div>
          )}
        </>
      ) : (
        <StartCard players={players} absentIds={absentIds} onStart={start} />
      )}

      {/* ── Bottom sheets ── */}
      {sheet?.kind === "runner" && game && game.bases[sheet.base] && (
        <Sheet onClose={() => setSheet(null)}>
          <RunnerSheet
            game={game}
            base={sheet.base}
            onMove={(to) => {
              apply(moveRunner(game, sheet.base, to));
              setSheet(null);
            }}
            onOut={() => {
              apply(runnerOut(game, sheet.base));
              setSheet(null);
            }}
            onCancel={() => setSheet(null)}
          />
        </Sheet>
      )}

      {sheet?.kind === "switch" && game && (
        <Sheet onClose={() => setSheet(null)}>
          <h3 className="mb-1 text-center text-lg font-black text-team-green-dark">
            End of {halfLabel(game.inning, game.half)}?
          </h3>
          <p className="mb-4 text-center text-[13px] text-team-green/60">
            Bases clear, outs reset, and{" "}
            {game.half === "top"
              ? `Bottom ${game.inning}`
              : `Top ${game.inning + 1}`}{" "}
            begins.
          </p>
          <button
            type="button"
            onClick={() => {
              apply(switchSides(game));
              setSheet(null);
            }}
            className="tap w-full rounded-xl bg-team-green py-3 text-base font-bold text-team-gold active:bg-team-green-dark"
          >
            Switch sides
          </button>
          <SheetCancel onClick={() => setSheet(null)} label="Not yet" />
        </Sheet>
      )}

      {sheet?.kind === "final" && game && (
        <Sheet onClose={() => setSheet(null)}>
          <h3 className="mb-1 text-center text-lg font-black text-team-green-dark">
            End the game?
          </h3>
          <p className="mb-4 text-center text-[13px] text-team-green/60">
            Final: {US_LABEL} {game.us} — {game.them} Them. Parents will see the
            final score until you start the next game.
          </p>
          <button
            type="button"
            onClick={() => {
              apply(finalizeGame(game));
              setSheet(null);
            }}
            className="tap w-full rounded-xl bg-team-green py-3 text-base font-bold text-team-gold active:bg-team-green-dark"
          >
            Mark Final
          </button>
          <SheetCancel onClick={() => setSheet(null)} />
        </Sheet>
      )}

      {sheet?.kind === "discard" && (
        <Sheet onClose={() => setSheet(null)}>
          <h3 className="mb-1 text-center text-lg font-black text-team-green-dark">
            Discard this game?
          </h3>
          <p className="mb-4 text-center text-[13px] text-team-green/60">
            The score and play-by-play are deleted — nothing is kept. Parents
            will see &ldquo;no game in progress.&rdquo;
          </p>
          <button
            type="button"
            onClick={discard}
            className="tap w-full rounded-xl bg-red-600 py-3 text-base font-bold text-white active:bg-red-700"
          >
            Discard game
          </button>
          <SheetCancel onClick={() => setSheet(null)} />
        </Sheet>
      )}
    </section>
  );
}

// ─── Score panel ──────────────────────────────────────────────────────────────

function ScorePanel({
  game,
  players,
  weBat,
  onBaseTap,
  onBatter,
  onPush,
  onRun,
  onTeamOut,
  onUndo,
  onEndHalf,
  onFinal,
  onDiscard,
  onStartNew,
}: {
  game: LiveGame;
  players: Player[];
  weBat: boolean;
  onBaseTap: (base: BaseIndex) => void;
  onBatter: (r: "single" | "double" | "triple" | "homer" | "walk" | "out") => void;
  onPush: () => void;
  onRun: () => void;
  onTeamOut: () => void;
  onUndo: () => void;
  onEndHalf: () => void;
  onFinal: () => void;
  onDiscard: () => void;
  onStartNew: () => void;
}) {
  const live = game.status === "live";
  const batter = currentBatter(game);
  const onDeck = onDeckBatter(game);
  const { currentId, play } = useAudioPlayer();
  const batterPlayer = batter ? players.find((p) => p.id === batter.playerId) : undefined;
  const batterPreview = batterPlayer?.song?.previewUrl;
  const batterPlaying = !!batter && currentId === batter.playerId;

  return (
    <div>
      {/* Scoreboard */}
      <div className="rounded-2xl border border-team-green/15 bg-white p-3 shadow-card">
        <div className="flex items-center justify-between">
          {live ? (
            <span className="text-[12px] font-black uppercase tracking-wider text-team-green-dark">
              {game.half === "top" ? "▲" : "▼"} {halfLabel(game.inning, game.half)}
            </span>
          ) : (
            <span className="rounded-full bg-team-green px-2.5 py-0.5 text-[11px] font-black uppercase tracking-wider text-team-gold">
              Final
            </span>
          )}
          <span className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-team-green/50">
            Outs <OutsDots outs={game.outs} />
          </span>
        </div>
        <div className="mt-1.5 flex items-baseline justify-center gap-3 tabular-nums">
          <span
            className={clsx(
              "text-2xl font-black",
              live && weBat
                ? "border-b-2 border-team-gold text-team-green-dark"
                : "text-team-green/45"
            )}
          >
            {US_LABEL} {game.us}
          </span>
          <span className="text-base text-team-green/30">—</span>
          <span
            className={clsx(
              "text-2xl font-black",
              live && !weBat
                ? "border-b-2 border-team-gold text-team-green-dark"
                : "text-team-green/45"
            )}
          >
            {game.them} Them
          </span>
        </div>
      </div>

      {/* Diamond */}
      <div className="mt-2 px-2">
        <LiveDiamond
          bases={game.bases}
          onBaseTap={live ? onBaseTap : undefined}
          showPlaceHints={live}
        />
      </div>

      {live ? (
        weBat ? (
          <>
            {/* At bat */}
            {batter && (
              <div className="rounded-2xl bg-team-green px-4 py-3 text-team-cream">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-widest text-team-gold">
                      At bat
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xl font-black leading-tight">
                        {batterLabel(batter)}
                      </span>
                      {batterPreview && (
                        <button
                          type="button"
                          onClick={() => play(batter.playerId, batterPreview)}
                          aria-label={
                            batterPlaying
                              ? `Stop ${batterPlayer?.song?.trackName ?? "walk-out song"}`
                              : `Play ${batterPlayer?.song?.trackName ?? "walk-out song"}`
                          }
                          className={clsx(
                            "tap flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95",
                            batterPlaying
                              ? "bg-team-cream text-team-green-dark"
                              : "bg-team-gold text-team-green-dark"
                          )}
                        >
                          {batterPlaying ? <PauseIcon /> : <PlayIcon />}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onPush}
                        disabled={game.battingOrder.length < 3}
                        aria-label={`Move ${batter.name} two spots down the batting order`}
                        className="tap flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-[1.5px] border-team-cream/60 text-team-cream transition-transform active:scale-95 disabled:opacity-40"
                      >
                        <PushDownIcon />
                      </button>
                    </div>
                  </div>
                  {onDeck && (
                    <div className="text-right">
                      <div className="text-[10px] font-bold uppercase tracking-widest text-team-cream/50">
                        On deck
                      </div>
                      <div className="text-[14px] font-semibold text-team-cream/90">
                        {batterLabel(onDeck)}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
            <p className="mt-2 text-center text-[11px] text-team-green/50">
              Tap where {batter?.name ?? "the batter"} ended up — or a runner to
              move her.
            </p>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {(
                [
                  ["1B", "single"],
                  ["2B", "double"],
                  ["3B", "triple"],
                ] as const
              ).map(([label, r]) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => onBatter(r)}
                  className="tap rounded-xl bg-team-green py-3 text-base font-black text-team-gold active:bg-team-green-dark"
                >
                  {label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onBatter("homer")}
                className="tap rounded-xl bg-team-gold py-3 text-base font-black text-team-green-dark active:opacity-80"
              >
                HR
              </button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onBatter("out")}
                className="tap rounded-xl bg-red-600 py-3 text-base font-black text-white active:bg-red-700"
              >
                OUT
              </button>
              <button
                type="button"
                onClick={() => onBatter("walk")}
                className="tap rounded-xl border border-team-green/25 bg-white py-3 text-base font-black text-team-green-dark active:bg-team-cream"
              >
                WALK
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-1 text-center text-[11px] text-team-green/50">
              Opponent batting — tap a base to add a runner, tap a runner to
              move her.
            </p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onRun}
                className="tap rounded-xl bg-team-green py-3 text-base font-black text-team-gold active:bg-team-green-dark"
              >
                +1 Run
              </button>
              <button
                type="button"
                onClick={onTeamOut}
                className="tap rounded-xl bg-red-600 py-3 text-base font-black text-white active:bg-red-700"
              >
                OUT
              </button>
            </div>
          </>
        )
      ) : (
        <button
          type="button"
          onClick={onStartNew}
          className="tap mt-3 w-full rounded-xl bg-team-green py-3 text-base font-bold text-team-gold active:bg-team-green-dark"
        >
          Start a new game
        </button>
      )}

      {live && (
        <>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo(game)}
              className="tap rounded-xl border border-team-green/25 bg-white py-3 text-[14px] font-bold text-team-green-dark disabled:opacity-40 active:bg-team-cream"
            >
              ↩ Undo
            </button>
            <button
              type="button"
              onClick={onEndHalf}
              className="tap rounded-xl border border-team-green/25 bg-white py-3 text-[14px] font-bold text-team-green-dark active:bg-team-cream"
            >
              End Half
            </button>
          </div>
          <button
            type="button"
            onClick={onFinal}
            className="tap mt-4 w-full rounded-xl border border-team-green/15 py-2.5 text-[13px] font-semibold text-team-green/60 active:bg-team-cream"
          >
            Mark game Final
          </button>
        </>
      )}

      <div className="mt-3 text-center">
        <button
          type="button"
          onClick={onDiscard}
          className="text-[11px] text-team-green/40 underline active:text-red-600"
        >
          Discard game
        </button>
      </div>
    </div>
  );
}

// ─── Runner sheet ─────────────────────────────────────────────────────────────

function RunnerSheet({
  game,
  base,
  onMove,
  onOut,
  onCancel,
}: {
  game: LiveGame;
  base: BaseIndex;
  onMove: (to: 1 | 2 | 3) => void;
  onOut: () => void;
  onCancel: () => void;
}) {
  const runner = game.bases[base]!;
  const title =
    runner.kind === "us"
      ? `#${runner.jersey} ${runner.name} on ${BASE_NAMES[base]}`
      : `Opponent runner on ${BASE_NAMES[base]}`;

  return (
    <>
      <h3 className="mb-3 text-center text-lg font-black text-team-green-dark">
        {title}
      </h3>
      <div className="flex flex-col gap-2">
        {base === 0 && (
          <button
            type="button"
            onClick={() => onMove(1)}
            className="tap rounded-xl bg-team-green py-3 text-base font-bold text-team-gold active:bg-team-green-dark"
          >
            → 2nd
          </button>
        )}
        {base <= 1 && (
          <button
            type="button"
            onClick={() => onMove(2)}
            className="tap rounded-xl bg-team-green py-3 text-base font-bold text-team-gold active:bg-team-green-dark"
          >
            → 3rd
          </button>
        )}
        <button
          type="button"
          onClick={() => onMove(3)}
          className="tap rounded-xl bg-team-gold py-3 text-base font-black text-team-green-dark active:opacity-80"
        >
          Scored 🏠
        </button>
        <button
          type="button"
          onClick={onOut}
          className="tap rounded-xl bg-red-600 py-3 text-base font-bold text-white active:bg-red-700"
        >
          Out
        </button>
      </div>
      <SheetCancel onClick={onCancel} />
    </>
  );
}

// ─── Log panel ────────────────────────────────────────────────────────────────

function LogPanel({
  events,
  filter,
  setFilter,
}: {
  events: LiveEvent[];
  filter: "key" | "all";
  setFilter: (f: "key" | "all") => void;
}) {
  const shown =
    filter === "key" ? events.filter((e) => e.kind === "run" || e.kind === "out") : events;

  // Newest first, grouped by half-inning
  const groups: { key: string; header: string; items: LiveEvent[] }[] = [];
  for (const e of [...shown].reverse()) {
    const key = `${e.inning}-${e.half}`;
    const last = groups[groups.length - 1];
    if (last && last.key === key) {
      last.items.push(e);
    } else {
      groups.push({
        key,
        header: `${halfLabel(e.inning, e.half)} · ${
          e.team === "us" ? `${US_LABEL} batting` : "Opponent batting"
        }`,
        items: [e],
      });
    }
  }

  return (
    <div>
      <div className="mb-3 flex gap-2">
        {(
          [
            ["key", "Runs & Outs"],
            ["all", "All plays"],
          ] as const
        ).map(([f, label]) => (
          <button
            key={f}
            type="button"
            onClick={() => setFilter(f)}
            className={clsx(
              "tap rounded-full px-4 py-2 text-[12px] font-bold transition-colors",
              filter === f
                ? "bg-team-green text-team-gold"
                : "border border-team-green/20 bg-white text-team-green/60"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-team-green/30 bg-white/50 p-6 text-center text-[13px] text-team-green/50">
          {filter === "key" ? "No runs or outs yet." : "No plays yet."}
        </p>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-team-green/15 bg-white">
          {groups.map((group) => (
            <div key={group.key}>
              <div className="border-b border-team-green/10 bg-team-green/5 px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider text-team-green/50">
                {group.header}
              </div>
              {group.items.map((e) => (
                <div
                  key={e.id}
                  className="flex items-center gap-2.5 border-b border-team-green/5 px-4 py-2.5"
                >
                  <EventIcon kind={e.kind} />
                  <span
                    className={clsx(
                      "text-[13px]",
                      e.kind === "run" && "font-bold text-team-green-dark",
                      e.kind === "out" && "font-semibold text-red-700",
                      e.kind === "play" && "text-team-green/70",
                      e.kind === "info" && "italic text-team-green/50"
                    )}
                  >
                    {e.text}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function EventIcon({ kind }: { kind: LiveEvent["kind"] }) {
  if (kind === "run")
    return <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-green-600" />;
  if (kind === "out")
    return <span className="w-2.5 shrink-0 text-center text-[13px] font-black leading-none text-red-600">✕</span>;
  return <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-team-green/25" />;
}

// ─── Start card ───────────────────────────────────────────────────────────────

function StartCard({
  players,
  absentIds,
  onStart,
}: {
  players: Player[];
  absentIds: Set<string>;
  onStart: (weBatFirst: boolean) => void;
}) {
  const active = players.filter((p) => !absentIds.has(p.id));

  return (
    <div className="rounded-2xl border border-team-green/15 bg-white p-4 shadow-card">
      <h3 className="text-base font-black text-team-green-dark">Start a game</h3>
      <p className="mt-1 text-[12px] text-team-green/60">
        The batting order comes from the Lineup tab (absent players excluded).
        Once started, the app tells you who&rsquo;s up — every play is one tap.
      </p>

      {active.length === 0 ? (
        <p className="mt-3 rounded-xl bg-red-50 p-3 text-[13px] font-semibold text-red-700">
          No active players. Set your lineup on the Lineup tab first.
        </p>
      ) : (
        <>
          <div className="mt-3 rounded-xl border border-team-green/10 bg-team-cream/60 p-3">
            <div className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-team-green/50">
              Batting order ({active.length})
            </div>
            <ol className="grid grid-cols-2 gap-x-3 gap-y-1">
              {active.map((p, i) => (
                <li key={p.id} className="text-[13px] text-team-green-dark">
                  <span className="font-semibold text-team-green/40">{i + 1}.</span>{" "}
                  <span className="font-bold">#{p.jerseyNumber}</span> {p.firstName}
                </li>
              ))}
            </ol>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onStart(true)}
              className="tap rounded-xl bg-team-green py-3 text-[14px] font-bold text-team-gold active:bg-team-green-dark"
            >
              We bat first
            </button>
            <button
              type="button"
              onClick={() => onStart(false)}
              className="tap rounded-xl border border-team-green/25 bg-white py-3 text-[14px] font-bold text-team-green-dark active:bg-team-cream"
            >
              They bat first
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ─── Sheet primitives ─────────────────────────────────────────────────────────

function Sheet({
  children,
  onClose,
}: {
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="safe-bottom absolute inset-x-0 bottom-0 rounded-t-2xl bg-white p-4 pb-6 shadow-card-lg">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-team-green/15" />
        {children}
      </div>
    </div>
  );
}

function SheetCancel({ onClick, label = "Cancel" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="tap mt-2 w-full rounded-xl py-3 text-[14px] font-semibold text-team-green/50 active:bg-team-cream"
    >
      {label}
    </button>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="mb-3 text-lg font-black text-team-green-dark">{children}</h2>
  );
}

function PlayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <path d="M8 5v14l11-7z" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
      <path d="M6 5h4v14H6zM14 5h4v14h-4z" />
    </svg>
  );
}

function PushDownIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 5v13M6 12l6 6 6-6" />
    </svg>
  );
}
