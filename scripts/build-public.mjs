#!/usr/bin/env node
/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * Writes public/.well-known/kit-supplier.json from data/themes.json: this
 * server as a Kit supplier (https://github.com/haxtheweb/kit-schema), so
 * Make's prompt can name it, show its icon and say what the site it is
 * handing over can do. Each Kit is one HAX theme: make_site names the theme
 * a site uses as the offer's kit id.
 *
 * PUBLIC_ORIGIN sets the addresses in it (default https://mcp.hax.cloud).
 *
 * Also copies what the in-chat preview's script (public/preview/preview.js)
 * imports into public/preview/vendor/: the MCP Apps client (ext-apps, MIT)
 * and DOMPurify (Apache-2.0 / MPL-2.0), from node_modules, with their
 * license files. They are build output, not committed.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

// [what to copy from node_modules, as what in public/preview/vendor/]
export const VENDOR = [
  ["@modelcontextprotocol/ext-apps/dist/src/app-with-deps.js", "ext-apps.js"],
  ["@modelcontextprotocol/ext-apps/LICENSE", "ext-apps.LICENSE.txt"],
  ["dompurify/dist/purify.es.mjs", "purify.es.mjs"],
  ["dompurify/LICENSE", "dompurify.LICENSE.txt"],
];

export function copyVendor() {
  const out = path.join(ROOT, "public", "preview", "vendor");
  fs.mkdirSync(out, { recursive: true });
  for (const [from, to] of VENDOR) {
    fs.copyFileSync(path.join(ROOT, "node_modules", from), path.join(out, to));
  }
  // the address rule check_site uses, so the preview applies the same one
  fs.copyFileSync(
    path.join(ROOT, "src", "address.js"),
    path.join(out, "address.js"),
  );
  process.stdout.write("[build-public] copied public/preview/vendor/\n");
}

export function kitSupplier(origin, themes) {
  const base = new URL("/", origin).href;
  return {
    kitSupplier: 1,
    identity: {
      name: "HAX connector",
      machineName: new URL(origin).host,
      description:
        "HAX's MCP connector: an AI assistant writes the pages you asked for, and you open the site in HAX to keep editing.",
      icon: new URL("icon.png", base).href,
      owner: "HAXTheWeb",
      author: null,
      url: base,
      source: "https://github.com/haxtheweb/mcp",
      terms: null,
      privacy: new URL("privacy.html", base).href,
      plans: null,
    },
    capabilities: {
      // what people type goes through their AI assistant, not only their
      // browser, so this is not claimed
      buildsInBrowser: { available: false },
      customCode: { available: false },
      plugins: { available: false },
      // the assistant may talk it through with the person, but the Kit
      // itself asks nothing
      choices: { available: false },
    },
    cost: "free",
    kits: themes.map((theme) => ({
      id: theme.element,
      name: theme.name,
      description: (
        theme.description || "A HAX site on " + theme.name + "."
      ).slice(0, 280),
      icon: new URL("icon.png", base).href,
      screenshot: null,
      kind: "hosted",
      url: base,
      includes: {
        theme: theme.element,
        customCode: false,
        plugins: [],
        choices: false,
      },
    })),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const origin = process.env.PUBLIC_ORIGIN || "https://mcp.hax.cloud";
  const { themes } = JSON.parse(
    fs.readFileSync(path.join(ROOT, "data", "themes.json"), "utf8"),
  );
  const out = path.join(ROOT, "public", ".well-known", "kit-supplier.json");
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(
    out,
    JSON.stringify(kitSupplier(origin, themes), null, 2) + "\n",
    "utf8",
  );
  process.stdout.write(
    "[build-public] wrote public/.well-known/kit-supplier.json\n",
  );
  copyVendor();
}
