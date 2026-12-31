/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * Which addresses are code. check_site reads this file as it is; the in-chat
 * preview gets a copy (scripts/build-public.mjs), so both apply one rule.
 */

/**
 * The scheme of an address that a browser would run or draw as a page:
 * "javascript", "vbscript" or "data", else "".
 *
 * Browsers ignore control characters and spaces before a scheme, and tabs and
 * line breaks inside it, so none of them count here either.
 * @param {string} value an attribute value
 */
export function codeScheme(value) {
  let start = "";
  for (const character of String(value ?? "")) {
    if (character > " ") {
      start += character;
      if (character === ":" || start.length > 11) {
        break;
      }
    }
  }
  const match = /^(javascript|vbscript|data):$/i.exec(start);
  return match ? match[1].toLowerCase() : "";
}
