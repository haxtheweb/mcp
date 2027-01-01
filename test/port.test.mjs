/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * find_replacement and map_hooks: what replaces another platform's plugins,
 * and what their hooks become (src/port.js, scripts/port-data.mjs).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { portPlatforms } from "../src/data.js";
import { findHook, findPlugin, plainName } from "../src/port.js";
import { PORT_FILES, named, portData } from "../scripts/port-data.mjs";
import { callTool, rpc } from "./helpers.mjs";

const replace = async (args) =>
  (await callTool("find_replacement", args)).structuredContent;

test("one plugin: what covers it, in words and with a link", async () => {
  const result = await callTool("find_replacement", {
    names: ["contact-form-7"],
  });
  const { platform, results, guide, counts } = result.structuredContent;
  assert.equal(platform, "wordpress");
  assert.equal(results[0].verdict, "plugin");
  assert.equal(results[0].answer, "A HAX plugin does this");
  const [forms] = results[0].covers;
  assert.equal(forms.title, "Forms");
  assert.match(forms.link, /^https:\/\/github\.com\/haxtheweb\/.*\/forms$/);
  assert.equal(counts.plugin, 1);
  // the same address in the structured answer and in the link block
  const link = result.content.find((c) => c.type === "resource_link");
  assert.equal(link.uri, guide);
  assert.equal(guide, "https://haxtheweb.org/move-from-wordpress");
});

test("a whole list: gaps are counted, and what is not listed is said to be", async () => {
  const { results, gaps, counts } = await replace({
    platform: "wordpress",
    names: [
      "woocommerce/woocommerce.php",
      "WooPayments",
      "Yoast SEO",
      "acf",
      "my-own-plugin",
      "Yoast SEO",
    ],
  });
  assert.equal(results.length, 5);
  assert.equal(results[0].name, "WooCommerce");
  assert.equal(results[0].verdict, "gap");
  assert.ok(results[0].missing.some((m) => m.id === "commerce"));
  assert.equal(results[3].name, "Advanced Custom Fields");
  const mine = results[4];
  assert.equal(mine.listed, false);
  assert.equal(mine.verdict, undefined);
  assert.equal(counts.notListed, 1);
  assert.deepEqual(gaps[0].wantedBy, ["WooCommerce", "WooPayments"]);
});

test("the platform is the one that knows most of the names", async () => {
  const { platform } = await replace({
    names: ["webform", "pathauto", "redirect", "made_up"],
  });
  assert.equal(platform, "drupal");
  const joomla = await replace({ names: ["com_k2", "pkg_jce"] });
  assert.equal(joomla.platform, "joomla");
  assert.equal(joomla.results[0].name, "K2");
});

test("no names: an overview; no platform either: an error that says what to give", async () => {
  const all = await replace({ platform: "grav" });
  assert.deepEqual(all.results, []);
  assert.equal(
    Object.values(all.counts).reduce((a, b) => a + b),
    all.listed,
  );
  assert.ok(all.gaps.length > 0);
  const none = await callTool("find_replacement", {});
  assert.equal(none.isError, true);
  assert.match(none.content[0].text, /wordpress, drupal, joomla, grav/);
  const unknown = await callTool("find_replacement", { names: ["qqqq"] });
  assert.equal(unknown.isError, true);
});

test("words about a job find the listed plugins that do it", async () => {
  const { results } = await replace({
    platform: "wordpress",
    names: ["newsletter"],
  });
  assert.equal(results[0].listed, false);
  assert.ok(results[0].near.some((n) => /Mailchimp/.test(n.name)));
});

test("a hook: written out, by pattern, another plugin's, and one nobody knows", async () => {
  const ask = async (platform, hooks) =>
    (await callTool("map_hooks", { platform, hooks })).structuredContent;
  const { hooks, declares } = await ask("wordpress", [
    "init",
    "load-my-page",
    "woocommerce_checkout",
    "zzz_mine",
  ]);
  assert.deepEqual(
    hooks.map((h) => h.do),
    ["drop", "drop", "review", "unknown"],
  );
  assert.equal(hooks[2].otherPlugin, "woocommerce");
  assert.deepEqual(declares, []);
  const drupal = await ask("drupal", ["hook_form_alter", "form_alter"]);
  assert.notEqual(drupal.hooks[0].do, "unknown");
  assert.deepEqual(drupal.hooks[0].to, drupal.hooks[1].to);
  const kinds = await ask("wordpress");
  assert.ok(
    kinds.declares.some(
      (d) => d.kind === "postType" && d.to.some((t) => t.id === "entities"),
    ),
  );
});

test("names from a caller are compared, not run", () => {
  const { wordpress } = portPlatforms;
  for (const sly of ["__proto__", "constructor", "(a+)+$", "../../etc", "*"]) {
    assert.equal(findPlugin(sly, wordpress), null, sly);
  }
  assert.equal(findHook("constructor", wordpress), null);
  assert.equal(plainName("  WooCommerce/woocommerce.php "), "woocommerce");
});

test("every answer in the data has what its verdict takes", () => {
  for (const [id, platform] of Object.entries(portPlatforms)) {
    for (const p of platform.plugins) {
      const where = id + " " + p.id;
      if (["core", "plugin", "partial"].includes(p.verdict)) {
        assert.ok(p.covers.length, where);
      }
      if (p.verdict === "gap") {
        assert.ok(p.missing.length, where);
      }
      for (const { title, link } of [...p.covers, ...p.missing]) {
        assert.ok(title, where);
        assert.ok(
          !link ||
            /^https:\/\/(github\.com\/haxtheweb|webcomponents\.hax\.cloud)\//.test(
              link,
            ),
          where,
        );
      }
    }
  }
});

test("the build refuses tables it does not understand", () => {
  const files = Object.fromEntries(
    PORT_FILES.map((name) => [
      name,
      name === "hax.json"
        ? { core: {}, parts: {}, gaps: { shop: { title: "Shop" } } }
        : name.endsWith(".map.json")
          ? { declares: {}, hooks: [], others: {} }
          : {
              aliases: { b: "gone" },
              plugins: [
                {
                  id: "a",
                  name: "A",
                  verdict: "gap",
                  uses: [],
                  missing: ["shop"],
                },
              ],
            },
    ]),
  );
  const made = portData(files);
  assert.equal(made.platforms.grav.plugins[0].missing[0].title, "Shop");
  // an alias for a row that is not there leads nowhere
  assert.deepEqual(made.platforms.grav.aliases, []);
  const { gaps } = files["hax.json"];
  delete gaps.shop;
  assert.throws(() => portData(files), /gap:shop/);
  gaps.shop = { title: "Shop", issue: "javascript:alert(1)" };
  assert.equal(named("gap:shop", files["hax.json"]).link, undefined);
  assert.throws(() => named("plugin:../x", files["hax.json"]));
  files["grav.triage.json"].plugins[0].verdict = "maybe";
  assert.throws(() => portData(files));
});

test("the longest list still makes a small enough answer", async () => {
  const names = portPlatforms.wordpress.plugins.map((p) => p.name);
  const result = await callTool("find_replacement", { names });
  assert.ok(result.content[0].text.length < 25000);
  assert.match(result.content[0].text, /- Yoast SEO: HAX does this already/);
  const { tools } = await rpc("tools/list");
  const tool = tools.find((t) => t.name === "find_replacement");
  assert.equal(tool.inputSchema.properties.names.maxItems, 150);
});
