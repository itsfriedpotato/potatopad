"use client";

import { createContext, useContext } from "react";

/**
 * The value each block is currently producing, keyed by canvas node id.
 *
 * This exists because "wired" is a useless thing to show someone. A field that
 * has a wire in it used to read the literal word `wired`, which told you the
 * connection existed and nothing about whether it was doing what you wanted —
 * so wiring a yes/no comparison into a fee looked identical to wiring a real
 * percentage in, and the fee silently became 0.0001%.
 *
 * Showing the number flowing through the wire makes that mistake visible the
 * instant it is made, without reading a warning.
 */
export interface LiveValues {
  /** Node id -> the value that block output on the sample trade. */
  byNode: Map<string, bigint>;
  /** Node id -> what that output is measured in ("blocks", "yes/no", …). */
  unitByNode: Map<string, string>;
  /** Label for the sample trade the values were computed on. */
  scenario: string;
}

export const LiveValuesContext = createContext<LiveValues>({
  byNode: new Map(),
  unitByNode: new Map(),
  scenario: "",
});

export const useLiveValues = () => useContext(LiveValuesContext);

/**
 * Format a raw graph value for a field, given how that field is read.
 * Percent params are stored as pips, so 250000 has to read back as "25".
 */
export function formatLive(value: bigint | undefined, unit: string): string {
  if (value === undefined) return "-";
  if (unit === "percent") return String(Number((Number(value) / 10_000).toFixed(4)));
  if (unit === "bps") return value.toString();
  return value.toString();
}
