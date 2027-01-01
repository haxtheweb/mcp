/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * The HAX MCP server: its tools, built fresh for each request (the HTTP
 * transport is stateless, see api/mcp.js).
 *
 * Rules every tool keeps:
 * - Nothing is changed anywhere. Tools answer from the snapshot data
 *   (src/data.js) or return a link; the person acts on a link themselves,
 *   and Make asks them before it takes anything.
 * - No tool fetches anything, so no input can make this server reach out
 *   to another address.
 * - Every tool declares its annotations: read-only, not destructive, closed
 *   world.
 * - make_site's in-chat preview (an MCP App, src/preview.js) draws only
 *   sanitized page HTML, and loads HAX elements only from the HAX CDN.
 */
import { McpServer } from "@modelcontextprotocol/server";
import {
  RESOURCE_MIME_TYPE,
  registerAppResource,
  registerAppTool,
} from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import pkg from "../package.json" with { type: "json" };
import { checkPages } from "./check.js";
import {
  detailsByTag,
  docs,
  elementByTag,
  elements,
  kits,
  kitsCertifiedBy,
  portPlatforms,
  portSource,
  preferredElements,
  skeletonByName,
  skeletonCategories,
  skeletons,
  themeByElement,
  themes,
} from "./data.js";
import {
  PREVIEW_URI,
  elementImports,
  previewCsp,
  previewHtml,
} from "./preview.js";
import {
  VERDICT_WORDS,
  findHook,
  findPlugin,
  gapsIn,
  likelyPlatform,
  nearPlugins,
} from "./port.js";
import { rank } from "./search.js";
import {
  DEFAULT_THEME,
  LIMITS,
  SiteInputError,
  buildSite,
  makeLink,
  machineName,
} from "./site.js";

export const SERVER_NAME = "hax";
// the HAX release this server is on: package.json, which ubiquity stamps
// (server.json follows it; test/registry.test.mjs checks they match)
export const SERVER_VERSION = pkg.version;
export const DEFAULT_PUBLIC_ORIGIN = "https://mcp.hax.cloud";
export const DEFAULT_MAKE_ORIGIN = "https://browser.hax.cloud";
// public/icon.png's size; a test checks it against the file
export const ICON_SIZE = "192x192";
const GALLERY = "https://webcomponents.hax.cloud/";
// make_site links longer than this get a warning: the assistant copies the
// link into its reply, and one wrong character breaks the packed site
export const LONG_LINK = 8000;

function longLinkWarning(length) {
  return (
    "This link is " +
    length +
    " characters long, so copy it exactly, character for character. If the person says it won't open, a character was probably lost in copying: point them to the Open in Make button in the preview if one is shown, or make a smaller first version (the home page and short outline pages) and let them add the rest in Make."
  );
}

const INSTRUCTIONS = [
  "HAX (haxtheweb.org) is a free, open source way to build websites, courses and portfolios out of accessible web components.",
  "Make (browser.hax.cloud) runs HAX entirely in the person's browser: no account, nothing to install, and sites save to their own computer or browser.",
  "To start someone's site: call list_skeletons and start_from_skeleton for a ready-made starter, or write the pages yourself and call make_site, using list_themes for the look and search_elements for HAX blocks to use in the page HTML.",
  "Before using a HAX element in page HTML, call get_element for its attributes and a working example. Call check_site on the pages before make_site and fix its errors (alt text on every image, a right answer on every question).",
  "Where the client shows MCP Apps, make_site's answer also shows a preview of the site in the conversation.",
  "list_kits and start_from_kit start a site from a Kit made by a supplier HAX certifies; the Kit asks its own questions on its page.",
  "These tools return a link for the person to open. Give it to them as a link. Make asks them before it takes the site, so nothing is made until they agree.",
  "find_replacement says what does the job of a WordPress, Drupal, Joomla or Grav plugin in HAX, one or a site's whole list, and what HAX does not do yet; say the gaps plainly to someone deciding whether to move. map_hooks is for people porting their own plugin's code.",
  "search_docs finds Learn HAX tutorials and PRAW, HAX's own documents (why it exists, its pillars, its rules). get_install_steps covers installing HAX to run on their own machine or server.",
].join(" ");

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

function jsonResult(text, structured) {
  return {
    content: [
      {
        type: "text",
        text: text + "\n\n" + JSON.stringify(structured, null, 2),
      },
    ],
    structuredContent: structured,
  };
}

// a tool answer whose link also comes as a resource_link block, so clients
// can show it as something to open without the assistant retyping it
function linkResult(text, structured, link) {
  const result = jsonResult(text, structured);
  result.content.push({
    type: "resource_link",
    uri: link.uri,
    name: link.name,
    title: link.title,
    description: link.description,
    mimeType: "text/html",
  });
  return result;
}

function errorResult(message) {
  return { content: [{ type: "text", text: message }], isError: true };
}

// one plugin's answer as a line
function replacementLine(r) {
  if (!r.listed) {
    return (
      "- " +
      r.asked +
      ": not listed" +
      (r.near.length
        ? " (near: " + r.near.map((n) => n.name).join(", ") + ")"
        : "")
    );
  }
  const names = (list) => list.map((x) => x.title).join("; ");
  return (
    "- " +
    r.name +
    ": " +
    r.answer +
    (r.covers.length ? " (" + names(r.covers) + ")" : "") +
    "." +
    (r.missing.length ? " Missing: " + names(r.missing) + "." : "") +
    (r.note ? " " + r.note : "")
  );
}

const limitField = (max, fallback) =>
  z
    .number()
    .int()
    .min(1)
    .max(max)
    .optional()
    .describe(
      "How many results to return (1-" + max + ", default " + fallback + ").",
    );

// MCP 2026-07-28 lets list results say how long a client may keep them. The
// tools, resources and data only change with a deploy and carry nothing
// per caller (no sign-in), so an hour, shared, is safe.
const CACHE_HOUR = { ttlMs: 60 * 60 * 1000, cacheScope: "public" };
const CACHE_HINTS = {
  "server/discover": CACHE_HOUR,
  "tools/list": CACHE_HOUR,
  "prompts/list": CACHE_HOUR,
  "resources/list": CACHE_HOUR,
  "resources/templates/list": CACHE_HOUR,
  "resources/read": CACHE_HOUR,
};

/**
 * @param {Object} [options]
 * @param {string} [options.publicOrigin] where this server's pages are served
 * @param {string} [options.makeOrigin] the Make to send people to
 * @param {Array} [options.kits] certified Kits in place of data/kits.json
 */
export function createServer(options) {
  const publicOrigin =
    (options && options.publicOrigin) || DEFAULT_PUBLIC_ORIGIN;
  const makeOrigin = (options && options.makeOrigin) || DEFAULT_MAKE_ORIGIN;
  // the certified Kits (data/kits.json); tests pass their own
  const kitList = (options && options.kits) || kits;
  const server = new McpServer(
    {
      name: SERVER_NAME,
      title: "HAX",
      version: SERVER_VERSION,
      websiteUrl: publicOrigin + "/",
      // the HAX mark, served from this server's own origin, for clients
      // that show an icon beside the connector
      icons: [
        {
          src: publicOrigin + "/icon.png",
          mimeType: "image/png",
          sizes: [ICON_SIZE],
        },
      ],
    },
    { instructions: INSTRUCTIONS, cacheHints: CACHE_HINTS },
  );

  const elementShape = {
    tag: z.string(),
    title: z.string(),
    description: z.string(),
    package: z.string(),
    import: z.string(),
    haxCapable: z.boolean(),
    tags: z.array(z.string()),
    demo: z.string(),
  };
  server.registerTool(
    "search_elements",
    {
      title: "Search HAX elements",
      description:
        "Search HAX's web components (the blocks HAX pages are made of, such as video-player, a11y-collapse or ddd-card) by what they do. haxCapable elements can be placed and edited in the HAX editor, so use those in page HTML for make_site. Each result links to its demo in the gallery.",
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(200)
          .describe(
            "What the element should do or be, in a few words, or its tag.",
          ),
        haxCapableOnly: z
          .boolean()
          .optional()
          .describe(
            "Only elements the HAX editor can place and edit (default true).",
          ),
        limit: limitField(25, 10),
      },
      outputSchema: {
        results: z.array(z.object(elementShape)),
        preferred: z.array(z.object({ tag: z.string(), useFor: z.string() })),
      },
      annotations: READ_ONLY,
    },
    async ({ query, haxCapableOnly, limit }) => {
      const pool =
        haxCapableOnly === false
          ? elements
          : elements.filter((e) => e.haxCapable);
      const results = rank(
        pool,
        query,
        { tag: 3, title: 3, tags: 2, description: 1 },
        limit || 10,
      ).map((e) => ({
        tag: e.tag,
        title: e.title,
        description: e.description,
        package: e.package,
        import: e.import,
        haxCapable: e.haxCapable,
        tags: e.tags,
        demo: GALLERY + "?element=" + encodeURIComponent(e.tag),
      }));
      return jsonResult(
        results.length
          ? 'HAX elements matching "' + query + '":'
          : 'No HAX elements matched "' +
              query +
              '". Try other words, or haxCapableOnly: false.',
        { results, preferred: preferredElements },
      );
    },
  );

  server.registerTool(
    "get_element",
    {
      title: "Get a HAX element's details",
      description:
        "Everything needed to write one HAX element into page HTML correctly: its attributes, the settings the HAX editor offers for it (including slots), and a working example of its markup. Call it for each HAX element you use with make_site.",
      inputSchema: {
        tag: z
          .string()
          .min(1)
          .max(100)
          .describe("The element's tag, such as multiple-choice."),
      },
      outputSchema: {
        tag: z.string(),
        title: z.string(),
        description: z.string(),
        haxCapable: z.boolean(),
        import: z.string(),
        demo: z.string(),
        attributes: z.array(
          z.object({
            name: z.string(),
            type: z.string(),
            description: z.string(),
            default: z.string(),
          }),
        ),
        settings: z.array(
          z.object({
            attribute: z.string().optional(),
            slot: z.string().optional(),
            title: z.string(),
            description: z.string(),
            input: z.string(),
            required: z.boolean(),
          }),
        ),
        example: z.string(),
      },
      annotations: READ_ONLY,
    },
    async ({ tag }) => {
      const wanted = tag.trim().toLowerCase().replace(/^<|>$/g, "");
      const element = elementByTag.get(wanted);
      if (!element) {
        const near = rank(
          elements.filter((e) => e.haxCapable),
          wanted.replace(/-/g, " "),
          { tag: 3, title: 2, tags: 1 },
          5,
        ).map((e) => e.tag);
        return errorResult(
          "HAX has no element called " +
            wanted +
            "." +
            (near.length ? " Close matches: " + near.join(", ") + "." : "") +
            " Find one with search_elements.",
        );
      }
      const details = detailsByTag.get(wanted);
      const result = {
        tag: element.tag,
        title: element.title,
        description: element.description,
        haxCapable: element.haxCapable,
        import: element.import,
        demo: GALLERY + "?element=" + encodeURIComponent(element.tag),
        attributes: details ? details.attributes : [],
        settings: details ? details.settings : [],
        example: details ? details.example : "",
      };
      return jsonResult(
        (element.haxCapable
          ? ""
          : "Note: the HAX editor can't place or edit " +
            element.tag +
            "; prefer a haxCapable element. ") +
          (details
            ? "Details for " +
              element.tag +
              ". Start from the example and change only what the page needs:"
            : "HAX doesn't list attributes for " +
              element.tag +
              "; see its demo for how it is used:"),
        result,
      );
    },
  );

  const pageShape = z.object({
    title: z
      .string()
      .min(1)
      .max(LIMITS.maxTitle)
      .describe("The page's title, shown in the menu."),
    html: z
      .string()
      .max(LIMITS.maxPageHtml)
      .describe(
        "The page body as HTML, without <html>, <head> or <body>, and without repeating the title as a heading.",
      ),
    parent: z
      .number()
      .int()
      .min(0)
      .optional()
      .describe(
        "To put this page under another one: that page's position in this list, counting from 0. It must come earlier in the list.",
      ),
  });

  server.registerTool(
    "check_site",
    {
      title: "Check pages before making a site",
      description:
        "Check the pages you are about to pass to make_site, the same way, before you call it. It reports errors to fix (images without alt text, questions with no right answer, scripts or event handlers HAX removes) and warnings (tags that aren't HAX elements, attributes an element doesn't have, an h1 inside a page). Changes nothing.",
      inputSchema: {
        pages: z
          .array(pageShape)
          .min(1)
          .max(LIMITS.maxPages)
          .describe("The pages, as you would pass them to make_site."),
      },
      outputSchema: {
        ok: z.boolean(),
        errors: z.number(),
        warnings: z.number(),
        problems: z.array(
          z.object({
            page: z.number(),
            pageTitle: z.string(),
            severity: z.enum(["error", "warning"]),
            message: z.string(),
            tag: z.string().optional(),
          }),
        ),
        elementsUsed: z.array(z.string()),
      },
      annotations: READ_ONLY,
    },
    async ({ pages }) => {
      const { problems, tagsUsed } = checkPages(pages, {
        elementByTag,
        detailsByTag,
      });
      const errors = problems.filter((p) => p.severity === "error").length;
      const warnings = problems.length - errors;
      return jsonResult(
        problems.length === 0
          ? "No problems found. The pages are ready for make_site."
          : errors +
              (errors === 1 ? " error" : " errors") +
              " and " +
              warnings +
              (warnings === 1 ? " warning" : " warnings") +
              ". Fix the errors before make_site; look at each warning.",
        {
          ok: errors === 0,
          errors,
          warnings,
          problems: problems.slice(0, 200),
          elementsUsed: tagsUsed,
        },
      );
    },
  );

  const skeletonShape = {
    machineName: z.string(),
    title: z.string(),
    description: z.string(),
    category: z.array(z.string()),
    theme: z.string().nullable(),
    image: z.string().nullable(),
    pages: z.array(z.string()),
  };
  server.registerTool(
    "list_skeletons",
    {
      title: "List HAX starter sites",
      description:
        "List HAX's skeletons: ready-made starter sites (blog, online course, portfolio, department, landing page and more) with their theme and top-level pages. Start one with start_from_skeleton.",
      inputSchema: {
        category: z
          .enum(skeletonCategories)
          .optional()
          .describe("Only skeletons in this category."),
      },
      outputSchema: { skeletons: z.array(z.object(skeletonShape)) },
      annotations: READ_ONLY,
    },
    async ({ category }) => {
      const wanted = category || "";
      const list = skeletons
        .filter((s) => !wanted || s.category.includes(wanted))
        .map((s) => ({
          machineName: s.machineName,
          title: s.title,
          description: s.description,
          category: s.category,
          theme: s.theme,
          image: s.image,
          pages: s.pages,
        }));
      return jsonResult(
        list.length
          ? "HAX skeletons" + (wanted ? " in " + category : "") + ":"
          : "No skeletons in " +
              category +
              ". Call list_skeletons without a category for all of them.",
        { skeletons: list },
      );
    },
  );

  server.registerTool(
    "start_from_skeleton",
    {
      title: "Start a site from a skeleton",
      description:
        "Get a link that opens Make (HAX in the browser) with this skeleton picked and the site name filled in. The person confirms in Make before anything is created. Give them the link.",
      inputSchema: {
        skeleton: z
          .string()
          .min(1)
          .max(100)
          .describe("The skeleton's machineName from list_skeletons."),
        siteName: z
          .string()
          .max(200)
          .optional()
          .describe("A name for the new site."),
      },
      outputSchema: { openUrl: z.string(), skeleton: z.string() },
      annotations: READ_ONLY,
    },
    async ({ skeleton, siteName }) => {
      if (!skeletonByName.has(skeleton)) {
        return errorResult(
          "There is no skeleton called " +
            skeleton +
            ". Call list_skeletons for the ones HAX ships.",
        );
      }
      const url = new URL("/", makeOrigin);
      url.searchParams.set("skeleton", skeleton);
      if (siteName && siteName.trim()) {
        url.searchParams.set("name", siteName.trim().slice(0, 200));
      }
      return linkResult(
        "Open this link to start the site in Make. It asks before creating anything:",
        { openUrl: url.href, skeleton },
        {
          uri: url.href,
          name: "start-" + skeleton,
          title: "Start " + skeletonByName.get(skeleton).title + " in Make",
          description: "Opens Make with this skeleton picked.",
        },
      );
    },
  );

  server.registerTool(
    "list_themes",
    {
      title: "List HAX themes",
      description:
        "List the themes HAX ships (the look and layout of a site), optionally only those matching some words. Pass a theme's element to make_site.",
      inputSchema: {
        query: z
          .string()
          .max(200)
          .optional()
          .describe(
            "Words for the look or use, such as course, portfolio, blog, sidebar or minimal.",
          ),
        limit: limitField(60, 60),
      },
      outputSchema: {
        themes: z.array(
          z.object({
            element: z.string(),
            name: z.string(),
            description: z.string(),
            category: z.array(z.string()),
            layout: z.string(),
            thumbnail: z.string().nullable(),
          }),
        ),
        defaultTheme: z.string(),
      },
      annotations: READ_ONLY,
    },
    async ({ query, limit }) => {
      const list = rank(
        themes,
        query || "",
        { element: 3, name: 3, category: 2, layout: 2, description: 1 },
        limit || 60,
      ).map((t) => ({
        element: t.element,
        name: t.name,
        description: t.description,
        category: t.category,
        layout: t.layout,
        thumbnail: t.thumbnail,
      }));
      return jsonResult("HAX themes:", {
        themes: list,
        defaultTheme: DEFAULT_THEME,
      });
    },
  );

  registerAppResource(
    server,
    "HAX site preview",
    PREVIEW_URI,
    {
      description:
        "A preview of a site make_site built: its pages drawn with real HAX elements, and Open in Make.",
    },
    async () => ({
      contents: [
        {
          uri: PREVIEW_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: previewHtml(publicOrigin),
          _meta: {
            ui: { csp: previewCsp(publicOrigin), prefersBorder: true },
          },
        },
      ],
    }),
  );

  registerAppTool(
    server,
    "make_site",
    {
      title: "Make a HAX site",
      description:
        "Build a HAX site from pages you write and get a link that opens it in Make (HAX in the browser), where the person can keep editing and publish it. Write each page's body as semantic HTML (headings, paragraphs, lists, links, images by https address); HAX elements from search_elements work too, written as get_element shows. Run check_site on the pages first. The site travels inside the link and is assembled in the person's browser; Make shows them what is arriving and asks before taking it. Give them the link. Clients that show MCP Apps also show a preview of the site.",
      inputSchema: {
        title: z
          .string()
          .min(1)
          .max(LIMITS.maxTitle)
          .describe("The site's title."),
        description: z
          .string()
          .max(LIMITS.maxDescription)
          .optional()
          .describe("One or two sentences about the site."),
        theme: z
          .string()
          .max(100)
          .optional()
          .describe(
            "A theme element from list_themes (default " + DEFAULT_THEME + ").",
          ),
        pages: z
          .array(pageShape)
          .min(1)
          .max(LIMITS.maxPages)
          .describe(
            "The pages in menu order. The first page is the home page.",
          ),
      },
      outputSchema: {
        openUrl: z.string(),
        siteName: z.string(),
        theme: z.string(),
        pages: z.array(z.string()),
        linkLength: z.number(),
        warning: z.string().optional(),
        // for the in-chat preview (left out of the text the model reads)
        preview: z
          .object({
            title: z.string(),
            theme: z.object({
              element: z.string(),
              name: z.string(),
              thumbnail: z.string().nullable(),
            }),
            pages: z.array(
              z.object({
                title: z.string(),
                html: z.string(),
                depth: z.number(),
              }),
            ),
            imports: z.array(z.string()),
          })
          .optional(),
      },
      annotations: { ...READ_ONLY, idempotentHint: false },
      _meta: { ui: { resourceUri: PREVIEW_URI } },
    },
    async (input) => {
      try {
        const built = buildSite(input, themeByElement);
        const theme = built.siteJson.metadata.theme.element;
        const openUrl = makeLink(publicOrigin, built, theme);
        const summary = {
          openUrl,
          siteName: machineName(input.title),
          theme,
          pages: built.siteJson.items.map((i) => i.title),
          linkLength: openUrl.length,
        };
        if (openUrl.length > LONG_LINK) {
          summary.warning = longLinkWarning(openUrl.length);
        }
        const themeInfo = themeByElement.get(theme);
        const depthOf = (index, seen = 0) =>
          input.pages[index].parent === undefined || seen > LIMITS.maxDepth
            ? 0
            : 1 + depthOf(input.pages[index].parent, seen + 1);
        const preview = {
          title: built.siteJson.title,
          theme: {
            element: theme,
            name: (themeInfo && themeInfo.name) || theme,
            thumbnail: (themeInfo && themeInfo.thumbnail) || null,
          },
          pages: input.pages.map((page, index) => ({
            title: page.title,
            html: page.html,
            depth: depthOf(index),
          })),
          imports: elementImports(
            input.pages.map((page) => page.html),
            elementByTag,
          ),
        };
        return {
          content: [
            {
              type: "text",
              text:
                "The site is ready. Give the person this link: it opens a page that hands the site to Make, which asks them before taking it." +
                (summary.warning ? " " + summary.warning : "") +
                "\n\n" +
                JSON.stringify(summary, null, 2),
            },
            {
              type: "resource_link",
              uri: openUrl,
              name: summary.siteName,
              title: "Open " + built.siteJson.title + " in Make",
              description:
                "Hands the site to Make, which asks before taking it.",
              mimeType: "text/html",
            },
          ],
          structuredContent: { ...summary, preview },
        };
      } catch (error) {
        if (error instanceof SiteInputError) {
          return errorResult(error.message);
        }
        throw error;
      }
    },
  );

  const kitShape = {
    supplier: z.string(),
    supplierName: z.string(),
    owner: z.string(),
    id: z.string(),
    name: z.string(),
    description: z.string(),
    kind: z.enum(["hosted", "file"]),
    cost: z.string(),
    asksQuestions: z.boolean(),
    carriesCustomCode: z.boolean(),
    buildsInBrowser: z.boolean(),
    theme: z.string().nullable(),
    label: z.string(),
  };
  const certifiedLabel =
    "From a certified supplier (certified by " + kitsCertifiedBy + ")";
  const kitSummary = (k) => ({
    supplier: k.supplier.machineName,
    supplierName: k.supplier.name,
    owner: k.supplier.owner,
    id: k.id,
    name: k.name,
    description: k.description,
    kind: k.kind,
    cost: k.cost,
    asksQuestions: k.includes.choices,
    carriesCustomCode: k.includes.customCode,
    buildsInBrowser: k.capabilities.buildsInBrowser,
    theme: k.includes.theme,
    label: certifiedLabel,
  });
  server.registerTool(
    "list_kits",
    {
      title: "List certified Kits",
      description:
        "List Kits from Kit suppliers HAX certifies: starting points for a site made by someone other than HAX (a generator, a course kit, an organization's starters). Each names its supplier, whether it asks questions, and whether it carries its own code. Start one with start_from_kit. For HAX's own starters, use list_skeletons.",
      inputSchema: {
        query: z
          .string()
          .max(200)
          .optional()
          .describe("Words for what the site is for, such as course or lab."),
        limit: limitField(50, 20),
      },
      outputSchema: {
        kits: z.array(z.object(kitShape)),
        certifiedBy: z.string(),
      },
      annotations: READ_ONLY,
    },
    async ({ query, limit }) => {
      const list = rank(
        kitList,
        query || "",
        { name: 3, description: 1 },
        limit || 20,
      ).map(kitSummary);
      return jsonResult(
        list.length
          ? "Certified Kits" + (query ? ' matching "' + query + '"' : "") + ":"
          : kitList.length
            ? 'No certified Kit matched "' +
              query +
              '". Call list_kits without a query for all of them.'
            : "No certified Kits are listed right now. HAX's own starters are in list_skeletons.",
        { kits: list, certifiedBy: kitsCertifiedBy },
      );
    },
  );

  server.registerTool(
    "start_from_kit",
    {
      title: "Start a site from a certified Kit",
      description:
        "Get the link that starts a site from a Kit list_kits returned. A hosted Kit opens on its supplier's own page, which asks the Kit's own questions (pass on what the person told you, such as levels or weeks, so they can answer them there) and then hands the site to Make, which asks the person before taking it. A file Kit is a package to add to a HAX Workbench. Give them the link and say who made the Kit.",
      inputSchema: {
        supplier: z
          .string()
          .min(1)
          .max(200)
          .describe("The Kit's supplier, from list_kits."),
        kit: z
          .string()
          .min(1)
          .max(100)
          .describe("The Kit's id, from list_kits."),
      },
      outputSchema: {
        openUrl: z.string(),
        kit: z.object(kitShape),
        next: z.string(),
      },
      annotations: READ_ONLY,
    },
    async ({ supplier, kit }) => {
      const found = kitList.find(
        (k) => k.supplier.machineName === supplier && k.id === kit,
      );
      if (!found) {
        return errorResult(
          "There is no certified Kit " +
            kit +
            " from " +
            supplier +
            ". Call list_kits for the Kits listed now.",
        );
      }
      const summary = kitSummary(found);
      const next =
        found.kind === "hosted"
          ? found.name +
            " opens on " +
            found.supplier.name +
            "'s page" +
            (found.includes.choices ? ", asks its questions" : "") +
            " and hands the site to Make, which asks before taking it" +
            (found.includes.customCode
              ? ". The site carries its supplier's own code, and Make says so first"
              : "") +
            ". HAX certified the supplier, not this site."
          : found.name +
            " is a file Kit: download it from this link and add it to a HAX Workbench, which asks before installing it. HAX certified the supplier, not this file.";
      return linkResult(
        next,
        { openUrl: found.url, kit: summary, next },
        {
          uri: found.url,
          name: found.supplier.machineName + "-" + found.id,
          title: found.name + " from " + found.supplier.name,
          description: certifiedLabel,
        },
      );
    },
  );

  server.registerTool(
    "remix_site",
    {
      title: "Remix a published HAX site",
      description:
        "Get a link that opens Make with a published HAX site's address filled into its import, so the person can make their own copy to change. Make fetches nothing until they continue.",
      inputSchema: {
        url: z
          .string()
          .url()
          .max(2048)
          .describe("The published HAX site's address (http or https)."),
      },
      outputSchema: { openUrl: z.string() },
      annotations: READ_ONLY,
    },
    async ({ url }) => {
      let address;
      try {
        address = new URL(url);
      } catch {
        return errorResult("That is not a web address.");
      }
      if (
        (address.protocol !== "https:" && address.protocol !== "http:") ||
        address.username ||
        address.password
      ) {
        return errorResult(
          "The address must be http or https, without a login.",
        );
      }
      address.search = "";
      address.hash = "";
      const open = new URL("/", makeOrigin);
      open.searchParams.set("remix", address.href);
      return linkResult(
        "Open this link to remix the site in Make:",
        { openUrl: open.href },
        {
          uri: open.href,
          name: "remix-site",
          title: "Remix " + address.host + " in Make",
          description: "Opens Make with this site in its import.",
        },
      );
    },
  );

  const docShape = {
    site: z.string(),
    title: z.string(),
    url: z.string(),
    summary: z.string(),
  };
  server.registerTool(
    "search_docs",
    {
      title: "Search HAX docs",
      description:
        "Search Learn HAX (learn.hax.cloud tutorials and reference) and PRAW (hax.cloud: why HAX exists, its pillars, worldview, rules and ecosystem) for pages about a topic. Results link to the page.",
      inputSchema: {
        query: z.string().min(1).max(200).describe("What to look for."),
        site: z
          .enum(["all", "learn", "praw"])
          .optional()
          .describe(
            "learn for how-to and reference, praw for the why and the rules, all for both (default).",
          ),
        limit: limitField(20, 8),
      },
      outputSchema: { results: z.array(z.object(docShape)) },
      annotations: READ_ONLY,
    },
    async ({ query, site, limit }) => {
      const pool =
        site && site !== "all" ? docs.filter((d) => d.site === site) : docs;
      const results = rank(
        pool,
        query,
        { title: 3, tags: 2, summary: 1 },
        limit || 8,
      ).map((d) => ({
        site: d.site,
        title: d.title,
        url: d.url,
        summary: d.summary,
      }));
      return jsonResult(
        results.length
          ? 'HAX pages about "' + query + '":'
          : 'Nothing matched "' + query + '". Try other words.',
        { results },
      );
    },
  );

  const platformField = z
    .enum(Object.keys(portPlatforms))
    .describe("What the old site runs on.");
  const namedShape = z.object({
    kind: z.string(),
    id: z.string(),
    title: z.string(),
    file: z.string().optional(),
    link: z.string().optional(),
  });
  server.registerTool(
    "find_replacement",
    {
      title: "What replaces this plugin in HAX?",
      description:
        "For someone moving a site to HAX: what does the job of their WordPress plugin, Drupal module, Joomla extension or Grav plugin. Give one name or the site's whole list. Each answer says whether HAX does it, a HAX plugin does it, HAX does part of it, does not do it yet, or has no need of it, and what is missing. Leave names out for an overview of a platform. Answers come from a fixed list of well known plugins: when one is not listed, say so instead of guessing.",
      inputSchema: {
        platform: platformField
          .optional()
          .describe(
            "What the old site runs on. Left out, it is taken to be the platform that knows most of the names; needed for an overview.",
          ),
        names: z
          .array(z.string().min(1).max(120))
          .max(150)
          .optional()
          .describe(
            "Plugins, modules or extensions, by folder name or title, such as contact-form-7 or Yoast SEO.",
          ),
      },
      outputSchema: {
        platform: z.string(),
        guide: z.string(),
        listed: z.number(),
        counts: z.record(z.string(), z.number()),
        results: z.array(
          z.object({
            asked: z.string(),
            listed: z.boolean(),
            name: z.string().optional(),
            does: z.string().optional(),
            verdict: z.string().optional(),
            answer: z.string().optional(),
            covers: z.array(namedShape).optional(),
            missing: z.array(namedShape).optional(),
            note: z.string().optional(),
            near: z
              .array(
                z.object({
                  name: z.string(),
                  does: z.string(),
                  verdict: z.string(),
                }),
              )
              .optional(),
          }),
        ),
        gaps: z.array(
          z.object({
            title: z.string(),
            issue: z.string(),
            wantedBy: z.array(z.string()),
          }),
        ),
        source: z.string(),
      },
      annotations: READ_ONLY,
    },
    async ({ platform, names }) => {
      const asked = [...new Set((names || []).map((n) => n.trim()))].filter(
        Boolean,
      );
      const id = platform || likelyPlatform(asked, portPlatforms);
      if (!id) {
        return errorResult(
          asked.length
            ? "None of these names are in HAX's tables for WordPress, Drupal, Joomla or Grav. Say which platform they are from to see the nearest ones."
            : "Say which platform: " +
                Object.keys(portPlatforms).join(", ") +
                ".",
        );
      }
      const table = portPlatforms[id];
      const results = asked.map((name) => {
        const plugin = findPlugin(name, table);
        return plugin
          ? {
              asked: name,
              listed: true,
              name: plugin.name,
              does: plugin.does,
              verdict: plugin.verdict,
              answer: VERDICT_WORDS[plugin.verdict],
              covers: plugin.covers,
              missing: plugin.missing,
              note: plugin.note,
            }
          : { asked: name, listed: false, near: nearPlugins(name, table) };
      });
      const rows = asked.length
        ? results.filter((r) => r.listed)
        : table.plugins;
      const counts = {};
      for (const verdict of Object.keys(VERDICT_WORDS)) {
        counts[verdict] = rows.filter((r) => r.verdict === verdict).length;
      }
      const unlisted = results.filter((r) => !r.listed).length;
      if (unlisted) {
        counts.notListed = unlisted;
      }
      const structured = {
        platform: id,
        guide: table.guide,
        listed: table.plugins.length,
        counts,
        results,
        gaps: gapsIn(rows),
        source: portSource,
      };
      const lines = asked.length
        ? [
            "What replaces these " +
              table.label +
              " " +
              table.calls +
              " in HAX:",
            ...results.map(replacementLine),
          ]
        : [
            "How " +
              table.plugins.length +
              " well known " +
              table.label +
              " " +
              table.calls +
              " come out in HAX:",
            ...Object.entries(VERDICT_WORDS).map(
              ([verdict, said]) => "- " + said + ": " + counts[verdict],
            ),
          ];
      if (structured.gaps.length) {
        lines.push(
          "",
          "Not in HAX yet:",
          ...structured.gaps.map(
            (gap) =>
              "- " +
              gap.title +
              " (" +
              gap.wantedBy.join(", ") +
              ")" +
              (gap.issue ? " " + gap.issue : ""),
          ),
        );
      }
      if (unlisted) {
        lines.push(
          "",
          "Not listed says nothing about whether HAX does the job. The names beside it only sound alike and may be something else.",
        );
      }
      lines.push("", "The guide for moving: " + table.guide);
      return {
        // a line for each: a whole site's list is long as JSON
        content: [
          { type: "text", text: lines.join("\n") },
          {
            type: "resource_link",
            uri: table.guide,
            name: "move-from-" + id,
            title: "Move from " + table.label,
            description:
              "What a " +
              table.label +
              " site becomes in HAX, what is missing, and the steps.",
            mimeType: "text/html",
          },
        ],
        structuredContent: structured,
      };
    },
  );

  server.registerTool(
    "map_hooks",
    {
      title: "What does this hook become in a HAX plugin?",
      description:
        "For developers porting their own WordPress, Drupal, Joomla or Grav plugin to a HAX plugin: what each hook, filter or event becomes, and what each kind of thing a plugin declares (a post type, block, route, setting, scheduled job) becomes. map means it has a counterpart, drop means HAX needs nothing, review means somebody has to read the code. Port the behavior and never copy the code: most of these plugins are GPL and HAX is Apache-2.0.",
      inputSchema: {
        platform: platformField,
        hooks: z
          .array(z.string().min(1).max(160))
          .max(150)
          .optional()
          .describe(
            "Hooks, filters or events the plugin uses, such as save_post, hook_form_alter or onPageInitialized. Leave out for only what declarations become.",
          ),
      },
      outputSchema: {
        platform: z.string(),
        hooks: z.array(
          z.object({
            hook: z.string(),
            do: z.string(),
            to: z.array(namedShape),
            note: z.string(),
            otherPlugin: z.string().optional(),
          }),
        ),
        declares: z.array(
          z.object({
            kind: z.string(),
            do: z.string(),
            to: z.array(namedShape),
            note: z.string(),
          }),
        ),
        source: z.string(),
      },
      annotations: READ_ONLY,
    },
    async ({ platform, hooks }) => {
      const table = portPlatforms[platform];
      const asked = [...new Set((hooks || []).map((h) => h.trim()))].filter(
        Boolean,
      );
      const answers = asked.map((hook) => {
        const found = findHook(hook, table);
        if (found && !found.otherPlugin) {
          return { hook, do: found.do, to: found.to, note: found.note };
        }
        return found
          ? {
              hook,
              do: "review",
              to: [],
              note: "Another plugin fires this one. Look that plugin up with find_replacement.",
              otherPlugin: found.otherPlugin,
            }
          : {
              hook,
              do: "unknown",
              to: [],
              note: "Not in the table. It may be the plugin's own, or one nobody has answered yet.",
            };
      });
      return jsonResult("What " + table.label + " becomes in a HAX plugin:", {
        platform,
        hooks: answers,
        // the full list of declarations comes when no hooks are asked for
        declares: asked.length ? [] : table.declares,
        source: portSource,
      });
    },
  );

  server.registerTool(
    "get_install_steps",
    {
      title: "How to install HAX",
      description:
        "How to run HAX: in the browser with nothing to install (Make), on your own computer with the HAX command line tool, or on a server (haxcms-nodejs or haxcms-php).",
      inputSchema: {},
      outputSchema: {
        options: z.array(
          z.object({
            name: z.string(),
            forWhom: z.string(),
            steps: z.array(z.string()),
            more: z.string(),
          }),
        ),
      },
      annotations: READ_ONLY,
    },
    async () =>
      jsonResult("Ways to run HAX:", {
        options: [
          {
            name: "Make (HAX in the browser)",
            forWhom: "Anyone. Nothing to install and no account.",
            steps: [
              "Open " + makeOrigin + "/",
              "Pick a starter and name the site. It saves to a folder on your computer or to browser storage.",
              "Publish from Make when you are ready.",
            ],
            more: makeOrigin + "/",
          },
          {
            name: "HAX command line tool",
            forWhom: "People comfortable with a terminal. Needs Node.js.",
            steps: [
              "npm install @haxtheweb/create --global",
              "hax site mysite --y",
              "cd mysite && hax serve",
            ],
            more: "https://github.com/haxtheweb/create",
          },
          {
            name: "HAXcms on a server",
            forWhom: "People hosting sites for others.",
            steps: [
              "Node.js: follow https://github.com/haxtheweb/haxcms-nodejs",
              "PHP: follow https://github.com/haxtheweb/haxcms-php",
            ],
            more: "https://haxtheweb.org/",
          },
        ],
      }),
  );

  return server;
}
