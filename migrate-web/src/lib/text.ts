/**
 * Token names and symbols come from contracts anyone can deploy, so they are untrusted text. React renders strings as text
 * nodes (never HTML); this also removes control characters and the Unicode bidirectional overrides and isolates that can make
 * "KAIRO" read as something else, and caps the length.
 */
const UNSAFE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g;

export function plainText(value: unknown, max = 32): string {
  const s = typeof value === "string" ? value : String(value ?? "");
  const cleaned = s.replace(UNSAFE, "");
  return cleaned.length > max ? `${cleaned.slice(0, max)}…` : cleaned;
}
