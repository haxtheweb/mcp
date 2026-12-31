# Security

Report a vulnerability privately, not as a public issue, through the unified issue queue's [private vulnerability reporting](https://github.com/haxtheweb/issues/security/advisories/new) or by email to hax@psu.edu. Private reporting is turned on in `haxtheweb/issues` only, so this repository has no "Report a vulnerability" button. The full policy is the [HAX Security Policy](https://github.com/haxtheweb/issues/blob/master/SECURITY.md).

## Rules the code keeps

These are the invariants a change must not break. The code repeats them where they are kept.

**The server changes nothing and reaches nowhere.**

- Every tool is read-only: it answers from `data/*.json`, bundled at build time, or returns a link. Tools are annotated `readOnlyHint: true`, `destructiveHint: false`, `openWorldHint: false`.
- No tool fetches anything, so no input can make the server contact another address. Only the build (`scripts/build-data.mjs`) fetches, from fixed addresses.
- The MCP endpoint is stateless: no sessions, no accounts, no cookies, nothing written. Any origin may call it (CORS `*`), because there is nothing for another origin to borrow.
- Request bodies are capped (`MAX_BODY_BYTES` in `api/mcp.js`) and every tool input has a length limit in its schema.

**A site from `make_site` lives only in its link.**

- The site travels in the link's fragment, which browsers never send to a server.
- The `/make/` page checks the version, the shapes and every file path before using anything, and takes a file only when `site.json` names it as a page's location (`public/make/payload.js`). Inflated size is capped.
- The page shows what arrived as text only (`textContent`); lint forbids writing `innerHTML` in `public/`.
- The site goes only to the Make named in the page's `hax-make-origin` meta tag, after the person presses the button, and Make asks them again before it takes it. Make imports it through HAXcms's import route, which sanitizes it like any import.
- The fragment is taken out of the address bar once read, so it is not copied into the handoff offer's generator address.
- The pages are served with a Content-Security-Policy that allows scripts only from this origin, Make's and the HAX CDN (cdn.hax.cloud, for the DDD design system and HAX elements that draw the pages), and forbids framing.

**The in-chat preview draws only sanitized pages.**

- `make_site` names a `ui://` MCP App resource (`src/preview.js`). It is a fixed page: it holds no site, and its one script is `public/preview/preview.js` from this server's own origin. The site arrives in the tool result.
- Page HTML is sanitized with DOMPurify before it is drawn, and is drawn as nodes, never written as an HTML string: no `<script>`, `<style>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `<base>`, `<link>` or `<meta>`; no event handler attributes; no `javascript:`, `vbscript:` or `data:` address in any attribute, read the way a browser reads it (`src/address.js`, which `check_site` uses too). The rules are in `public/preview/clean.js`, and `test/clean.test.mjs` runs them. Custom elements keep their content and lowercase attributes.
- HAX elements load only from the HAX CDN, and only the modules this server names from its own element list, shaped like a HAX package path (`IMPORT_PATH`).
- Text from the site (titles, theme name) is set as text.
- The resource declares only this server's origin and the HAX CDN for scripts, styles and images, the HAX CDN for requests, and the video hosts video-player embeds for frames.
- Open in Make opens only this server's own `/make/` link carrying a site, and only through the host, which asks the person.
- `check_site` reads the pages and the bundled data only, and changes nothing.

**Links point where they say.**

- `start_from_skeleton` takes only skeletons in the bundled list.
- `remix_site` takes only http and https addresses without a login, and drops their query and fragment.
- `start_from_kit` takes only Kits in the bundled list, and that list holds only Kits from the suppliers Make certifies, each read from its supplier's own origin and checked against kit-schema at build time (`scripts/kit-data.mjs`); every Kit address in it is https. A Kit is labelled at most "From a certified supplier", never as approved by HAX.
- Every link a tool returns is the same address in the text, the structured result and the `resource_link` block.
