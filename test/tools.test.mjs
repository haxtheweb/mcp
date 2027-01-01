/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { skeletons, themes } from "../src/data.js";
import { callTool, rpc } from "./helpers.mjs";

test("initialize names the server and gives instructions", async () => {
  const result = await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  assert.equal(result.serverInfo.name, "hax");
  assert.ok(result.capabilities.tools);
  assert.match(result.instructions, /make_site/);
});

test("every tool has a title, description, schemas and safe annotations", async () => {
  const { tools } = await rpc("tools/list");
  const names = tools.map((t) => t.name).sort();
  assert.deepEqual(names, [
    "check_site",
    "find_replacement",
    "get_element",
    "get_install_steps",
    "list_kits",
    "list_skeletons",
    "list_themes",
    "make_site",
    "map_hooks",
    "remix_site",
    "search_docs",
    "search_elements",
    "start_from_kit",
    "start_from_skeleton",
  ]);
  for (const tool of tools) {
    assert.ok(tool.title, tool.name + " title");
    assert.ok(tool.description && tool.description.length > 40, tool.name);
    assert.equal(tool.inputSchema.type, "object", tool.name);
    assert.equal(tool.outputSchema.type, "object", tool.name);
    assert.equal(tool.annotations.readOnlyHint, true, tool.name);
    assert.equal(tool.annotations.destructiveHint, false, tool.name);
    assert.equal(tool.annotations.openWorldHint, false, tool.name);
    assert.equal(typeof tool.annotations.idempotentHint, "boolean", tool.name);
  }
});

test("search_elements finds video-player for video", async () => {
  const result = await callTool("search_elements", {
    query: "video",
    limit: 5,
  });
  const { results, preferred } = result.structuredContent;
  assert.ok(results.length > 0);
  assert.equal(results[0].tag, "video-player");
  assert.ok(results.every((r) => r.haxCapable));
  assert.match(
    results[0].demo,
    /^https:\/\/webcomponents\.hax\.cloud\/\?element=video-player$/,
  );
  assert.ok(preferred.length > 0);
});

test("search_elements by exact tag puts that tag first", async () => {
  const result = await callTool("search_elements", { query: "a11y-collapse" });
  assert.equal(result.structuredContent.results[0].tag, "a11y-collapse");
});

test("search_elements says so when nothing matches", async () => {
  const result = await callTool("search_elements", { query: "zzqxv" });
  assert.equal(result.structuredContent.results.length, 0);
  assert.match(result.content[0].text, /No HAX elements matched/);
});

test("list_skeletons lists them all, and filters by category", async () => {
  const all = (await callTool("list_skeletons")).structuredContent.skeletons;
  assert.equal(all.length, skeletons.length);
  assert.ok(all.some((s) => s.machineName === "blog"));
  assert.ok(!all.some((s) => s.machineName === "default-starter"));
  const courses = (await callTool("list_skeletons", { category: "Course" }))
    .structuredContent.skeletons;
  assert.ok(courses.length > 0);
  assert.ok(courses.every((s) => s.category.includes("Course")));
});

test("list_skeletons offers its categories as a fixed list", async () => {
  const { tools } = await rpc("tools/list");
  const tool = tools.find((t) => t.name === "list_skeletons");
  const categories = tool.inputSchema.properties.category.enum;
  assert.ok(Array.isArray(categories) && categories.includes("Course"));
  assert.deepEqual(
    [...categories].sort(),
    [...new Set(skeletons.flatMap((s) => s.category))].sort(),
  );
  // anything else is refused before the tool runs
  const result = await callTool("list_skeletons", { category: "Spaceships" });
  assert.equal(result.isError, true);
});

test("start_from_skeleton links to Make with the skeleton and name", async () => {
  const result = await callTool("start_from_skeleton", {
    skeleton: "blog",
    siteName: "Coffee notes",
  });
  const url = new URL(result.structuredContent.openUrl);
  assert.equal(url.origin, "https://browser.hax.cloud");
  assert.equal(url.searchParams.get("skeleton"), "blog");
  assert.equal(url.searchParams.get("name"), "Coffee notes");
});

test("start_from_skeleton refuses a skeleton HAX does not have", async () => {
  const result = await callTool("start_from_skeleton", { skeleton: "nope" });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /list_skeletons/);
});

test("list_themes lists the themes and the default", async () => {
  const result = (await callTool("list_themes")).structuredContent;
  assert.equal(result.themes.length, Math.min(60, themes.length));
  assert.equal(result.defaultTheme, "clean-one");
  assert.ok(themes.some((t) => t.element === "clean-one"));
  const portfolio = (await callTool("list_themes", { query: "portfolio" }))
    .structuredContent.themes;
  assert.ok(portfolio.length > 0);
});

test("remix_site links to Make's import and drops query and fragment", async () => {
  const result = await callTool("remix_site", {
    url: "https://learn.hax.cloud/start-here?x=1#top",
  });
  const url = new URL(result.structuredContent.openUrl);
  assert.equal(url.origin, "https://browser.hax.cloud");
  assert.equal(
    url.searchParams.get("remix"),
    "https://learn.hax.cloud/start-here",
  );
});

test("remix_site refuses addresses that are not plain http(s)", async () => {
  for (const bad of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://user:pass@example.com/",
  ]) {
    const result = await callTool("remix_site", { url: bad }).catch((e) => ({
      isError: true,
      content: [{ text: e.message }],
    }));
    assert.equal(result.isError, true, bad);
  }
});

test("search_docs finds Learn and PRAW pages", async () => {
  const learn = (
    await callTool("search_docs", { query: "video", site: "learn" })
  ).structuredContent.results;
  assert.ok(learn.length > 0);
  assert.ok(
    learn.every(
      (d) => d.site === "learn" && d.url.startsWith("https://learn.hax.cloud/"),
    ),
  );
  const praw = (
    await callTool("search_docs", { query: "pillars", site: "praw" })
  ).structuredContent.results;
  assert.ok(praw.length > 0);
});

test("get_install_steps covers Make, the CLI and servers", async () => {
  const { options } = (await callTool("get_install_steps")).structuredContent;
  assert.equal(options.length, 3);
  assert.ok(
    options[1].steps.includes("npm install @haxtheweb/create --global"),
  );
});
