/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * Looking things up in the port tables (data/port.json) the way `hax port`
 * does, so the connector and the command line tool give the same answer.
 * Names come from the caller: they are compared, never used as a pattern or
 * a path.
 */
import { rank } from "./search.js";

export const VERDICT_WORDS = {
  core: "HAX does this already",
  plugin: "A HAX plugin does this",
  partial: "HAX does part of this",
  gap: "HAX does not do this yet",
  none: "Not needed in HAX",
};

/**
 * The name to look up. Site owners paste what their site prints: a folder
 * name, a title, WordPress's folder/file.php, or Joomla's com_k2.
 */
export function plainName(name) {
  let slug = String(name).trim().toLowerCase();
  if (/^[\w.-]+\/[\w./-]+\.php$/.test(slug)) {
    slug = slug.slice(0, slug.indexOf("/"));
  }
  return slug.replace(/^(?:com|mod|pkg|tpl|plg_[a-z-]+)_/, "");
}

/** The row of a platform's table a name stands for, or null. */
export function findPlugin(name, platform) {
  const slug = plainName(name);
  const alias = platform.aliases.find(([from]) => from === slug);
  const id = alias ? alias[1] : slug;
  return (
    platform.plugins.find((p) => p.id === id) ||
    platform.plugins.find((p) => p.name.toLowerCase() === slug) ||
    null
  );
}

/** The platform that knows most of the names. One site's list is from one. */
export function likelyPlatform(names, platforms) {
  let best = null;
  let most = 0;
  for (const [id, platform] of Object.entries(platforms)) {
    const known = names.filter((n) => findPlugin(n, platform)).length;
    if (known > most) {
      best = id;
      most = known;
    }
  }
  return best;
}

/** Listed plugins that come near a name or a few words about a job. */
export function nearPlugins(name, platform) {
  return rank(platform.plugins, name, { name: 3, id: 2, does: 1 }, 3).map(
    (p) => ({ name: p.name, does: p.does, verdict: p.verdict }),
  );
}

/** What HAX does not do yet, by how many of these plugins are after it. */
export function gapsIn(plugins) {
  const gaps = new Map();
  for (const plugin of plugins) {
    for (const gap of plugin.missing) {
      const row = gaps.get(gap.id) || {
        title: gap.title,
        issue: gap.link || "",
        wantedBy: [],
      };
      row.wantedBy.push(plugin.name);
      gaps.set(gap.id, row);
    }
  }
  return [...gaps.values()].sort(
    (a, b) =>
      b.wantedBy.length - a.wantedBy.length || a.title.localeCompare(b.title),
  );
}

// whether a name with "*" in it can be the other one
function sameHook(pattern, name) {
  const parts = pattern.split("*");
  const last = parts.length - 1;
  if (last === 0) {
    return pattern === name;
  }
  if (!name.startsWith(parts[0])) {
    return false;
  }
  let at = parts[0].length;
  for (let i = 1; i < last; i++) {
    const found = name.indexOf(parts[i], at);
    if (found < 0) {
      return false;
    }
    at = found + parts[i].length;
  }
  return name.length - parts[last].length >= at && name.endsWith(parts[last]);
}

/**
 * What a hook becomes: an answer, { otherPlugin } when another plugin fires
 * it, or null. A hook written out beats a pattern, and of two patterns the
 * longer one answers.
 */
export function findHook(given, platform) {
  // Drupal's documentation writes form_alter as hook_form_alter
  const name = String(given)
    .trim()
    .replace(/^hook_/, "")
    .replace(/\(\)$/, "");
  const exact = platform.hooks.find((entry) => entry.hooks.includes(name));
  if (exact) {
    return exact;
  }
  const near = platform.hooks
    .flatMap((entry) =>
      entry.hooks
        .filter((hook) => hook.includes("*") && sameHook(hook, name))
        .map((hook) => ({ hook, entry })),
    )
    .sort(
      (a, b) => b.hook.length - a.hook.length || (a.hook < b.hook ? -1 : 1),
    )[0];
  if (near) {
    return near.entry;
  }
  const other = platform.others.find(([prefix]) => name.startsWith(prefix));
  return other ? { otherPlugin: other[1] } : null;
}
