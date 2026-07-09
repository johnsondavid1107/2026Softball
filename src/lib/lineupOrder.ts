/**
 * Shared localStorage helpers for the coach's batting-order rotation.
 * Used by the admin Lineup tab (rotation UI) and the Live tab (snapshotting
 * the batting order at game start).
 */

import type { Player } from "./players";

export const LINEUP_LS_KEY = "afc-lineup-order";

/** Read saved player-ID order from localStorage. Returns null if nothing saved. */
export function loadStoredOrder(): string[] | null {
  try {
    const raw = localStorage.getItem(LINEUP_LS_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as string[];
  } catch {
    return null;
  }
}

/** Persist current player-ID order to localStorage. */
export function saveOrderToStorage(players: Player[]) {
  try {
    localStorage.setItem(LINEUP_LS_KEY, JSON.stringify(players.map((p) => p.id)));
  } catch { }
}

/**
 * Apply a saved ID order to a freshly fetched player list.
 * - Players in the saved order appear first (in that order).
 * - Any new players not in the saved order are appended sorted by jersey number.
 */
export function applyStoredOrder(fetched: Player[], savedIds: string[]): Player[] {
  const byId = Object.fromEntries(fetched.map((p) => [p.id, p]));
  const ordered = savedIds.filter((id) => byId[id]).map((id) => byId[id]);
  const savedSet = new Set(savedIds);
  const newPlayers = fetched
    .filter((p) => !savedSet.has(p.id))
    .sort((a, b) => a.jerseyNumber - b.jerseyNumber);
  return [...ordered, ...newPlayers];
}
