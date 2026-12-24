/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * make_site end to end, short of a browser: the tool's link is unpacked by
 * the /make/ page's own code (public/make/payload.js), zipped by its zip
 * writer, and the zip is read by HAXcms's own site zip importer from
 * haxcms-nodejs main.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  readPayload,
  siteEntries,
  PayloadError,
} from "../public/make/payload.js";
import { zipStore } from "../public/make/zip.js";
import { themeByElement } from "../src/data.js";
import { LONG_LINK } from "../src/server.js";
import { LIMITS, buildSite, makeLink, SiteInputError } from "../src/site.js";
import { callTool, haxcmsNodejs } from "./helpers.mjs";

const SITE = {
  title: "Pizza Night Club",
  description: "A club that meets every Friday for pizza.",
  theme: "polaris-flex-theme",
  pages: [
    {
      title: "Home",
      html: "<p>Welcome! We meet <strong>Fridays</strong>.</p>",
    },
    {
      title: "Events",
      html: "<h2>This month</h2><ul><li>Margherita night</li></ul>",
    },
    { title: "Spring events", html: "<p>Outdoor oven season.</p>", parent: 1 },
    {
      title: "Spring events",
      html: "<p>A second page with the same title.</p>",
      parent: 1,
    },
    {
      title: "Watch",
      html: '<video-player source="https://www.youtube.com/watch?v=dQw4w9WgXcQ"></video-player>',
    },
  ],
};

async function makeSite(args) {
  const result = await callTool("make_site", args);
  assert.ok(!result.isError, result.content && result.content[0].text);
  return result.structuredContent;
}

test("make_site returns a /make/ link with the site in the fragment", async () => {
  const out = await makeSite(SITE);
  const url = new URL(out.openUrl);
  assert.equal(url.origin + url.pathname, "https://mcp.hax.cloud/make/");
  assert.equal(url.search, "");
  assert.ok(url.hash.length > 10);
  assert.equal(out.theme, "polaris-flex-theme");
  assert.equal(out.siteName, "pizza-night-club");
  assert.deepEqual(
    out.pages,
    SITE.pages.map((p) => p.title),
  );
});

test("the /make/ page reads the link back: outline, slugs, parents, pages", async () => {
  const out = await makeSite(SITE);
  const payload = await readPayload(new URL(out.openUrl).hash);
  assert.equal(payload.kit, "polaris-flex-theme");
  const items = payload.site.items;
  assert.equal(items.length, 5);
  assert.deepEqual(
    items.map((i) => i.slug),
    [
      "home",
      "events",
      "events/spring-events",
      "events/spring-events-2",
      "watch",
    ],
  );
  assert.equal(items[2].parent, items[1].id);
  assert.equal(items[2].indent, 1);
  assert.deepEqual(
    items.map((i) => i.order),
    [0, 1, 0, 1, 2],
  );
  assert.equal(payload.site.metadata.theme.element, "polaris-flex-theme");
  assert.equal(payload.site.metadata.site.name, "pizza-night-club");
  assert.equal(payload.files[items[4].location], SITE.pages[4].html);
});

test("HAXcms's own import rules accept the site", async (t) => {
  const hn = haxcmsNodejs();
  if (!hn) {
    t.skip("no haxcms-nodejs checkout (see test/helpers.mjs)");
    return;
  }
  const out = await makeSite(SITE);
  const payload = await readPayload(new URL(out.openUrl).hash);
  const zip = zipStore(siteEntries(payload));
  const check = hn.siteCheck.checkHaxSite({
    siteJson: payload.site,
    files: ["site.json"].concat(Object.keys(payload.files)),
    zipBytes: zip.byteLength,
  });
  assert.deepEqual(
    check.problems.filter((p) => p.level !== "warning"),
    [],
  );
  assert.equal(check.ok, true);

  // and HAXcms's site zip importer reads the zip the page builds
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "hax-mcp-zip-"));
  try {
    const read = await hn.siteZip.readSiteZip(Buffer.from(zip), staging);
    const asText = JSON.stringify(read);
    for (const page of SITE.pages) {
      assert.ok(
        asText.includes(JSON.stringify(page.html).slice(1, -1)),
        page.title,
      );
    }
    assert.ok(asText.includes("Pizza Night Club"));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
});

test("make_site uses the default theme when none is given", async () => {
  const out = await makeSite({
    title: "Solo",
    pages: [{ title: "Home", html: "<p>Hi</p>" }],
  });
  assert.equal(out.theme, "clean-one");
});

test("make_site explains what is wrong instead of failing", async () => {
  const cases = [
    [{ ...SITE, theme: "no-such-theme" }, /list_themes/],
    [{ ...SITE, pages: [{ title: "A", html: "", parent: 0 }] }, /earlier page/],
    [
      {
        ...SITE,
        pages: [
          { title: "A", html: "" },
          { title: "B", html: "", parent: 5 },
        ],
      },
      /earlier page/,
    ],
  ];
  for (const [args, message] of cases) {
    const result = await callTool("make_site", args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, message);
  }
});

test("make_site refuses pages nested deeper than the menu allows", () => {
  const pages = [{ title: "Top", html: "" }];
  for (let i = 1; i <= LIMITS.maxDepth + 1; i++) {
    pages.push({ title: "Level " + i, html: "", parent: i - 1 });
  }
  assert.throws(
    () => buildSite({ title: "Deep", pages }, themeByElement),
    (e) => e instanceof SiteInputError && /levels deep/.test(e.message),
  );
});

test("a site too big for a link is refused with what to do", () => {
  // random-ish text does not compress
  let html = "";
  let seed = 7;
  while (html.length < LIMITS.maxPageHtml - 10) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    html += seed.toString(36);
  }
  const built = buildSite(
    { title: "Big", pages: [1, 2, 3].map((n) => ({ title: "P" + n, html })) },
    themeByElement,
  );
  assert.throws(
    () => makeLink("https://mcp.hax.cloud", built, "clean-one"),
    (e) =>
      e instanceof SiteInputError && /fewer or shorter pages/.test(e.message),
  );
});

test("the /make/ page refuses damaged or foreign links", async () => {
  const out = await makeSite(SITE);
  const good = new URL(out.openUrl).hash.slice(1);
  for (const bad of ["", "#", "%%%", good.slice(0, good.length / 2)]) {
    await assert.rejects(
      readPayload(bad),
      PayloadError,
      JSON.stringify(bad.slice(0, 10)),
    );
  }
  // a file that is not one of the site's pages
  const { deflateRawSync } = await import("node:zlib");
  const payload = await readPayload(good);
  const sneaky = deflateRawSync(
    Buffer.from(
      JSON.stringify({
        v: 1,
        site: payload.site,
        files: { ...payload.files, "custom/build/custom.es6.js": "alert(1)" },
      }),
    ),
  ).toString("base64url");
  await assert.rejects(readPayload(sneaky), /not one of its pages/);
  // another version
  const future = deflateRawSync(Buffer.from(JSON.stringify({ v: 2 }))).toString(
    "base64url",
  );
  await assert.rejects(readPayload(future), /different version/);
});

test("make_site gives its link as a resource_link and says how long it is", async () => {
  const result = await callTool("make_site", SITE);
  const out = result.structuredContent;
  assert.equal(out.linkLength, out.openUrl.length);
  assert.equal(out.warning, undefined);
  const link = result.content.find((c) => c.type === "resource_link");
  assert.equal(link.uri, out.openUrl);
  assert.equal(link.mimeType, "text/html");
});

test("make_site warns about a link too long to copy safely", async () => {
  // varied words, so the page doesn't deflate to nothing
  const words =
    "course learner module week reading activity quiz video lab project rubric outcome feedback syllabus".split(
      " ",
    );
  let n = 7;
  const text = () =>
    Array.from({ length: 400 }, () => {
      n = (n * 16807) % 2147483647;
      return words[n % words.length];
    }).join(" ");
  const pages = Array.from({ length: 10 }, (_, i) => ({
    title: "Week " + (i + 1),
    html: "<p>" + text() + ".</p><p>" + text() + ".</p>",
  }));
  const result = await callTool("make_site", { title: "Long course", pages });
  const out = result.structuredContent;
  assert.ok(out.linkLength > LONG_LINK, String(out.linkLength));
  assert.match(out.warning, /characters long/);
  assert.match(out.warning, /smaller first version/);
  assert.match(result.content[0].text, /copy it exactly/);
});
