/**
 * Live game scoring — types + pure state-transition functions.
 *
 * The entire game (score, bases, outs, batting order position, play-by-play
 * events, and undo snapshots) is one JSON blob stored in KV under `live-game`.
 * Every coach tap runs one of these pure functions client-side and persists
 * the full new state, so a reload or locked phone never loses anything.
 *
 * Undo: each mutation pushes a pre-action snapshot (state minus history) onto
 * `history`, capped at MAX_UNDO. Undo pops the last snapshot, which also
 * removes the event(s) that action logged — the log never shows mis-taps.
 */

export const US_LABEL = "AFC";
export const THEM_LABEL = "Them";

const MAX_UNDO = 8;

export type LiveRunner =
  | { kind: "us"; playerId: string; name: string; jersey: number }
  | { kind: "them" };

export type LiveBatter = { playerId: string; name: string; jersey: number };

/** Index into `bases`: 0 = 1st, 1 = 2nd, 2 = 3rd. */
export type BaseIndex = 0 | 1 | 2;

export type LiveEventKind = "run" | "out" | "play" | "info";

export type LiveEvent = {
  id: string;
  ts: string; // ISO
  inning: number;
  half: "top" | "bottom";
  /** The team that was batting when this happened. */
  team: "us" | "them";
  kind: LiveEventKind;
  text: string;
};

export type LiveGameCore = {
  status: "live" | "final";
  startedAt: string;
  updatedAt: string;
  weBatFirst: boolean;
  inning: number; // 1-based
  half: "top" | "bottom";
  /** 0–2 normally; allowed to reach 3 so the UI can prompt the side switch. */
  outs: number;
  us: number;
  them: number;
  bases: [LiveRunner | null, LiveRunner | null, LiveRunner | null];
  battingOrder: LiveBatter[];
  /**
   * The lineup exactly as set at game start. `battingOrder` above is a working
   * copy that a "push down" can reorder; this pristine copy is restored on every
   * side switch, so a push never carries past the current inning. Optional so
   * games started before this feature still deserialize.
   */
  originalOrder?: LiveBatter[];
  nextBatterIdx: number;
  /** Chronological play-by-play. Doubles as the source for all log views. */
  events: LiveEvent[];
};

export type LiveGame = LiveGameCore & {
  /** Undo snapshots, oldest → newest, capped at MAX_UNDO. */
  history: LiveGameCore[];
};

/** Shape served to parents — no undo history, events pre-filtered to our runs. */
export type LivePublicGame = Omit<LiveGameCore, "events" | "originalOrder"> & {
  runLog: LiveEvent[];
};

export type BatterResult = "single" | "double" | "triple" | "homer" | "walk" | "out";

const BASE_NAMES = ["1st", "2nd", "3rd"] as const;

// ─── Read helpers ─────────────────────────────────────────────────────────────
// These accept the events-stripped public shape too, so the parent view can use them.

export function battingTeam(g: Omit<LiveGameCore, "events">): "us" | "them" {
  return (g.half === "top") === g.weBatFirst ? "us" : "them";
}

export function currentBatter(g: Omit<LiveGameCore, "events">): LiveBatter | null {
  if (g.battingOrder.length === 0) return null;
  return g.battingOrder[g.nextBatterIdx % g.battingOrder.length];
}

export function onDeckBatter(g: Omit<LiveGameCore, "events">): LiveBatter | null {
  if (g.battingOrder.length < 2) return null;
  return g.battingOrder[(g.nextBatterIdx + 1) % g.battingOrder.length];
}

export function halfLabel(inning: number, half: "top" | "bottom"): string {
  return `${half === "top" ? "Top" : "Bottom"} ${inning}`;
}

export function batterLabel(b: LiveBatter): string {
  return `#${b.jersey} ${b.name}`;
}

function runnerLabel(r: LiveRunner): string {
  return r.kind === "us" ? `#${r.jersey} ${r.name}` : "Opponent runner";
}

export function canUndo(g: LiveGame): boolean {
  return g.history.length > 0;
}

export function toPublicGame(g: LiveGame): LivePublicGame {
  const { history: _history, events, originalOrder: _originalOrder, ...core } = g;
  return {
    ...core,
    runLog: events.filter((e) => e.kind === "run" && e.team === "us"),
  };
}

// ─── Internal mutation plumbing ───────────────────────────────────────────────

function cloneCore(g: LiveGame): LiveGameCore {
  const { history: _history, ...core } = g;
  return JSON.parse(JSON.stringify(core)) as LiveGameCore;
}

function beginAction(g: LiveGame): { draft: LiveGameCore; history: LiveGameCore[] } {
  const snapshot = cloneCore(g);
  const draft = JSON.parse(JSON.stringify(snapshot)) as LiveGameCore;
  return { draft, history: [...g.history, snapshot].slice(-MAX_UNDO) };
}

function commit(draft: LiveGameCore, history: LiveGameCore[]): LiveGame {
  draft.updatedAt = new Date().toISOString();
  return { ...draft, history };
}

let eventCounter = 0;

function pushEvent(draft: LiveGameCore, kind: LiveEventKind, text: string): void {
  eventCounter += 1;
  draft.events.push({
    id: `e-${Date.now().toString(36)}-${eventCounter}`,
    ts: new Date().toISOString(),
    inning: draft.inning,
    half: draft.half,
    team: battingTeam(draft),
    kind,
    text,
  });
}

function scoreRun(draft: LiveGameCore, runner: LiveRunner): void {
  if (runner.kind === "us") {
    draft.us += 1;
    pushEvent(draft, "run", `${runnerLabel(runner)} scored`);
  } else {
    draft.them += 1;
    pushEvent(draft, "run", "Opponent run scored");
  }
}

/**
 * Put a runner on a base. If the base is occupied, the occupant is force-pushed
 * one base ahead (chaining), and anyone pushed past 3rd scores. This is pure
 * force logic — used for walks, where a runner on 2nd with 1st empty holds.
 */
function placeRunner(draft: LiveGameCore, base: number, runner: LiveRunner): void {
  if (base > 2) {
    scoreRun(draft, runner);
    return;
  }
  const occupant = draft.bases[base as BaseIndex];
  draft.bases[base as BaseIndex] = runner;
  if (occupant) placeRunner(draft, base + 1, occupant);
}

/**
 * Advance the runner on `from` to `dest` (3+ = home, scores). Runners can never
 * pass each other, so any lead runner on a base the mover reaches or passes is
 * swept one base beyond the mover's destination first — lead-most first, so a
 * bases-loaded "runner on 2nd scored" scores the runner on 3rd ahead of her.
 */
function sweepAdvance(draft: LiveGameCore, from: number, dest: number): void {
  const runner = draft.bases[from as BaseIndex];
  if (!runner) return;
  draft.bases[from as BaseIndex] = null;
  for (let b = Math.min(dest, 2); b > from; b--) {
    if (draft.bases[b as BaseIndex]) sweepAdvance(draft, b, dest + 1);
  }
  if (dest >= 3) {
    scoreRun(draft, runner);
  } else {
    draft.bases[dest as BaseIndex] = runner;
  }
}

// ─── Actions ──────────────────────────────────────────────────────────────────

export function createGame(order: LiveBatter[], weBatFirst: boolean): LiveGame {
  const now = new Date().toISOString();
  const game: LiveGame = {
    status: "live",
    startedAt: now,
    updatedAt: now,
    weBatFirst,
    inning: 1,
    half: "top",
    outs: 0,
    us: 0,
    them: 0,
    bases: [null, null, null],
    battingOrder: order,
    originalOrder: JSON.parse(JSON.stringify(order)) as LiveBatter[],
    nextBatterIdx: 0,
    events: [],
    history: [],
  };
  pushEvent(
    game,
    "info",
    `Game started — ${weBatFirst ? US_LABEL : "opponent"} bats first`
  );
  return game;
}

/** Resolve the current batter's plate appearance (our half only). */
export function recordBatterResult(g: LiveGame, result: BatterResult): LiveGame {
  const { draft, history } = beginAction(g);
  const batter = currentBatter(draft);
  if (!batter) return g;
  const runner: LiveRunner = { kind: "us", ...batter };
  const label = runnerLabel(runner);

  switch (result) {
    case "out":
      draft.outs += 1;
      pushEvent(draft, "out", `${label} out at bat`);
      break;
    case "homer":
      pushEvent(draft, "play", `${label} — home run!`);
      // Lead runners score first, then the batter.
      for (const idx of [2, 1, 0] as const) {
        const r = draft.bases[idx];
        if (r) {
          draft.bases[idx] = null;
          scoreRun(draft, r);
        }
      }
      scoreRun(draft, runner);
      break;
    case "walk":
      pushEvent(draft, "play", `${label} walked`);
      placeRunner(draft, 0, runner);
      break;
    case "single":
    case "double":
    case "triple": {
      // Every runner advances the same number of bases as the batter,
      // lead-most first; anyone pushed past 3rd scores.
      const n = result === "single" ? 1 : result === "double" ? 2 : 3;
      pushEvent(draft, "play", `${label} ${result}d`);
      for (let b = 2; b >= 0; b--) {
        if (draft.bases[b as BaseIndex]) sweepAdvance(draft, b, b + n);
      }
      draft.bases[(n - 1) as BaseIndex] = runner;
      break;
    }
  }

  draft.nextBatterIdx = (draft.nextBatterIdx + 1) % draft.battingOrder.length;
  return commit(draft, history);
}

/**
 * Push the current batter two spots down the order — e.g. she has to step out,
 * so the coach wants a live batter up AND one on deck ahead of her. Only the
 * working `battingOrder` is reordered (the two batters behind her each move up
 * one); `originalOrder` is untouched, so `switchSides` returns her to her real
 * slot next inning. The pointer doesn't advance — the next batter is now up.
 * No-op with fewer than 3 batters. Undoable like any other action.
 */
export function pushBatterDown(g: LiveGame): LiveGame {
  const n = g.battingOrder.length;
  if (n < 3) return g;
  const { draft, history } = beginAction(g);
  // Back-fill for a game that started before this feature, so the reset
  // baseline captures the true pre-push order.
  if (!draft.originalOrder) {
    draft.originalOrder = JSON.parse(JSON.stringify(draft.battingOrder)) as LiveBatter[];
  }
  const i = draft.nextBatterIdx % n;
  const moved = draft.battingOrder[i];
  const PUSH = 2;
  // Left-rotate the window of the next (PUSH + 1) batters by one spot.
  for (let j = 0; j < PUSH; j++) {
    draft.battingOrder[(i + j) % n] = draft.battingOrder[(i + j + 1) % n];
  }
  draft.battingOrder[(i + PUSH) % n] = moved;
  pushEvent(draft, "info", `${batterLabel(moved)} moved down in the order`);
  return commit(draft, history);
}

/** Move a runner ahead. `to` is a base index (1 or 2) or 3 meaning home (scores). */
export function moveRunner(g: LiveGame, from: BaseIndex, to: 1 | 2 | 3): LiveGame {
  const { draft, history } = beginAction(g);
  const runner = draft.bases[from];
  if (!runner || to <= from) return g;
  if (to !== 3) {
    pushEvent(draft, "play", `${runnerLabel(runner)} to ${BASE_NAMES[to]}`);
  }
  sweepAdvance(draft, from, to);
  return commit(draft, history);
}

export function runnerOut(g: LiveGame, from: BaseIndex): LiveGame {
  const { draft, history } = beginAction(g);
  const runner = draft.bases[from];
  if (!runner) return g;
  draft.bases[from] = null;
  draft.outs += 1;
  pushEvent(draft, "out", `${runnerLabel(runner)} out on the bases`);
  return commit(draft, history);
}

/** Their half: drop an anonymous runner on an empty base. */
export function addOpponentRunner(g: LiveGame, base: BaseIndex): LiveGame {
  if (g.bases[base]) return g;
  const { draft, history } = beginAction(g);
  draft.bases[base] = { kind: "them" };
  pushEvent(draft, "play", `Opponent runner on ${BASE_NAMES[base]}`);
  return commit(draft, history);
}

/** Their half shortcut: +1 run for the batting team without touching bases. */
export function manualRun(g: LiveGame): LiveGame {
  const { draft, history } = beginAction(g);
  if (battingTeam(draft) === "us") {
    draft.us += 1;
    pushEvent(draft, "run", `${US_LABEL} run scored`);
  } else {
    draft.them += 1;
    pushEvent(draft, "run", "Opponent run scored");
  }
  return commit(draft, history);
}

/** Their half: an out we don't attribute to a specific runner. */
export function recordTeamOut(g: LiveGame): LiveGame {
  const { draft, history } = beginAction(g);
  draft.outs += 1;
  pushEvent(
    draft,
    "out",
    battingTeam(draft) === "us" ? "Out" : "Opponent out"
  );
  return commit(draft, history);
}

/** End the half-inning: clear bases, reset outs, flip sides. Batting order position persists. */
export function switchSides(g: LiveGame): LiveGame {
  const { draft, history } = beginAction(g);
  pushEvent(draft, "info", `End of ${halfLabel(draft.inning, draft.half)}`);
  if (draft.half === "top") {
    draft.half = "bottom";
  } else {
    draft.half = "top";
    draft.inning += 1;
  }
  draft.outs = 0;
  draft.bases = [null, null, null];
  // A push only reorders the working lineup for the current inning. Restore the
  // pristine order, but resume from whoever is genuinely up next — so if the
  // inning ends while a girl is still pushed down, the reset never makes anyone
  // bat twice or get skipped across the break.
  if (draft.originalOrder && draft.battingOrder.length > 0) {
    const nextUp = draft.battingOrder[draft.nextBatterIdx % draft.battingOrder.length];
    draft.battingOrder = JSON.parse(JSON.stringify(draft.originalOrder)) as LiveBatter[];
    const resumeIdx = draft.battingOrder.findIndex((b) => b.playerId === nextUp.playerId);
    if (resumeIdx >= 0) draft.nextBatterIdx = resumeIdx;
  }
  return commit(draft, history);
}

export function finalizeGame(g: LiveGame): LiveGame {
  const { draft, history } = beginAction(g);
  draft.status = "final";
  pushEvent(draft, "info", `Final — ${US_LABEL} ${draft.us}, ${THEM_LABEL} ${draft.them}`);
  return commit(draft, history);
}

export function undo(g: LiveGame): LiveGame {
  const prev = g.history[g.history.length - 1];
  if (!prev) return g;
  const restored = JSON.parse(JSON.stringify(prev)) as LiveGameCore;
  return { ...restored, history: g.history.slice(0, -1) };
}
