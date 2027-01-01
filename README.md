# HAX connector (mcp.hax.cloud)

HAX's remote MCP server. An AI assistant that speaks the [Model Context Protocol](https://modelcontextprotocol.io/), such as Claude, can search HAX and start a site for someone: it writes the pages, or picks one of HAX's starter sites, and hands the person a link that opens the site in [Make](https://browser.hax.cloud/), HAX in the browser. Make asks the person before it takes anything.

- **Address:** `https://mcp.hax.cloud/mcp` (Streamable HTTP, no sign-in)
- **Planned listing:** Anthropic's Connectors Directory ([haxtheweb/issues#3536](https://github.com/haxtheweb/issues/issues/3536))

## Tools

| Tool                  | What it does                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `make_site`           | Builds a HAX site from pages the assistant writes (HTML) and returns a link that opens it in Make; clients with MCP Apps also show a preview |
| `check_site`          | Checks draft pages before `make_site`: alt text, right answers on questions, tags and attributes HAX has                                     |
| `get_element`         | One HAX element's attributes, editor settings and a working example of its markup                                                            |
| `list_skeletons`      | HAX's starter sites (blog, online course, portfolio, department, landing page and more)                                                      |
| `start_from_skeleton` | A Make link with a skeleton picked and the site name filled in (`?skeleton=&name=`)                                                          |
| `remix_site`          | A Make link that opens a published HAX site in its import (`?remix=`)                                                                        |
| `list_kits`           | Kits from Kit suppliers HAX certifies (Make's certified list), with who made each and whether it asks questions or carries its own code      |
| `start_from_kit`      | The link that starts a certified Kit: a hosted Kit's own page, which asks its questions and hands the site to Make                           |
| `search_elements`     | HAX web components by what they do, with gallery demo links                                                                                  |
| `list_themes`         | The themes HAX ships; `make_site` takes one by its element name                                                                              |
| `search_docs`         | [Learn HAX](https://learn.hax.cloud/) tutorials and [PRAW](https://hax.cloud/) documents                                                     |
| `find_replacement`    | What does the job of a WordPress, Drupal, Joomla or Grav plugin in HAX, for one or a whole list, and what HAX does not do yet                |
| `map_hooks`           | For porting a plugin's own code: what its hooks and declarations become in a HAX plugin                                                      |
| `get_install_steps`   | Running HAX in the browser, with the HAX CLI, or on a server                                                                                 |

Every tool is annotated read-only, not destructive and closed world: tools answer from data bundled with the server or return a link, and nothing anywhere changes until the person opens a link and says yes in Make.

## How `make_site` gets a site into Make

1. The tool turns the pages into a HAXcms site (`site.json` plus `pages/<id>/index.html`, `src/site.js`) and packs it, deflated and base64url, into the **fragment** of a link to `https://mcp.hax.cloud/make/#…`.
2. When the person opens the link, their browser loads `/make/` without sending the fragment, so the server never receives the site. The page unpacks it, checks it with HAXcms's own import rules (`hax-site-check.js`, served by Make), and builds the site zip in the browser.
3. **Open in Make** hands the zip to Make with Make's `open-in-hax.js`: the [`hax-handoff` protocol](https://github.com/haxtheweb/haxcms-browser#open-in-hax-hand-a-site-over-from-another-website) ([haxtheweb/issues#3405](https://github.com/haxtheweb/issues/issues/3405)). Make names this server in its prompt (it is a [Kit supplier](https://github.com/haxtheweb/kit-schema): `/.well-known/kit-supplier.json`, one Kit per theme), and imports the site through HAXcms's import route, which sanitizes it like any import.

### The preview in the conversation

`make_site` names an [MCP App](https://modelcontextprotocol.io/extensions/apps/overview) resource, `ui://hax/site-preview.html` (`src/preview.js`). Hosts that show MCP Apps, such as Claude, draw it beside the tool's answer: the site's pages drawn with real HAX elements from the HAX CDN, a page list, and **Open in Make**, which opens the same link through the host. The page's script is `public/preview/preview.js`, served from this server; it imports the MCP Apps client and DOMPurify from `public/preview/vendor/`, which `npm run build:public` copies from `node_modules` (not committed). Page HTML is sanitized before it is drawn (SECURITY.md). The theme's own layout, and images from other websites, show once the site is in Make. Clients without MCP Apps get the link as before.

### Long links

The whole site travels in the link, so the assistant has to copy it into its reply exactly. `make_site` reports `linkLength`, and past 8,000 characters (`LONG_LINK`) adds a `warning` telling the assistant to copy it exactly and, if it won't open, to point to the preview's Open in Make or make a smaller first version. Every tool that returns a link also returns it as a `resource_link` content block, so clients can show it as something to open without the assistant retyping it.

### Kits

`list_kits` and `start_from_kit` offer Kits only from the suppliers Make certifies, until the trust list v2 and suppliers.hax.cloud are live ([haxtheweb/issues#3536](https://github.com/haxtheweb/issues/issues/3536)). They are labelled "From a certified supplier", never "HAX approved": HAX certified the supplier, not the site its Kit makes. A hosted Kit asks its own questions on its own page and hands the site to Make with Open in HAX, so Make's consent screen still decides.

Starting from a skeleton and remixing need no handoff: Make already takes `?skeleton=<name>&name=<site>` and `?remix=<address>`.

## Where the search data comes from

`npm run build` writes `data/*.json` (`scripts/build-data.mjs`) and then `public/.well-known/kit-supplier.json` (`scripts/build-public.mjs`):

| File                        | Source                                                                                                                                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `data/elements.json`        | [webcomponents.hax.cloud/elements-catalog.json](https://webcomponents.hax.cloud/elements-catalog.json)                                                                                                                    |
| `data/element-details.json` | each HAX-capable element's `haxProperties` (settings, `demoSchema`) from the HAX CDN, and its `custom-elements.json` from webcomponents master                                                                            |
| `data/skeletons.json`       | haxcms-nodejs main, `src/coreConfig/skeletons/*.json`                                                                                                                                                                     |
| `data/themes.json`          | haxcms-nodejs main, `src/coreConfig/themes.json` (not hidden)                                                                                                                                                             |
| `data/docs.json`            | Learn's and hax.cloud's `site.json` and `llms.txt`, and [PRAW's llms.txt](https://github.com/haxtheweb/praw/blob/main/llms.txt)                                                                                           |
| `data/kits.json`            | the suppliers Make certifies ([browser.hax.cloud/kit-suppliers.json](https://browser.hax.cloud/kit-suppliers.json)), each supplier's `/.well-known/kit-supplier.json` checked against kit-schema (`scripts/kit-data.mjs`) |
| `data/port.json`            | create main, the tables `hax port` answers from ([`src/lib/port`](https://github.com/haxtheweb/create/tree/main/src/lib/port)), with their names turned into words and links (`scripts/port-data.mjs`)                    |

Vercel runs the build on every deploy, and `.github/workflows/vercel-nightly.yml` asks for a build of main every night, so the data follows HAX without commits here. A source that can't be reached keeps the copy committed in this repository (`--strict` fails instead). The server only reads these files: it fetches nothing while answering a request.

## Develop

Node.js 22 or later.

```bash
npm ci
npm run serve        # http://localhost:3000/ with MCP at /mcp
npm run precheck     # format check, lint, tests
```

The endpoint speaks MCP 2026-07-28 (stateless: no `initialize`, each request names its protocol version) and still answers clients on the 2025 revisions.

Point the MCP Inspector (`npx @modelcontextprotocol/inspector`) at `http://localhost:3000/mcp` with the Streamable HTTP transport. With `npm run serve`, `make_site` links point at the local server and hand sites to the real Make.

The tests run HAXcms's own site zip importer on what `make_site` produces, from a haxcms-nodejs checkout with its dependencies installed:

```bash
git clone --depth 1 https://github.com/haxtheweb/haxcms-nodejs .haxcms-nodejs
(cd .haxcms-nodejs && yarn install --frozen-lockfile --ignore-scripts)
npm test
```

Without it those tests are skipped locally; CI always runs them against haxcms-nodejs main. `HAXCMS_NODEJS_DIR` points at another checkout.

## Deploy (Vercel)

`vercel.json` holds it all: `npm run build`, `public/` as the static output, `api/mcp.js` as the function, `/mcp` rewritten to it, and the security headers. Set the production domain to `mcp.hax.cloud`. Optional environment variables:

- `PUBLIC_ORIGIN`: where this server is served (default `https://mcp.hax.cloud`), used in `make_site` links and the Kit supplier definition
- `MAKE_ORIGIN`: the Make to send people to (default `https://browser.hax.cloud`). A self-hosted copy also changes the `hax-make-origin` meta tag and the `script-src` in `vercel.json`.

## Before submitting to the directory

Anthropic's [submission guide](https://claude.com/docs/connectors/building/submission) and [review criteria](https://claude.com/docs/connectors/building/review-criteria). Checklist:

- [ ] Deployed at `https://mcp.hax.cloud/mcp`, with the nightly deploy hook set
- [ ] Every tool exercised in the MCP Inspector
- [ ] Every tool exercised as a custom connector in Claude (Settings, Connectors, Add custom connector)
- [ ] A `make_site` link opened and handed to Make on desktop and phone
- [ ] Submitted from the organization account at claude.ai/directory/manage
- [ ] Listed in the open MCP Registry too (below)

## The open MCP Registry

`server.json` is this server's entry in the [MCP Registry](https://registry.modelcontextprotocol.io), as `io.github.haxtheweb/mcp`: a remote-only entry pointing at `https://mcp.hax.cloud/mcp`, with the same icon the server names in `initialize`. `test/registry.test.mjs` keeps its version, address and icon in step with the server.

To publish, bump the version in `package.json`, `server.json` and `SERVER_VERSION` (`src/server.js`) together, deploy, then run the **mcp-registry** workflow from the Actions tab. It validates `server.json` with the registry's own `mcp-publisher` (pinned and signature-checked) and signs in with GitHub OIDC, so it needs no secret. Give the `mcp-registry` environment a required reviewer so each publish waits for approval.

## Related

- [haxtheweb/haxcms-browser](https://github.com/haxtheweb/haxcms-browser): Make, which this hands sites to
- [haxtheweb/kit-schema](https://github.com/haxtheweb/kit-schema): Kit suppliers and the handoff protocol
- [haxtheweb/haxcms-mcp](https://github.com/haxtheweb/haxcms-mcp): the MCP server for working on sites in a HAXcms you run (separate; needs sign-in)

## License

Apache-2.0. Issues go to the unified queue: [haxtheweb/issues](https://github.com/haxtheweb/issues/issues).
