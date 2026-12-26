// Copyright 2026 Peter Cheng
// Licensed under the Apache License, Version 2.0

/**
 * Backtick stripping helpers.
 *
 * GHAS Code Scanning alert #17 (js/polynomial-redos): the old
 * `/^`+|`+$/g` alternation backtracks polynomially on backtick-heavy
 * uncontrolled input. Both helpers below are single-pass linear scans.
 */

/**
 * Strip leading and trailing backtick runs in linear time.
 *
 * Semantics match the old `/^`+|`+$/g` replacement:
 * - only complete leading/trailing runs are removed;
 * - an all-backtick string becomes the empty string;
 * - interior backticks are preserved.
 */
export function stripBackticks(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && s[start] === "`") start++;
  while (end > start && s[end - 1] === "`") end--;
  return s.slice(start, end);
}

/**
 * Strip a Markdown code fence from a JSON payload in linear time.
 *
 * Semantics match the old `payload.replace(/^```(json)?|```$/g, "")`:
 * - a leading run starting with exactly three backticks loses those three
 *   backticks, and the immediately following lowercase `json` tag (if any);
 * - a trailing run loses the last three backticks;
 * - a leading run longer than three backticks only loses three (the regex
 *   matched `^` + three backticks; the remaining backticks stay).
 */
export function stripCodeFence(s: string): string {
  let out = s;
  if (out.startsWith("```")) {
    out = out.slice(3);
    if (out.startsWith("json")) out = out.slice(4);
  }
  if (out.endsWith("```")) out = out.slice(0, -3);
  return out;
}
