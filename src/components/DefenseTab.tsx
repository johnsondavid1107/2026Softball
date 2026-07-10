"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import type { Player } from "@/lib/players";
import type { LiveGame } from "@/lib/liveGame";
import { loadStoredOrder, applyStoredOrder } from "@/lib/lineupOrder";
import {
  type Assignment,
  type FieldPosition,
  GROUP_ORDER,
  activePositions,
  baselineAssignment,
  fieldingHalfLabel,
  fieldingStep,
  isFieldingNow,
  swapInto,
} from "@/lib/defense";

/**
 * Coach-side defensive lineup. A grouped list of positions that auto-fills and
 * rotates each fielding inning (following the live game), with per-inning manual
 * swaps and persistent position locks. Batting order is never touched here.
 */

type DefenseTabProps = {
  players: Player[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  absentIds: Set<string>;
  loaded: boolean;
  setLoaded: React.Dispatch<React.SetStateAction<boolean>>;
};

const CATCHER_LS_KEY = "afc-defense-catcher";
const POLL_MS = 8_000;

export function DefenseTab({ players, setPlayers, absentIds, loaded, setLoaded }: DefenseTabProps) {
  const [game, setGame] = useState<LiveGame | null>(null);
  const [gameLoaded, setGameLoaded] = useState(false);
  const [catcherOn, setCatcherOn] = useState(false);
  const [manualStep, setManualStep] = useState(0);
  const [overrideOps, setOverrideOps] = useState<{ girlId: string; posId: string }[]>([]);
  const [sheetGirlId, setSheetGirlId] = useState<string | null>(null);
  const [lockError, setLockError] = useState(false);

  // Restore the catcher toggle for this device.
  useEffect(() => {
    try {
      setCatcherOn(localStorage.getItem(CATCHER_LS_KEY) === "1");
    } catch {}
  }, []);

  // Load the roster in lineup order if the Lineup/Live tabs haven't yet this session.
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
      } catch {}
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  // Follow the live game so the defense turns the inning by itself.
  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const r = await fetch("/api/admin/live");
        if (r.ok && active) setGame(await r.json());
      } catch {
      } finally {
        if (active) setGameLoaded(true);
      }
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

  const activeGirls = useMemo(
    () => players.filter((p) => !absentIds.has(p.id)),
    [players, absentIds]
  );

  const following = !!game && game.status === "live";
  const effectiveStep = following ? fieldingStep(game) : manualStep;
  const fieldingNow = following ? isFieldingNow(game) : false;
  const weBatFirst = game?.weBatFirst ?? true;

  // Overrides are per-inning: clear them whenever the fielding inning or the
  // catcher toggle changes (a fresh rotation is the default; taps are tweaks).
  useEffect(() => {
    setOverrideOps([]);
  }, [effectiveStep, catcherOn]);

  const baseline = useMemo(
    () => baselineAssignment(activeGirls, catcherOn, effectiveStep),
    [activeGirls, catcherOn, effectiveStep]
  );
  const assignment = useMemo(
    () => overrideOps.reduce((a, op) => swapInto(a, op.girlId, op.posId), baseline),
    [baseline, overrideOps]
  );

  function toggleCatcher() {
    setCatcherOn((v) => {
      const next = !v;
      try {
        localStorage.setItem(CATCHER_LS_KEY, next ? "1" : "0");
      } catch {}
      return next;
    });
  }

  function moveTo(girlId: string, posId: string) {
    setOverrideOps((ops) => [...ops, { girlId, posId }]);
    setSheetGirlId(null);
  }

  async function saveLock(girl: Player, lockedPosition: string | undefined) {
    const updated: Player = { ...girl };
    if (lockedPosition) updated.lockedPosition = lockedPosition;
    else delete updated.lockedPosition;
    setPlayers((prev) => prev.map((p) => (p.id === girl.id ? updated : p)));
    setOverrideOps([]);
    setSheetGirlId(null);
    setLockError(false);
    try {
      const r = await fetch("/api/admin/roster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated),
      });
      if (!r.ok) setLockError(true);
    } catch {
      setLockError(true);
    }
  }

  if (!loaded || !gameLoaded) {
    return (
      <section>
        <SectionHeading>Defense</SectionHeading>
        <div className="h-64 animate-pulse rounded-2xl bg-team-green/10" />
      </section>
    );
  }

  if (activeGirls.length === 0) {
    return (
      <section>
        <SectionHeading>Defense</SectionHeading>
        <p className="rounded-2xl border border-dashed border-team-green/30 bg-white/50 p-6 text-center text-[13px] text-team-green/60">
          No active players. Add girls on the Roster tab (and check who&rsquo;s absent on Lineup).
        </p>
      </section>
    );
  }

  const positions = activePositions(catcherOn);
  const sheetGirl = sheetGirlId ? activeGirls.find((g) => g.id === sheetGirlId) ?? null : null;
  const sheetGirlPos = sheetGirl ? findGirlPosition(assignment, sheetGirl.id) : null;

  return (
    <section>
      <SectionHeading>Defense</SectionHeading>

      {lockError && (
        <p className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700">
          Couldn&rsquo;t save the lock — check your connection and try again.
        </p>
      )}

      {/* Inning header */}
      <div className="overflow-hidden rounded-2xl border border-team-green/15">
        <div className="flex items-center justify-between bg-team-green-dark px-4 py-2.5">
          {following ? (
            <span className="flex items-center gap-2 text-[11px] font-black uppercase tracking-wider text-team-gold">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
              Following Live
            </span>
          ) : (
            <span className="text-[11px] font-black uppercase tracking-wider text-team-cream/70">
              Planning
            </span>
          )}
          {following ? (
            <span className="text-[12px] font-bold text-team-cream tabular-nums">
              {fieldingNow ? "On field" : "Up next"} · {fieldingHalfLabel(effectiveStep, weBatFirst)}
            </span>
          ) : (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setManualStep((s) => Math.max(0, s - 1))}
                disabled={manualStep === 0}
                className="tap rounded-lg bg-team-green/60 px-2.5 py-1 text-[12px] font-bold text-team-gold disabled:opacity-30 active:bg-team-green"
              >
                ‹ Prev
              </button>
              <span className="min-w-[64px] text-center text-[12px] font-bold text-team-cream tabular-nums">
                Inning {manualStep + 1}
              </span>
              <button
                type="button"
                onClick={() => setManualStep((s) => s + 1)}
                className="tap rounded-lg bg-team-green/60 px-2.5 py-1 text-[12px] font-bold text-team-gold active:bg-team-green"
              >
                Next ›
              </button>
            </div>
          )}
        </div>

        {/* Grouped list */}
        <div className="bg-white px-3.5 pb-3 pt-1">
          {GROUP_ORDER.map((group) => {
            const rows = positions.filter((p) => p.group === group);
            const isCatcher = group === "Catcher";
            return (
              <div key={group}>
                <div className="mt-3 flex items-center gap-2">
                  <span className="text-[10px] font-black uppercase tracking-[0.16em] text-team-gold-dark">
                    {group}
                  </span>
                  <span className="h-px flex-1 bg-team-green/10" />
                  {isCatcher && (
                    <button
                      type="button"
                      onClick={toggleCatcher}
                      className="tap flex items-center gap-1.5 text-[11px] font-bold text-team-green/60"
                      aria-pressed={catcherOn}
                    >
                      <span
                        className={clsx(
                          "relative h-4 w-7 rounded-full transition-colors",
                          catcherOn ? "bg-team-green" : "bg-team-green/20"
                        )}
                      >
                        <span
                          className={clsx(
                            "absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all",
                            catcherOn ? "left-3.5" : "left-0.5"
                          )}
                        />
                      </span>
                      {catcherOn ? "On" : "Off"}
                    </button>
                  )}
                </div>

                {isCatcher && !catcherOn ? (
                  <div className="flex items-center py-1.5">
                    <span className="text-[13px] italic text-team-green/40">
                      No catcher today
                    </span>
                  </div>
                ) : (
                  rows.map((pos) => (
                    <PositionRow
                      key={pos.id}
                      pos={pos}
                      girls={assignment[pos.id] ?? []}
                      onTapGirl={(id) => setSheetGirlId(id)}
                    />
                  ))
                )}
              </div>
            );
          })}
        </div>
      </div>

      <p className="mt-2 px-1 text-center text-[11px] text-team-green/50">
        {following
          ? "Rotates itself each inning · tap a girl to move her"
          : "Planning mode · tap a girl to move her · locks & catcher stick"}
      </p>

      {/* Override / lock sheet */}
      {sheetGirl && sheetGirlPos && (
        <Sheet onClose={() => setSheetGirlId(null)}>
          <MoveSheet
            girl={sheetGirl}
            currentPosId={sheetGirlPos}
            positions={positions}
            onMove={(posId) => moveTo(sheetGirl.id, posId)}
            onLock={() => saveLock(sheetGirl, sheetGirlPos)}
            onUnlock={() => saveLock(sheetGirl, undefined)}
            onCancel={() => setSheetGirlId(null)}
          />
        </Sheet>
      )}
    </section>
  );
}

// ─── Position row ───────────────────────────────────────────────────────────────

function PositionRow({
  pos,
  girls,
  onTapGirl,
}: {
  pos: FieldPosition;
  girls: Player[];
  onTapGirl: (id: string) => void;
}) {
  return (
    <div className="flex items-center gap-3 border-t border-team-green/5 py-2 first:border-t-0">
      <span className="w-[68px] shrink-0 text-[12px] font-bold uppercase tracking-wide text-team-green/50">
        {pos.label}
      </span>
      <div className="flex flex-1 flex-wrap justify-end gap-1.5">
        {girls.length === 0 ? (
          <span className="text-[13px] text-team-green/30">—</span>
        ) : (
          girls.map((g) => {
            const locked = g.lockedPosition === pos.id;
            return (
              <button
                key={g.id}
                type="button"
                onClick={() => onTapGirl(g.id)}
                className={clsx(
                  "tap inline-flex items-center gap-1 rounded-full bg-team-green py-1 pl-2 pr-2.5 text-[13px] font-bold text-team-cream active:bg-team-green-dark",
                  locked && "ring-2 ring-team-gold ring-inset"
                )}
              >
                {locked && <span className="text-[11px] leading-none">🔒</span>}
                <span className="tabular-nums text-team-gold-light">#{g.jerseyNumber}</span>
                {g.firstName}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

// ─── Move / lock sheet ──────────────────────────────────────────────────────────

function MoveSheet({
  girl,
  currentPosId,
  positions,
  onMove,
  onLock,
  onUnlock,
  onCancel,
}: {
  girl: Player;
  currentPosId: string;
  positions: FieldPosition[];
  onMove: (posId: string) => void;
  onLock: () => void;
  onUnlock: () => void;
  onCancel: () => void;
}) {
  const currentLabel = positions.find((p) => p.id === currentPosId)?.label ?? currentPosId;
  const isLockedHere = girl.lockedPosition === currentPosId;
  const lockedElsewhere = !!girl.lockedPosition && girl.lockedPosition !== currentPosId;

  return (
    <>
      <h3 className="mb-0.5 text-center text-lg font-black text-team-green-dark">
        #{girl.jerseyNumber} {girl.firstName}
      </h3>
      <p className="mb-3 text-center text-[12px] text-team-green/60">
        At <span className="font-semibold">{currentLabel}</span>
        {girl.lockedPosition && (
          <span className="ml-1 text-team-gold-dark">
            · 🔒 locked to {positions.find((p) => p.id === girl.lockedPosition)?.label ?? girl.lockedPosition}
          </span>
        )}
      </p>

      <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-team-green/40">
        Move to
      </div>
      <div className="grid grid-cols-3 gap-2">
        {positions
          .filter((p) => p.id !== currentPosId)
          .map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onMove(p.id)}
              className="tap rounded-xl border border-team-green/20 bg-white py-2.5 text-[13px] font-bold text-team-green-dark active:bg-team-cream"
            >
              {p.label}
            </button>
          ))}
      </div>

      <div className="mt-4">
        {isLockedHere ? (
          <button
            type="button"
            onClick={onUnlock}
            className="tap w-full rounded-xl border border-team-gold bg-team-gold/10 py-3 text-[14px] font-bold text-team-gold-dark active:bg-team-gold/20"
          >
            🔓 Unlock from {currentLabel}
          </button>
        ) : (
          <button
            type="button"
            onClick={onLock}
            className="tap w-full rounded-xl bg-team-gold py-3 text-[14px] font-black text-team-green-dark active:opacity-80"
          >
            🔒 Lock to {currentLabel}{lockedElsewhere ? " instead" : ""}
          </button>
        )}
        <p className="mt-1.5 text-center text-[11px] text-team-green/45">
          Locked girls stay put every inning and skip the rotation. Saved to her roster card.
        </p>
      </div>

      <SheetCancel onClick={onCancel} />
    </>
  );
}

// ─── helpers ────────────────────────────────────────────────────────────────────

function findGirlPosition(a: Assignment, girlId: string): string | null {
  for (const posId of Object.keys(a)) {
    if (a[posId].some((g) => g.id === girlId)) return posId;
  }
  return null;
}

// ─── Sheet primitives ───────────────────────────────────────────────────────────

function Sheet({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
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

function SheetCancel({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="tap mt-2 w-full rounded-xl py-3 text-[14px] font-semibold text-team-green/50 active:bg-team-cream"
    >
      Cancel
    </button>
  );
}

function SectionHeading({ children }: { children: React.ReactNode }) {
  return <h2 className="mb-3 text-lg font-black text-team-green-dark">{children}</h2>;
}
