#!/usr/bin/env node
/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * Builds the search data the connector answers from, into data/*.json:
 *
 *   data/elements.json   webcomponents.hax.cloud/elements-catalog.json
 *   data/element-details.json
 *                        for each HAX-capable element: its haxProperties
 *                        (editor settings and demoSchema) from the HAX CDN,
 *                        and its custom-elements.json (attributes and slots)
 *                        from webcomponents master
 *   data/skeletons.json  haxcms-nodejs main, src/coreConfig/skeletons/*.json
 *   data/themes.json     haxcms-nodejs main, src/coreConfig/themes.json
 *   data/docs.json       Learn (learn.hax.cloud) and PRAW (hax.cloud, and
 *                        PRAW's llms.txt on GitHub): page titles, addresses
 *                        and one-line summaries
 *   data/kits.json       the Kits of the suppliers Make certifies
 *                        (browser.hax.cloud/kit-suppliers.json), each read
 *                        from its supplier's /.well-known/kit-supplier.json
 *                        and checked against kit-schema
 *   data/port.json       create main, src/lib/port: what replaces WordPress,
 *                        Drupal, Joomla and Grav plugins, and what their
 *                        hooks become (scripts/port-data.mjs)
 *
 * Run by `npm run build` (Vercel builds it on every deploy, and the nightly
 * workflow asks Vercel for a build of main). The server reads only these
 * files, so it never fetches anything while answering a request.
 *
 * Each source is fetched on its own. When one cannot be reached, its file is
 * left as it was (the copy committed in the repository) and the build goes
 * on; --strict makes any missed source fail the build instead.
 *
 * HAXCMS_NODEJS_DIR=<path> reads skeletons and themes from that haxcms-nodejs
 * checkout instead of cloning main.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  certifiedSuppliers,
  definitionUrl,
  supplierKits,
} from "./kit-data.mjs";
import { PORT_FILES, portData } from "./port-data.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const STRICT = process.argv.includes("--strict");
const FETCH_TIMEOUT_MS = 30000;
const MAX_BYTES = 8 * 1024 * 1024;
const CDN = "https://cdn.hax.cloud/cdn/build/es6/node_modules/";
const SUMMARY_MAX = 300;

const SOURCES = {
  elements: "https://webcomponents.hax.cloud/elements-catalog.json",
  haxcmsNodejs: "https://github.com/haxtheweb/haxcms-nodejs.git",
  learn: "https://learn.hax.cloud/",
  // hax.cloud redirects here
  hax: "https://www.hax.cloud/",
  prawLlms: "https://raw.githubusercontent.com/haxtheweb/praw/main/llms.txt",
  // the Kit suppliers Make certifies, as Make serves it
  kitSuppliers: "https://browser.hax.cloud/kit-suppliers.json",
  // the tables `hax port` answers from
  port: "https://raw.githubusercontent.com/haxtheweb/create/main/src/lib/port/",
  // each element's custom-elements.json, from webcomponents master
  // (elements/<package name>/custom-elements.json)
  webcomponents:
    "https://raw.githubusercontent.com/haxtheweb/webcomponents/master/elements/",
};

const missed = [];

function log(message) {
  process.stdout.write("[build-data] " + message + "\n");
}

async function get(url, kind) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    redirect: "follow",
  });
  if (!response.ok) {
    throw new Error(url + " answered " + response.status);
  }
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_BYTES) {
    throw new Error(url + " is larger than " + MAX_BYTES + " bytes");
  }
  const text = await response.text();
  if (text.length > MAX_BYTES) {
    throw new Error(url + " is larger than " + MAX_BYTES + " bytes");
  }
  return kind === "json" ? JSON.parse(text) : text;
}

function text(value, max) {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

function list(value) {
  return Array.isArray(value)
    ? value
        .filter((v) => typeof v === "string" && v.trim())
        .map((v) => v.trim())
    : [];
}

// an @haxtheweb/... asset path as a CDN address; http(s) addresses as given
function assetUrl(value) {
  if (typeof value !== "string" || value === "") {
    return null;
  }
  if (/^https:\/\//.test(value)) {
    return value;
  }
  if (/^@haxtheweb\/[A-Za-z0-9_./-]+$/.test(value) && !value.includes("..")) {
    return CDN + value;
  }
  return null;
}

function write(name, value) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(
    path.join(DATA, name),
    JSON.stringify(value, null, 2) + "\n",
    "utf8",
  );
  log("wrote data/" + name);
}

async function step(name, fn) {
  try {
    await fn();
  } catch (error) {
    missed.push(name);
    log(
      "could not refresh " +
        name +
        " (" +
        String((error && error.message) || error) +
        "); keeping the committed copy",
    );
  }
}

async function buildElements() {
  const catalog = await get(SOURCES.elements, "json");
  if (!catalog || !Array.isArray(catalog.elements)) {
    throw new Error("elements-catalog.json has no elements list");
  }
  const elements = catalog.elements
    .filter(
      (e) =>
        e &&
        typeof e.tag === "string" &&
        /^[a-z][a-z0-9-]*-[a-z0-9-]+$/.test(e.tag),
    )
    .map((e) => ({
      tag: e.tag,
      title: text(e.title, 120),
      description: text(e.description, 400),
      package: text(e.package, 200),
      import: text(e.import, 300),
      type: text(e.type, 20),
      haxCapable: e.haxCapable === true,
      tags: list(e.tags).slice(0, 20),
    }))
    .sort((a, b) => a.tag.localeCompare(b.tag));
  const preferred = Array.isArray(catalog.preferred)
    ? catalog.preferred
        .filter((p) => p && typeof p.tag === "string")
        .map((p) => ({ tag: p.tag, useFor: text(p.useFor, 200) }))
    : [];
  if (elements.length === 0) {
    throw new Error("elements-catalog.json listed no elements");
  }
  write("elements.json", { source: SOURCES.elements, preferred, elements });
}

// camelCase property names as the attributes HTML uses
function kebab(name) {
  return String(name).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
}

function escapeAttribute(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

// a working example of the element, from the first entry of its demoSchema:
// the markup HAX itself drops into a page when someone adds it
function demoSnippet(schema, tag) {
  const demo = Array.isArray(schema) ? schema[0] : null;
  if (!demo || demo.tag !== tag) {
    return "";
  }
  const attributes = [];
  for (const [name, value] of Object.entries(demo.properties || {})) {
    if (value === false || value === null || value === undefined) {
      continue;
    }
    if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(name)) {
      continue;
    }
    const attribute = kebab(name);
    if (value === true) {
      attributes.push(attribute);
    } else if (typeof value === "object") {
      attributes.push(
        attribute + '="' + escapeAttribute(JSON.stringify(value)) + '"',
      );
    } else {
      attributes.push(attribute + '="' + escapeAttribute(value) + '"');
    }
  }
  const content = typeof demo.content === "string" ? demo.content.trim() : "";
  const snippet =
    "<" +
    tag +
    (attributes.length ? " " + attributes.join(" ") : "") +
    ">" +
    (content ? "\n" + content + "\n" : "") +
    "</" +
    tag +
    ">";
  // a cut-off example would be broken markup: leave a long one out
  return snippet.length <= 4000 ? snippet : "";
}

// one HAX editor setting: what it changes, and how the editor asks for it
function setting(entry) {
  if (!entry || typeof entry !== "object") {
    return null;
  }
  const target = entry.attribute
    ? { attribute: text(entry.attribute, 80) }
    : entry.property
      ? { attribute: kebab(text(entry.property, 80)) }
      : entry.slot !== undefined
        ? { slot: text(entry.slot, 80) || "default" }
        : null;
  if (!target) {
    return null;
  }
  return Object.assign(target, {
    title: text(entry.title, 120),
    description: text(entry.description, 300),
    input: text(entry.inputMethod, 40),
    required: entry.required === true,
  });
}

// run `work` over items, a few at a time
async function eachLimited(items, limit, work) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const item = items[next++];
        await work(item);
      }
    }),
  );
}

async function buildElementDetails() {
  const catalog = JSON.parse(
    fs.readFileSync(path.join(DATA, "elements.json"), "utf8"),
  );
  const capable = catalog.elements.filter(
    (e) => e.haxCapable && /^@haxtheweb\/[a-z0-9-]+$/.test(e.package),
  );
  const details = [];
  await eachLimited(capable, 8, async (element) => {
    const base = CDN + element.package + "/";
    let hax = null;
    let manifest = null;
    try {
      hax = await get(
        base + "lib/" + element.tag + ".haxProperties.json",
        "json",
      );
    } catch {
      // some elements keep their haxProperties in their code
    }
    try {
      manifest = await get(
        SOURCES.webcomponents +
          element.package.slice("@haxtheweb/".length) +
          "/custom-elements.json",
        "json",
      );
    } catch {
      // not every package publishes a manifest
    }
    const declaration = manifest
      ? (manifest.modules || [])
          .flatMap((m) => m.declarations || [])
          .find((d) => d && d.tagName === element.tag)
      : null;
    if (!hax && !declaration) {
      return;
    }
    const settings = hax && hax.settings ? hax.settings : {};
    details.push({
      tag: element.tag,
      attributes: (declaration && Array.isArray(declaration.attributes)
        ? declaration.attributes
        : []
      )
        // what HTML can set: lowercase names, not internal (_name) ones
        .filter(
          (a) =>
            a && typeof a.name === "string" && /^[a-z][a-z0-9-]*$/.test(a.name),
        )
        .slice(0, 80)
        .map((a) => ({
          name: text(a.name, 80),
          type: text(a.type && a.type.text, 120),
          description: text(a.description, 300),
          default: text(a.default, 120),
        })),
      slots: (declaration && Array.isArray(declaration.slots)
        ? declaration.slots
        : []
      )
        .filter((slot) => slot && typeof slot.name === "string")
        .slice(0, 30)
        .map((slot) => ({
          name: text(slot.name, 80) || "default",
          description: text(slot.description, 300),
        })),
      settings: []
        .concat(settings.configure || [], settings.advanced || [])
        .map(setting)
        .filter(Boolean)
        .slice(0, 60),
      example: hax ? demoSnippet(hax.demoSchema, element.tag) : "",
    });
  });
  if (details.length === 0) {
    throw new Error("no element details could be read from the HAX CDN");
  }
  details.sort((a, b) => a.tag.localeCompare(b.tag));
  write("element-details.json", { source: CDN, elements: details });
}

function haxcmsNodejsDir() {
  if (process.env.HAXCMS_NODEJS_DIR) {
    return { dir: path.resolve(process.env.HAXCMS_NODEJS_DIR), cleanup: null };
  }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "haxcms-nodejs-"));
  const result = spawnSync(
    "git",
    ["clone", "-q", "--depth", "1", SOURCES.haxcmsNodejs, tmp],
    { stdio: "inherit", timeout: 5 * 60 * 1000 },
  );
  if (result.status !== 0) {
    fs.rmSync(tmp, { recursive: true, force: true });
    throw new Error("git clone of haxcms-nodejs failed");
  }
  return {
    dir: tmp,
    cleanup: () => fs.rmSync(tmp, { recursive: true, force: true }),
  };
}

function buildThemes(core) {
  const raw = JSON.parse(
    fs.readFileSync(path.join(core, "themes.json"), "utf8"),
  );
  const themes = Object.keys(raw)
    .map((key) => raw[key])
    .filter(
      (t) =>
        t &&
        typeof t.element === "string" &&
        /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/.test(t.element) &&
        t.hidden !== true &&
        t.terrible !== true &&
        typeof t.path === "string",
    )
    .map((t) => ({
      element: t.element,
      name: text(t.name, 80) || t.element,
      path: t.path,
      description: text(t.description, 300),
      category: list(t.category),
      layout: text(t.layout, 40),
      thumbnail: assetUrl(t.thumbnail),
    }))
    .sort((a, b) => a.element.localeCompare(b.element));
  if (themes.length === 0) {
    throw new Error("themes.json listed no themes");
  }
  write("themes.json", { source: SOURCES.haxcmsNodejs, themes });
}

function buildSkeletons(core) {
  const dir = path.join(core, "skeletons");
  const skeletons = [];
  for (const file of fs.readdirSync(dir).sort()) {
    if (path.extname(file) !== ".json") {
      continue;
    }
    const machineName = path.basename(file, ".json");
    // default-starter is the blank site HAXcms makes without a skeleton; it
    // is not offered as a skeleton (haxcms-nodejs skeletonSettings.js)
    if (
      !/^[a-z0-9-]{1,100}$/.test(machineName) ||
      machineName === "default-starter"
    ) {
      continue;
    }
    let skeleton;
    try {
      skeleton = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    } catch {
      continue;
    }
    const meta = (skeleton && skeleton.meta) || {};
    const site = (skeleton && skeleton.site) || {};
    const items =
      skeleton && skeleton.build && Array.isArray(skeleton.build.items)
        ? skeleton.build.items
        : [];
    skeletons.push({
      machineName,
      title: text(meta.useCaseTitle || meta.name || machineName, 120),
      description: text(meta.useCaseDescription || meta.description, 400),
      category: list(meta.category),
      tags: list(meta.tags),
      theme: typeof site.theme === "string" ? site.theme : null,
      image: assetUrl(meta.useCaseImage || meta.image),
      pages: items
        .filter((i) => i && typeof i.title === "string" && !i.parent)
        .map((i) => text(i.title, 120))
        .slice(0, 30),
      priority: Number.isFinite(Number(meta.priority))
        ? Number(meta.priority)
        : 0,
    });
  }
  // the order HAXcms shows them in: priority, then title
  skeletons.sort(
    (a, b) => a.priority - b.priority || a.title.localeCompare(b.title),
  );
  if (skeletons.length === 0) {
    throw new Error("no skeletons found");
  }
  write("skeletons.json", { source: SOURCES.haxcmsNodejs, skeletons });
}

// a published HAX site's pages: titles and addresses from site.json, and
// one-line summaries from its llms.txt "## Pages" list when it has one
async function haxSitePages(domain, site) {
  const siteJson = await get(new URL("site.json", domain).href, "json");
  if (!siteJson || !Array.isArray(siteJson.items)) {
    throw new Error(domain + "site.json has no items");
  }
  // summaries are a nice-to-have: a site without llms.txt still lists
  const summaries = await get(new URL("llms.txt", domain).href, "text").then(
    llmsPageSummaries,
    () => ({}),
  );
  const pages = [];
  for (const item of siteJson.items) {
    if (
      !item ||
      typeof item.id !== "string" ||
      typeof item.slug !== "string" ||
      typeof item.title !== "string" ||
      (item.metadata && item.metadata.published === false)
    ) {
      continue;
    }
    const slug = item.slug.replace(/^\/+/, "");
    if (slug.includes("..") || /^[a-z][a-z0-9+.-]*:/i.test(slug)) {
      continue;
    }
    pages.push({
      site,
      title: text(item.title, 160),
      url: new URL(slug, domain).href,
      summary: text(summaries[item.id] || item.description, SUMMARY_MAX),
      tags:
        item.metadata && Array.isArray(item.metadata.tags)
          ? list(item.metadata.tags).slice(0, 12)
          : [],
    });
  }
  return pages;
}

// { pageId: summary } from an llms.txt "- [Title](…/pages/<id>/index.md): …"
// (read with plain string steps, no backtracking patterns)
function llmsPageSummaries(llms) {
  const out = {};
  const marker = "/index.md):";
  for (const raw of String(llms).split("\n")) {
    const row = raw.trim();
    const end = row.indexOf(marker);
    if (!row.startsWith("- [") || end === -1) {
      continue;
    }
    const before = row.slice(0, end);
    const id = before.slice(before.lastIndexOf("/pages/") + "/pages/".length);
    if (before.includes("/pages/") && /^[A-Za-z0-9_.:-]{1,255}$/.test(id)) {
      out[id] = row.slice(end + marker.length).trim();
    }
  }
  return out;
}

// PRAW's own documents, from its llms.txt "- **NAME**: what it is — URL"
function prawDocs(llms) {
  const docs = [];
  for (const raw of String(llms).split("\n")) {
    const row = raw.trim();
    const nameEnd = row.indexOf("**:");
    const dash = row.lastIndexOf(" — ");
    if (!row.startsWith("- **") || nameEnd === -1 || dash < nameEnd) {
      continue;
    }
    const url = row.slice(dash + 3).trim();
    if (!url.startsWith("https://") || /\s/.test(url)) {
      continue;
    }
    docs.push({
      site: "praw",
      title: text(row.slice(4, nameEnd), 160),
      url,
      summary: text(row.slice(nameEnd + 3, dash), SUMMARY_MAX),
      tags: [],
    });
  }
  return docs;
}

async function buildDocs() {
  const file = path.join(DATA, "docs.json");
  const previous = fs.existsSync(file)
    ? JSON.parse(fs.readFileSync(file, "utf8"))
    : { docs: [] };
  const keep = (site) => previous.docs.filter((d) => d.site === site);
  let learn = keep("learn");
  let praw = keep("praw");
  await step("Learn pages", async () => {
    learn = await haxSitePages(SOURCES.learn, "learn");
  });
  await step("PRAW documents and hax.cloud pages", async () => {
    const llms = await get(SOURCES.prawLlms, "text");
    let pages = [];
    try {
      pages = await haxSitePages(SOURCES.hax, "praw");
    } catch (error) {
      missed.push("hax.cloud pages");
      log(
        "could not read hax.cloud pages (" +
          String((error && error.message) || error) +
          "); using PRAW's llms.txt only",
      );
    }
    praw = prawDocs(llms).concat(pages);
    if (praw.length === 0) {
      throw new Error("no PRAW documents found");
    }
  });
  write("docs.json", {
    sources: [SOURCES.learn, SOURCES.hax, SOURCES.prawLlms],
    docs: learn.concat(praw),
  });
}

// the Kits of every supplier Make certifies (scripts/kit-data.mjs). One
// supplier that can't be read or doesn't validate is left out and noted; the
// rest are still listed. A Kit is never listed from an uncertified supplier.
async function buildKits() {
  const { default: Ajv2020 } = await import("ajv/dist/2020.js");
  const { default: addFormats } = await import("ajv-formats");
  const schema = JSON.parse(
    fs.readFileSync(
      path.join(
        ROOT,
        "node_modules/@haxtheweb/kit-schema/schemas/kit-supplier.schema.json",
      ),
      "utf8",
    ),
  );
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const list = await get(SOURCES.kitSuppliers, "json");
  const kits = [];
  for (const entry of certifiedSuppliers(list)) {
    try {
      const definition = await get(definitionUrl(entry.origin), "json");
      kits.push(...supplierKits(entry, definition, validate));
    } catch (error) {
      missed.push("Kits from " + entry.origin);
      log(
        "left out " +
          entry.origin +
          " (" +
          String((error && error.message) || error) +
          ")",
      );
    }
  }
  write("kits.json", {
    source: SOURCES.kitSuppliers,
    certifiedBy: text(list.certifiedBy, 100) || "hax.cloud",
    kits,
  });
}

async function buildPort() {
  const files = {};
  for (const name of PORT_FILES) {
    files[name] = await get(SOURCES.port + name, "json");
  }
  write("port.json", portData(files));
}

await step("elements", buildElements);
await step("element details", buildElementDetails);
await step("skeletons and themes", async () => {
  const { dir, cleanup } = haxcmsNodejsDir();
  try {
    const core = path.join(dir, "src", "coreConfig");
    buildThemes(core);
    buildSkeletons(core);
  } finally {
    if (cleanup) {
      cleanup();
    }
  }
});
await buildDocs();
await step("certified Kits", buildKits);
await step("what replaces a plugin", buildPort);

if (missed.length > 0) {
  log("not refreshed: " + missed.join(", "));
  if (STRICT) {
    process.exit(1);
  }
}
