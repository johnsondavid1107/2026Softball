/**
 * Defensive fielding assignment — positions, rotation, locks, and manual swaps.
 *
 * Pure functions over the active roster; no persistence and no React here.
 * The coach's rules (all agreed in design):
 *   1. Auto-assign + rotate: every present girl gets a spot; each fielding
 *      inning everyone slides one position along the cycle.
 *   2. Locks: a girl locked to a position is pinned there and pulled out of
 *      the rotation entirely.
 *   3. Overrides: a manual move is a clean 1-for-1 swap (headcount preserved).
 *   4. No bench: with more girls than spots, the extras double up, outfield-first.
 */

import type { Player } from "./players";
import type { LiveGameCore } from "./liveGame";

export type PosGroup = "Infield" | "Pitching" | "Outfield" | "Catcher";

export type FieldPosition = {
  /** Stable id stored in Player.lockedPosition and used as the assignment key. */
  id: string;
  label: string;
  group: PosGroup;
};

/**
 * Rotation cycle order: Infield → Pitching → Outfield (incl. Rover).
 * Catcher, when enabled, is appended to the very end of the cycle.
 */
export const BASE_POSITIONS: FieldPosition[] = [
  { id: "1B", label: "1st", group: "Infield" },
  { id: "2B", label: "2nd", group: "Infield" },
  { id: "3B", label: "3rd", group: "Infield" },
  { id: "SS", label: "Short", group: "Infield" },
  { id: "P1", label: "Pitch 1", group: "Pitching" },
  { id: "P2", label: "Pitch 2", group: "Pitching" },
  { id: "LF", label: "Left", group: "Outfield" },
  { id: "CF", label: "Center", group: "Outfield" },
  { id: "RF", label: "Right", group: "Outfield" },
  { id: "ROV", label: "Rover", group: "Outfield" },
];

export const CATCHER: FieldPosition = { id: "C", label: "Catcher", group: "Catcher" };

/** Display order of the grouped list (Catcher shown last, per the design mock). */
export const GROUP_ORDER: PosGroup[] = ["Infield", "Pitching", "Outfield", "Catcher"];

/**
 * Where extra girls double up, in priority order — outfield first ("two in left,
 * two in center"), then the infield, never the pitchers/catcher unless forced.
 */
const DOUBLING_PRIORITY = ["CF", "LF", "RF", "ROV", "SS", "3B", "2B", "1B", "P2", "P1", "C"];

/** The live position list for a game — catcher appended when the coach has gear. */
export function activePositions(catcherOn: boolean): FieldPosition[] {
  return catcherOn ? [...BASE_POSITIONS, CATCHER] : BASE_POSITIONS;
}

export function positionById(id: string, catcherOn: boolean): FieldPosition | undefined {
  return activePositions(catcherOn).find((p) => p.id === id);
}

/** positionId → the girls standing there (order = arrival; index 0 is the primary). */
export type Assignment = Record<string, Player[]>;

function emptyAssignment(positions: FieldPosition[]): Assignment {
  const a: Assignment = {};
  for (const p of positions) a[p.id] = [];
  return a;
}

/**
 * Baseline assignment for a rotation step (0-based fielding inning).
 * Locked girls are pinned first and removed from the pool along with their spot;
 * the rest fill the remaining positions along the cycle, rotated by `step`, and
 * any extras double up by DOUBLING_PRIORITY.
 */
export function baselineAssignment(
  activeGirls: Player[],
  catcherOn: boolean,
  step: number
): Assignment {
  const positions = activePositions(catcherOn);
  const assignment = emptyAssignment(positions);
  const activeIds = new Set(positions.map((p) => p.id));

  // 1. Pin locked girls (only if their locked spot exists this game).
  const lockedGirls = activeGirls.filter(
    (g) => g.lockedPosition && activeIds.has(g.lockedPosition)
  );
  const lockedGirlIds = new Set(lockedGirls.map((g) => g.id));
  const lockedPosIds = new Set(lockedGirls.map((g) => g.lockedPosition!));
  for (const g of lockedGirls) assignment[g.lockedPosition!].push(g);

  // 2. Everyone else fills the remaining positions.
  const fillPositions = positions.filter((p) => !lockedPosIds.has(p.id));
  const pool = activeGirls.filter((g) => !lockedGirlIds.has(g.id));
  const M = fillPositions.length;
  const K = pool.length;
  if (M === 0 || K === 0) return assignment;

  // Rotate the pool so every girl advances one spot each inning.
  const s = ((step % K) + K) % K;
  const rotated = [...pool.slice(s), ...pool.slice(0, s)];

  // Primaries: one girl per fill position, in cycle order.
  const primaries = rotated.slice(0, M);
  primaries.forEach((girl, i) => assignment[fillPositions[i].id].push(girl));

  // Extras: double up by priority, restricted to the positions in play.
  const extras = rotated.slice(M);
  const doublingSpots = DOUBLING_PRIORITY.filter((id) =>
    fillPositions.some((p) => p.id === id)
  );
  if (doublingSpots.length > 0) {
    extras.forEach((girl, j) => {
      assignment[doublingSpots[j % doublingSpots.length]].push(girl);
    });
  }
  return assignment;
}

/** Deep-ish clone of an assignment (arrays copied; Player objects shared). */
function cloneAssignment(a: Assignment): Assignment {
  const out: Assignment = {};
  for (const k of Object.keys(a)) out[k] = [...a[k]];
  return out;
}

function findGirlPosition(a: Assignment, girlId: string): string | null {
  for (const posId of Object.keys(a)) {
    if (a[posId].some((g) => g.id === girlId)) return posId;
  }
  return null;
}

/**
 * Manual override: move `girlId` to `targetPosId` as a clean 1-for-1 swap.
 * The girl leaves her current spot; if the target already has someone, one of
 * them (the last/extra occupant) drops into the girl's vacated spot — so every
 * position keeps its headcount. No-op if she's already there or not on the field.
 */
export function swapInto(a: Assignment, girlId: string, targetPosId: string): Assignment {
  if (!(targetPosId in a)) return a;
  const from = findGirlPosition(a, girlId);
  if (from === null || from === targetPosId) return a;

  const next = cloneAssignment(a);
  const girl = next[from].find((g) => g.id === girlId)!;
  next[from] = next[from].filter((g) => g.id !== girlId);

  // Displace the last occupant of the target into the vacated spot (if any).
  const occupants = next[targetPosId];
  if (occupants.length > 0) {
    const displaced = occupants[occupants.length - 1];
    next[targetPosId] = occupants.slice(0, -1);
    next[from].push(displaced);
  }
  next[targetPosId].push(girl);
  return next;
}

// ─── Live-game following ────────────────────────────────────────────────────────

type FieldingCore = Pick<LiveGameCore, "inning" | "half" | "weBatFirst">;

/** True when the opponent is batting — i.e. we're on the field right now. */
export function isFieldingNow(g: Pick<LiveGameCore, "half" | "weBatFirst">): boolean {
  const weBat = (g.half === "top") === g.weBatFirst;
  return !weBat;
}

/**
 * 0-based fielding-inning index for the current live-game state. We take the
 * field once per inning; this counts how many of those stints we're in/entering.
 */
export function fieldingStep(g: FieldingCore): number {
  const step = g.weBatFirst
    ? g.inning - 1
    : g.half === "top"
      ? g.inning - 1
      : g.inning;
  return Math.max(0, step);
}

/** Human label for a fielding stint index — the half-inning we field in. */
export function fieldingHalfLabel(step: number, weBatFirst: boolean): string {
  return `${weBatFirst ? "Bottom" : "Top"} ${step + 1}`;
}
