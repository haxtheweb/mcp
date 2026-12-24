/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * Certified Kits: data/kits.json is built only from suppliers Make
 * certifies, each definition checked against kit-schema, and list_kits /
 * start_from_kit offer only those, labelled at most "from a certified
 * supplier" (haxtheweb/issues#3536).
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import {
  certifiedSuppliers,
  definitionUrl,
  supplierKits,
} from "../scripts/kit-data.mjs";
import { ROOT, callToolWith } from "./helpers.mjs";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020.js");
const addFormats = require("ajv-formats");
const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(
  require("@haxtheweb/kit-schema/schemas/kit-supplier.schema.json"),
);
const example = () =>
  structuredClone(
    require("@haxtheweb/kit-schema/examples/suppliers/geocities-generator.json"),
  );
const GEOCITIES = {
  machineName: "geocities-generator.net",
  origin: "https://geocities-generator.net",
};

test("only bare https origins on the certified list count", () => {
  const list = certifiedSuppliers({
    suppliers: [
      GEOCITIES,
      {
        machineName: "dup.example",
        origin: "https://geocities-generator.net/",
      },
      { machineName: "plain.example", origin: "http://plain.example" },
      { machineName: "path.example", origin: "https://path.example/kits" },
      { machineName: "login.example", origin: "https://a:b@login.example" },
      { machineName: "query.example", origin: "https://query.example/?x=1" },
      { origin: "https://noname.example" },
      null,
    ],
  });
  assert.deepEqual(list, [GEOCITIES]);
  assert.deepEqual(certifiedSuppliers(null), []);
  assert.equal(
    definitionUrl(GEOCITIES.origin),
    "https://geocities-generator.net/.well-known/kit-supplier.json",
  );
});

test("a certified supplier's Kits are flattened from its definition", () => {
  const kits = supplierKits(GEOCITIES, example(), validate);
  assert.equal(kits.length, 1);
  const [kit] = kits;
  assert.equal(kit.id, "homepage");
  assert.equal(kit.kind, "hosted");
  assert.equal(kit.url, "https://geocities-generator.net/");
  assert.equal(kit.supplier.name, "The GeoCities Generator");
  assert.equal(
    kit.supplier.definition,
    "https://geocities-generator.net/.well-known/kit-supplier.json",
  );
  assert.equal(kit.includes.customCode, true);
  assert.equal(kit.includes.choices, true);
  assert.equal(kit.capabilities.buildsInBrowser, true);
});

test("a definition that fails kit-schema or names another supplier is refused", () => {
  const broken = example();
  delete broken.capabilities;
  assert.throws(() => supplierKits(GEOCITIES, broken, validate), /kit-schema/);
  const borrowed = example();
  borrowed.identity.machineName = "someone-else.example";
  assert.throws(
    () => supplierKits(GEOCITIES, borrowed, validate),
    /not the certified/,
  );
});

test("Kits whose address is not https are left out", () => {
  const definition = example();
  definition.kits.push({
    ...definition.kits[0],
    id: "plain",
    url: "http://geocities-generator.net/plain",
  });
  const kits = supplierKits(GEOCITIES, definition, validate);
  assert.deepEqual(
    kits.map((k) => k.id),
    ["homepage"],
  );
});

test("the committed data/kits.json has the shape the server reads", () => {
  const file = JSON.parse(
    fs.readFileSync(path.join(ROOT, "data", "kits.json"), "utf8"),
  );
  assert.equal(file.source, "https://browser.hax.cloud/kit-suppliers.json");
  assert.equal(typeof file.certifiedBy, "string");
  assert.ok(Array.isArray(file.kits));
});

const kits = supplierKits(GEOCITIES, example(), validate);

test("list_kits lists certified Kits with their supplier and label", async () => {
  const result = await callToolWith({ kits }, "list_kits", {});
  const { kits: listed, certifiedBy } = result.structuredContent;
  assert.equal(certifiedBy, "hax.cloud");
  assert.equal(listed.length, 1);
  assert.equal(listed[0].supplier, "geocities-generator.net");
  assert.equal(listed[0].asksQuestions, true);
  assert.equal(listed[0].carriesCustomCode, true);
  assert.equal(
    listed[0].label,
    "From a certified supplier (certified by hax.cloud)",
  );
  // never claims HAX approved it
  assert.doesNotMatch(JSON.stringify(result), /HAX approved/i);
});

test("list_kits with nothing certified points to HAX's own starters", async () => {
  const result = await callToolWith({ kits: [] }, "list_kits", {});
  assert.deepEqual(result.structuredContent.kits, []);
  assert.match(result.content[0].text, /list_skeletons/);
});

test("start_from_kit links to the Kit's own page, as a resource_link too", async () => {
  const result = await callToolWith({ kits }, "start_from_kit", {
    supplier: "geocities-generator.net",
    kit: "homepage",
  });
  assert.equal(result.isError, undefined);
  const { openUrl, next } = result.structuredContent;
  assert.equal(openUrl, "https://geocities-generator.net/");
  assert.match(next, /asks its questions/);
  assert.match(next, /own code/);
  assert.match(next, /certified the supplier, not this site/);
  const link = result.content.find((c) => c.type === "resource_link");
  assert.equal(link.uri, openUrl);
});

test("start_from_kit refuses a Kit that is not certified", async () => {
  const result = await callToolWith({ kits }, "start_from_kit", {
    supplier: "cyber-hax-kit.vercel.app",
    kit: "homepage",
  });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /list_kits/);
});
