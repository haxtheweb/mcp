/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * The certified Kits the connector lists (data/kits.json), from the list of
 * Kit suppliers Make certifies (browser.hax.cloud/kit-suppliers.json) and
 * each listed supplier's own definition, read from its own origin at
 * /.well-known/kit-supplier.json and checked against kit-schema
 * (https://github.com/haxtheweb/kit-schema).
 *
 * Pure: scripts/build-data.mjs does the fetching and passes the results in,
 * so the tests can run it on kit-schema's examples. Until the trust list v2
 * and suppliers.hax.cloud are live, Make's list is what "certified" means
 * (haxtheweb/issues#3536).
 */

const MAX_KITS_PER_SUPPLIER = 50;

function text(value, max) {
  return typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, max)
    : "";
}

// an https address, or null
function https(value) {
  if (typeof value !== "string" || value.length > 2048) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/**
 * The suppliers a certified list names, as { machineName, origin }. An entry
 * counts only when its origin is a bare https origin (no path, no login).
 */
export function certifiedSuppliers(list) {
  const suppliers = list && Array.isArray(list.suppliers) ? list.suppliers : [];
  const out = [];
  const seen = new Set();
  for (const entry of suppliers) {
    if (!entry || typeof entry.machineName !== "string") {
      continue;
    }
    let origin;
    try {
      origin = new URL(entry.origin);
    } catch {
      continue;
    }
    if (
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      // a bare origin: nothing after the host but an optional "/"
      origin.href !== origin.origin + "/" ||
      seen.has(origin.origin)
    ) {
      continue;
    }
    seen.add(origin.origin);
    out.push({
      machineName: text(entry.machineName, 200),
      origin: origin.origin,
    });
  }
  return out;
}

/** where a supplier serves its definition (kit-schema SPEC.md) */
export function definitionUrl(origin) {
  return origin + "/.well-known/kit-supplier.json";
}

/**
 * One certified supplier's Kits, flattened for the tools. `validate` is
 * kit-schema's compiled kit-supplier schema. Throws when the definition
 * doesn't validate or names a different supplier than the certified entry.
 */
export function supplierKits(entry, definition, validate) {
  if (!validate(definition)) {
    throw new Error(
      entry.origin +
        ": the supplier definition does not match kit-schema (" +
        JSON.stringify(validate.errors).slice(0, 300) +
        ")",
    );
  }
  if (definition.identity.machineName !== entry.machineName) {
    throw new Error(
      entry.origin +
        ": the definition names " +
        definition.identity.machineName +
        ", not the certified " +
        entry.machineName,
    );
  }
  const identity = definition.identity;
  const caps = definition.capabilities;
  const supplier = {
    machineName: entry.machineName,
    name: text(identity.name, 120),
    owner: text(identity.owner, 120),
    url: https(identity.url),
    icon: https(identity.icon),
    terms: https(identity.terms),
    privacy: https(identity.privacy),
    definition: definitionUrl(entry.origin),
  };
  const capabilities = {
    buildsInBrowser: caps.buildsInBrowser.available === true,
    customCode: caps.customCode.available === true,
    plugins: caps.plugins.available === true,
    choices: caps.choices.available === true,
  };
  const kits = [];
  for (const kit of definition.kits.slice(0, MAX_KITS_PER_SUPPLIER)) {
    const url = https(kit.url);
    if (!url) {
      continue;
    }
    const includes = kit.includes || {};
    kits.push({
      supplier,
      capabilities,
      cost: definition.cost,
      id: text(kit.id, 100),
      name: text(kit.name, 120),
      description: text(kit.description, 400),
      kind: kit.kind,
      url,
      includes: {
        theme:
          typeof includes.theme === "string" ? text(includes.theme, 100) : null,
        // a custom theme is always custom code (kit-schema SPEC.md)
        customCode: includes.customCode === true || includes.theme === "custom",
        plugins: Array.isArray(includes.plugins)
          ? includes.plugins.filter((p) => typeof p === "string").slice(0, 30)
          : [],
        choices: includes.choices === true,
      },
    });
  }
  return kits;
}
