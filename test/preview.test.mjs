/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
// make_site's in-chat preview (MCP Apps): the tool names its ui:// resource,
// the resource is a fixed page that loads only from this server and the HAX
// CDN, and the result carries what the preview draws.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { elementByTag } from "../src/data.js";
import { IMPORT_PATH, PREVIEW_URI, elementImports } from "../src/preview.js";
import { ROOT, callTool, rpc } from "./helpers.mjs";

const PAGES = [
  {
    title: "Welcome",
    html: '<p>Hi</p><video-player source="https://www.youtube.com/watch?v=LrS7dqokTLE"></video-player>',
  },
  {
    title: "Quiz",
    html: '<multiple-choice question="Up?"><input value="Bull" data-correct="true"><input value="Bear"></multiple-choice><not-hax></not-hax>',
    parent: 0,
  },
];

test("make_site names its preview, and the preview resource is an MCP App", async () => {
  const { tools } = await rpc("tools/list");
  const make = tools.find((t) => t.name === "make_site");
  assert.equal(make._meta.ui.resourceUri, PREVIEW_URI);
  const { resources } = await rpc("resources/list");
  assert.ok(resources.some((r) => r.uri === PREVIEW_URI));
  const { contents } = await rpc("resources/read", { uri: PREVIEW_URI });
  assert.equal(contents.length, 1);
  const [page] = contents;
  assert.equal(page.mimeType, "text/html;profile=mcp-app");
  // the page holds no site, and loads one script, from this server
  const scripts = [...page.text.matchAll(/<script[^>]*src="([^"]+)"/g)].map(
    (m) => m[1],
  );
  assert.deepEqual(scripts, ["https://mcp.hax.cloud/preview/preview.js"]);
  assert.doesNotMatch(page.text, /<script(?![^>]*src=)/);
  const csp = page._meta.ui.csp;
  assert.deepEqual(csp.resourceDomains, [
    "https://mcp.hax.cloud",
    "https://cdn.hax.cloud",
  ]);
  assert.deepEqual(csp.connectDomains, ["https://cdn.hax.cloud"]);
});

test("make_site's result carries the preview; the text the model reads doesn't", async () => {
  const result = await callTool("make_site", {
    title: "Bulls and Bears",
    theme: "training-theme",
    pages: PAGES,
  });
  const { preview, openUrl } = result.structuredContent;
  assert.match(openUrl, /^https:\/\/mcp\.hax\.cloud\/make\/#/);
  assert.equal(preview.title, "Bulls and Bears");
  assert.equal(preview.theme.element, "training-theme");
  assert.equal(preview.theme.name, "Training");
  assert.deepEqual(
    preview.pages.map((p) => [p.title, p.depth]),
    [
      ["Welcome", 0],
      ["Quiz", 1],
    ],
  );
  assert.equal(preview.pages[1].html, PAGES[1].html);
  assert.ok(preview.imports.includes("@haxtheweb/d-d-d/d-d-d.js"));
  assert.ok(
    preview.imports.some((i) => i.startsWith("@haxtheweb/video-player/")),
  );
  assert.ok(
    preview.imports.some((i) => i.startsWith("@haxtheweb/multiple-choice/")),
  );
  // the text names the link, not every page's HTML again
  assert.match(result.content[0].text, /openUrl/);
  assert.doesNotMatch(result.content[0].text, /data-correct/);
});

test("the preview loads only HAX element modules from the element list", () => {
  const imports = elementImports(
    ["<video-player></video-player><evil-thing></evil-thing><VIDEO-PLAYER>"],
    elementByTag,
  );
  assert.equal(imports.length, 2);
  assert.ok(imports.every((i) => IMPORT_PATH.test(i)));
  assert.ok(!IMPORT_PATH.test("https://evil.example/x.js"));
  assert.ok(!IMPORT_PATH.test("@haxtheweb/x/../../evil.js"));
  assert.ok(!IMPORT_PATH.test("@other/x/x.js"));
});

test("the preview script keeps the rules SECURITY.md states", () => {
  const source = fs.readFileSync(
    path.join(ROOT, "public", "preview", "preview.js"),
    "utf8",
  );
  // page HTML is drawn only through clean() (test/clean.test.mjs runs it)
  assert.match(source, /clean = createClean\(DOMPurify, codeScheme\)/);
  assert.doesNotMatch(source, /\.innerHTML\s*=/);
  // elements only from the HAX CDN, Open in Make only to this server's /make/
  assert.match(source, /const CDN = "https:\/\/cdn\.hax\.cloud\//);
  assert.match(source, /link\.pathname === "\/make\/"/);
});
