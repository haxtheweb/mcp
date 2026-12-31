/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * The in-chat preview of a make_site site (src/preview.js serves the page
 * this runs in). The host hands over the tool result; this draws the site's
 * pages with real HAX elements from the HAX CDN, and offers Open in Make.
 *
 * Rules kept here (SECURITY.md):
 * - Page HTML goes through DOMPurify before it is drawn: no scripts, no
 *   event handlers, no javascript:, vbscript: or data: addresses.
 * - Only element modules named by the server, shaped like a HAX package
 *   path, are loaded, and only from the HAX CDN.
 * - Open in Make opens only this server's own /make/ link, through the host.
 * - Text from the site is set as text; only sanitized page bodies are HTML.
 */
import { App } from "./vendor/ext-apps.js";
import DOMPurify from "./vendor/purify.es.mjs";
import { codeScheme } from "./vendor/address.js";
import { createClean } from "./clean.js";

const CDN = "https://cdn.hax.cloud/cdn/build/es6/node_modules/";
const IMPORT_PATH =
  /^@haxtheweb\/[a-z0-9-]+\/(?:[a-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.js$/;
const OWN_ORIGIN = new URL(import.meta.url).origin;

const byId = (id) => document.getElementById(id);

export const clean = createClean(DOMPurify, codeScheme);

const loaded = new Set();
function loadElements(imports) {
  const list = (Array.isArray(imports) ? imports : []).filter(
    (path) => typeof path === "string" && IMPORT_PATH.test(path),
  );
  return Promise.allSettled(
    list
      .filter((path) => !loaded.has(path))
      .map((path) => {
        loaded.add(path);
        return import(CDN + path);
      }),
  );
}

function setText(id, text) {
  byId(id).textContent = text || "";
}

function showProblem(message) {
  byId("waiting").hidden = true;
  byId("preview").hidden = true;
  const problem = byId("problem");
  problem.textContent = message;
  problem.hidden = false;
}

const app = new App(
  { name: "HAX site preview", version: "1.0.0" },
  {},
  { autoResize: true },
);

let site = null;

function showPage(index, focus) {
  const page = site.pages[index];
  if (!page) {
    return;
  }
  for (const button of byId("pages").querySelectorAll("button")) {
    if (Number(button.dataset.index) === index) {
      button.setAttribute("aria-current", "page");
    } else {
      button.removeAttribute("aria-current");
    }
  }
  const main = byId("page");
  main.textContent = "";
  const heading = document.createElement("h2");
  heading.className = "page-title";
  heading.textContent = page.title;
  const body = document.createElement("div");
  body.append(clean(page.html));
  main.append(heading, body);
  main.scrollTop = 0;
  if (focus) {
    main.focus();
  }
}

function drawSite(preview, url) {
  site = preview;
  setText("site-title", site.title);
  const count = site.pages.length;
  setText(
    "site-meta",
    count +
      (count === 1 ? " page" : " pages") +
      (site.theme && site.theme.name ? " · " + site.theme.name + " theme" : ""),
  );
  const image = byId("theme-image");
  const thumbnail = site.theme && site.theme.thumbnail;
  if (typeof thumbnail === "string" && thumbnail.startsWith(CDN)) {
    image.src = thumbnail;
    image.hidden = false;
  }
  const list = byId("pages");
  list.textContent = "";
  site.pages.forEach((page, index) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.index = String(index);
    button.textContent = page.title;
    button.style.paddingInlineStart = 8 + 16 * (page.depth || 0) + "px";
    button.addEventListener("click", () => showPage(index, true));
    item.append(button);
    list.append(item);
  });
  const slot = byId("open-slot");
  slot.textContent = "";
  if (ownMakeLink(url)) {
    const open = document.createElement("simple-cta");
    open.setAttribute("link", url);
    open.setAttribute("label", "Open in Make");
    open.setAttribute("icon", "icons:open-in-new");
    // the host opens it (and asks the person); the frame can't navigate
    open.addEventListener("click", (event) => {
      event.preventDefault();
      app.openLink({ url }).catch(() => {});
    });
    slot.append(open);
  }
  const external = site.pages.some((page) =>
    /(?:src|source|image)\s*=\s*["']https?:\/\/(?!cdn\.hax\.cloud\/)/i.test(
      page.html,
    ),
  );
  setText(
    "footnote",
    "A preview of the pages with real HAX elements. The theme's own layout, and " +
      (external
        ? "images and media from other websites, appear"
        : "everything else, appear") +
      " once the site is open in Make. Nothing is made until you open it there.",
  );
  byId("waiting").hidden = true;
  byId("preview").hidden = false;
  showPage(0, false);
}

// only this server's own /make/ link, carrying a site
function ownMakeLink(url) {
  try {
    const link = new URL(url);
    return (
      link.origin === OWN_ORIGIN && link.pathname === "/make/" && !!link.hash
    );
  } catch {
    return false;
  }
}

function applyHostContext(context) {
  if (context && (context.theme === "light" || context.theme === "dark")) {
    document.documentElement.style.colorScheme = context.theme;
    document.body.classList.toggle("dark-mode", context.theme === "dark");
  }
}

app.addEventListener("toolresult", async (result) => {
  const data = result && result.structuredContent;
  const preview = data && data.preview;
  if (
    !preview ||
    !Array.isArray(preview.pages) ||
    preview.pages.length === 0 ||
    result.isError
  ) {
    showProblem(
      "There's nothing to preview: the site wasn't made. The assistant's reply says why.",
    );
    return;
  }
  await loadElements(
    ["@haxtheweb/simple-cta/simple-cta.js"].concat(preview.imports || []),
  );
  drawSite(preview, String(data.openUrl || ""));
});
app.addEventListener("hostcontextchanged", applyHostContext);

app
  .connect()
  .then(() => applyHostContext(app.getHostContext()))
  .catch(() =>
    showProblem("This preview needs a host that can show MCP Apps."),
  );
