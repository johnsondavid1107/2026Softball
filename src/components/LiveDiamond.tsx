"use client";

import type { LiveRunner } from "@/lib/liveGame";

/**
 * The ball diamond. Renders 1st/2nd/3rd with runner chips — our girls as gold
 * chips with jersey number + name, opponents as gray dots. In interactive mode
 * (coach) each base is a big tap target; read-only mode (parents) draws the
 * same picture with no handlers.
 */

type Bases = [LiveRunner | null, LiveRunner | null, LiveRunner | null];

// viewBox coordinates for each base center: [1st, 2nd, 3rd]
const BASE_POS: [number, number][] = [
  [206, 104], // 1st
  [120, 30],  // 2nd
  [34, 104],  // 3rd
];
const HOME_POS: [number, number] = [120, 178];

export function LiveDiamond({
  bases,
  onBaseTap,
  showPlaceHints = false,
}: {
  bases: Bases;
  /** Tap handler per base index (0=1st, 1=2nd, 2=3rd). Omit for read-only. */
  onBaseTap?: (base: 0 | 1 | 2) => void;
  /** Show a faint "+" on empty bases (coach mode affordance). */
  showPlaceHints?: boolean;
}) {
  return (
    <svg
      viewBox="0 -18 240 218"
      className="w-full font-sans"
      role="img"
      aria-label="Base runners diamond"
    >
      {/* Infield */}
      <path
        d={`M${HOME_POS[0]},${HOME_POS[1]} L${BASE_POS[0][0]},${BASE_POS[0][1]} L${BASE_POS[1][0]},${BASE_POS[1][1]} L${BASE_POS[2][0]},${BASE_POS[2][1]} Z`}
        fill="#1d5a36"
        fillOpacity={0.07}
        stroke="#1d5a36"
        strokeOpacity={0.25}
        strokeWidth={1.5}
      />

      {/* Home plate */}
      <rect
        x={HOME_POS[0] - 9}
        y={HOME_POS[1] - 9}
        width={18}
        height={18}
        transform={`rotate(45 ${HOME_POS[0]} ${HOME_POS[1]})`}
        fill="#ffffff"
        stroke="#1d5a36"
        strokeOpacity={0.35}
        strokeWidth={1.5}
      />

      {[0, 1, 2].map((i) => {
        const [cx, cy] = BASE_POS[i];
        const runner = bases[i as 0 | 1 | 2];
        const interactive = Boolean(onBaseTap);
        // Name label: below the chip for 1st/3rd, above for 2nd (keeps it off the baselines)
        const labelY = i === 1 ? cy - 26 : cy + 32;

        return (
          <g
            key={i}
            onClick={interactive ? () => onBaseTap!(i as 0 | 1 | 2) : undefined}
            className={interactive ? "cursor-pointer" : undefined}
          >
            {/* Oversized invisible tap target (~44px on a 375px screen) */}
            {interactive && <circle cx={cx} cy={cy} r={30} fill="transparent" />}

            {/* Base square */}
            <rect
              x={cx - 12}
              y={cy - 12}
              width={24}
              height={24}
              transform={`rotate(45 ${cx} ${cy})`}
              fill="#ffffff"
              stroke="#1d5a36"
              strokeOpacity={0.35}
              strokeWidth={1.5}
            />

            {runner ? (
              runner.kind === "us" ? (
                <>
                  <circle
                    cx={cx}
                    cy={cy}
                    r={16}
                    fill="#e8a922"
                    stroke="#0f3a21"
                    strokeWidth={1.5}
                  />
                  <text
                    x={cx}
                    y={cy}
                    dy="0.36em"
                    textAnchor="middle"
                    fontSize={13}
                    fontWeight={800}
                    fill="#0f3a21"
                  >
                    {runner.jersey}
                  </text>
                  <text
                    x={cx}
                    y={labelY}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={700}
                    fill="#0f3a21"
                    stroke="#fbf7e8"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {runner.name}
                  </text>
                </>
              ) : (
                <circle
                  cx={cx}
                  cy={cy}
                  r={13}
                  fill="#9ca3af"
                  stroke="#6b7280"
                  strokeWidth={1.5}
                />
              )
            ) : (
              showPlaceHints && (
                <text
                  x={cx}
                  y={cy}
                  dy="0.36em"
                  textAnchor="middle"
                  fontSize={15}
                  fontWeight={700}
                  fill="#1d5a36"
                  fillOpacity={0.35}
                >
                  +
                </text>
              )
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** Three out dots — filled red per recorded out. */
export function OutsDots({ outs }: { outs: number }) {
  return (
    <span className="inline-flex items-center gap-1.5" aria-label={`${outs} outs`}>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className={
            i < outs
              ? "h-2.5 w-2.5 rounded-full bg-red-500"
              : "h-2.5 w-2.5 rounded-full border border-team-green/30 bg-white"
          }
        />
      ))}
    </span>
  );
}
