/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { handle } from "../api/mcp.js";
import { createServer } from "../src/server.js";

export const ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const HEADERS = {
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

let nextId = 1;

/** One JSON-RPC call through the HTTP handler, as a client would make it. */
export async function rpc(method, params) {
  const response = await handle(
    new Request("https://mcp.hax.cloud/mcp", {
      method: "POST",
      headers: HEADERS,
      body: JSON.stringify({ jsonrpc: "2.0", id: nextId++, method, params }),
    }),
  );
  const body = await response.json();
  if (body.error) {
    throw new Error(method + ": " + body.error.message);
  }
  return body.result;
}

export function callTool(name, args) {
  return rpc("tools/call", { name, arguments: args || {} });
}

/**
 * A tool call on a server made with createServer(options), over an
 * in-memory transport: for tests that pass their own data (such as Kits).
 */
export async function callToolWith(options, name, args) {
  const [client, server] = InMemoryTransport.createLinkedPair();
  await createServer(options).connect(server);
  const pending = new Map();
  client.onmessage = (message) => {
    const done = pending.get(message.id);
    if (done) {
      pending.delete(message.id);
      done(message);
    }
  };
  await client.start();
  let id = 1;
  const request = (method, params) =>
    new Promise((resolve) => {
      const own = id++;
      pending.set(own, resolve);
      client.send({ jsonrpc: "2.0", id: own, method, params });
    });
  await request("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  });
  await client.send({ jsonrpc: "2.0", method: "notifications/initialized" });
  const reply = await request("tools/call", { name, arguments: args || {} });
  await client.close();
  if (reply.error) {
    throw new Error(name + ": " + reply.error.message);
  }
  return reply.result;
}

/**
 * haxcms-nodejs main, checked out beside this repository by CI (and by
 * anyone testing locally) with its dependencies installed: the tests run
 * HAXcms's own site zip importer on what make_site produces. Set
 * HAXCMS_NODEJS_DIR to use another checkout. null when there is none; CI
 * sets REQUIRE_HAXCMS_NODEJS so a missing checkout fails instead of skips.
 */
export function haxcmsNodejs() {
  const dir = path.resolve(
    process.env.HAXCMS_NODEJS_DIR || path.join(ROOT, ".haxcms-nodejs"),
  );
  const siteZip = path.join(dir, "src", "lib", "siteZip.js");
  if (
    !fs.existsSync(siteZip) ||
    !fs.existsSync(path.join(dir, "node_modules"))
  ) {
    if (process.env.REQUIRE_HAXCMS_NODEJS) {
      throw new Error(
        "haxcms-nodejs with its dependencies is needed at " + dir,
      );
    }
    return null;
  }
  const require = createRequire(siteZip);
  return {
    dir,
    siteZip: require(siteZip),
    siteCheck: require(
      path.join(dir, "src", "lib", "shared", "hax-site-check.js"),
    ),
  };
}
