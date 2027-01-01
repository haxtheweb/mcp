/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * What replaces a WordPress, Drupal, Joomla or Grav plugin in HAX, and what
 * a hook of one becomes in a HAX plugin: the tables `hax port` keeps
 * (haxtheweb/create, src/lib/port), made ready for find_replacement and
 * map_hooks. build-data.mjs writes the result to data/port.json.
 *
 * The names in the tables (core:redirects, plugin:forms, gap:commerce) are
 * turned into words and links here, so the server only looks things up.
 */
export const PORT_PLATFORMS = {
  wordpress: { label: "WordPress", calls: "plugins" },
  drupal: { label: "Drupal", calls: "modules" },
  joomla: { label: "Joomla", calls: "extensions" },
  grav: { label: "Grav", calls: "plugins" },
};
export const PORT_FILES = [
  "hax.json",
  ...Object.keys(PORT_PLATFORMS).flatMap((p) => [
    p + ".triage.json",
    p + ".map.json",
  ]),
];
export const VERDICTS = ["core", "plugin", "partial", "gap", "none"];
const WAYS = ["map", "drop", "review"];
const PLUGINS =
  "https://github.com/haxtheweb/haxcms-plugins/tree/main/optional-plugins/";
const HOOKS =
  "https://github.com/haxtheweb/haxcms-plugins/blob/main/spec/06-hooks-and-contracts.md";
const GALLERY = "https://webcomponents.hax.cloud/?element=";
const ISSUE = /^https:\/\/github\.com\/haxtheweb\/issues\/issues\/\d+$/;
const ID = /^[A-Za-z0-9][\w.-]{0,119}$/;

function text(value, max) {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}
const own = (object, key) =>
  object && Object.hasOwn(object, key) ? object[key] : null;

// "form-remix" as Form remix
function inWords(id) {
  const words = id.replace(/[-_]+/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One name of the tables in words, with a link when there is a page for it. */
export function named(name, hax) {
  const at = String(name).indexOf(":");
  const kind = String(name).slice(0, at);
  const id = String(name).slice(at + 1);
  if (at < 1 || !ID.test(id)) {
    throw new Error("unknown name in the port tables: " + name);
  }
  const entry =
    kind === "core"
      ? own(hax.core, id)
      : kind === "part"
        ? own(hax.parts, id)
        : kind === "gap"
          ? own(hax.gaps, id)
          : {};
  if (!entry) {
    throw new Error("the port tables name " + name + ", which has no title");
  }
  switch (kind) {
    case "core":
      return { kind, id, title: text(entry.title, 200) };
    case "part":
      return {
        kind,
        id,
        title: text(entry.title, 200),
        file: text(entry.file, 120),
      };
    case "gap":
      return {
        kind,
        id,
        title: text(entry.title, 200),
        ...(ISSUE.test(entry.issue || "") ? { link: entry.issue } : {}),
      };
    case "plugin":
      return { kind, id, title: inWords(id), link: PLUGINS + id };
    case "hook":
      return { kind, id, title: id, link: HOOKS };
    case "element":
      return { kind, id, title: id, link: GALLERY + encodeURIComponent(id) };
    default:
      throw new Error("unknown kind of name in the port tables: " + name);
  }
}

/**
 * @param {Object<string, Object>} files the parsed tables, by file name
 * @returns {Object} what data/port.json holds
 */
export function portData(files) {
  const hax = files["hax.json"];
  const platforms = {};
  for (const [platform, { label, calls }] of Object.entries(PORT_PLATFORMS)) {
    const triage = files[platform + ".triage.json"];
    const map = files[platform + ".map.json"];
    const plugins = triage.plugins.map((p) => {
      if (!ID.test(p.id) || !VERDICTS.includes(p.verdict)) {
        throw new Error("a row of " + platform + " is not as expected");
      }
      return {
        id: p.id,
        name: text(p.name, 120),
        does: text(p.does, 300),
        verdict: p.verdict,
        covers: p.uses.map((name) => named(name, hax)),
        missing: p.missing.map((id) => named("gap:" + id, hax)),
        note: text(p.note, 600),
      };
    });
    if (plugins.length === 0) {
      throw new Error("no plugins listed for " + platform);
    }
    const way = (entry) => {
      if (!WAYS.includes(entry.do)) {
        throw new Error("an answer of " + platform + " is not as expected");
      }
      return {
        do: entry.do,
        to: entry.to.map((name) => named(name, hax)),
        note: text(entry.note, 600),
      };
    };
    platforms[platform] = {
      label,
      calls,
      guide: "https://haxtheweb.org/move-from-" + platform,
      plugins,
      aliases: Object.entries(triage.aliases).filter(
        ([name, id]) => text(name, 120) && plugins.some((p) => p.id === id),
      ),
      declares: Object.entries(map.declares).map(([kind, entry]) => ({
        kind: text(kind, 60),
        ...way(entry),
      })),
      hooks: map.hooks.map((entry) => ({
        hooks: entry.hooks.map((hook) => text(hook, 160)).filter(Boolean),
        ...way(entry),
      })),
      // what a hook's name starts with when another plugin fires it
      others: Object.entries(map.others).map(([prefix, id]) => [
        text(prefix, 120),
        text(id, 120),
      ]),
    };
  }
  return {
    source: "https://github.com/haxtheweb/create/tree/main/src/lib/port",
    platforms,
  };
}
