/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
// What the in-chat preview draws: the page rules in public/preview/clean.js,
// run with the DOMPurify the preview ships.
import assert from "node:assert/strict";
import { test } from "node:test";
import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";
import { createClean } from "../public/preview/clean.js";
import { codeScheme } from "../src/address.js";
import { callTool } from "./helpers.mjs";

// eslint-disable-next-line no-restricted-syntax -- jsdom's own name for it
const dom = new JSDOM("").window;
const clean = createClean(createDOMPurify(dom), codeScheme);

function cleaned(html) {
  const box = dom.document.createElement("div");
  box.append(clean(html));
  return box;
}

// each is the same address to a browser
const CODE_ADDRESSES = [
  "javascript:x()",
  " JavaScript:x()",
  "java&#9;script:x()",
  "java&#10;script:x()",
  "java&#13;script:x()",
  "&#1;javascript:x()",
  "javascript&#9;:x()",
  "vb&#9;script:x",
  "da&#9;ta:text/html,x",
];

test("no code address is left on a HAX element or a link, however it is written", () => {
  for (const address of CODE_ADDRESSES) {
    const box = cleaned(
      `<simple-cta label="Go" link="${address}"></simple-cta><a href="${address}">Go</a>`,
    );
    const cta = box.querySelector("simple-cta");
    assert.equal(cta.getAttribute("label"), "Go");
    assert.equal(cta.hasAttribute("link"), false, address);
    assert.equal(box.querySelector("a").hasAttribute("href"), false, address);
  }
});

test("ordinary addresses and text are kept", () => {
  for (const link of [
    "https://hax.psu.edu/",
    "http://example.org/a?b=javascript:c",
    "mailto:a@example.org",
    "pages/welcome",
    "#top",
    "Learn javascript: part 1",
  ]) {
    const cta = cleaned(`<simple-cta link="${link}"></simple-cta>`);
    assert.equal(cta.firstChild.getAttribute("link"), link);
  }
});

test("a HAX question keeps its answers", () => {
  const box = cleaned(
    '<multiple-choice question="Up?"><input value="Bull" data-correct="true"><input value="Bear"></multiple-choice>',
  );
  const [right, wrong] = box.querySelectorAll("multiple-choice > input");
  assert.equal(right.getAttribute("value"), "Bull");
  assert.equal(right.getAttribute("data-correct"), "true");
  assert.equal(wrong.getAttribute("value"), "Bear");
});

test("tags that run or load something, and event handlers, are removed", () => {
  for (const tag of [
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "form",
    "base",
    "link",
    "meta",
  ]) {
    assert.equal(
      cleaned(`<p>a</p><${tag} src="x"></${tag}>`).querySelector(tag),
      null,
      tag,
    );
  }
  const box = cleaned(
    '<p onclick="x()">a</p><video-player onclick="x()"></video-player>',
  );
  assert.equal(box.innerHTML, "<p>a</p><video-player></video-player>");
});

test("check_site reports a code address in any attribute", async () => {
  const problems = async (html) =>
    (
      await callTool("check_site", { pages: [{ title: "A", html }] })
    ).structuredContent.problems.filter((p) => / address/.test(p.message));
  const [found] = await problems(
    '<simple-cta label="Go" link="java&#9;script:x()"></simple-cta>',
  );
  assert.equal(found.severity, "error");
  assert.match(found.message, /The link of <simple-cta> is a javascript:/);
  // text that only looks like one
  assert.deepEqual(
    await problems('<simple-cta label="Data: what it is"></simple-cta>'),
    [],
  );
});
