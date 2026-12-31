/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * check_site's checks: what in a draft page would not work, or not be
 * accessible, once the site is in HAX. It reads the HTML and the snapshot
 * data only; it changes nothing and reaches nowhere.
 *
 * Each problem has a severity:
 * - "error": the page breaks a rule HAX keeps (an image without alt text, a
 *   question with no right answer, a script HAX removes on import)
 * - "warning": it may not do what the writer meant (a tag HAX doesn't have,
 *   an attribute the element doesn't read, an h1 inside a page)
 */
import { codeScheme } from "./address.js";
import { Parser } from "htmlparser2";

// attributes any element may carry
const GLOBAL_ATTRIBUTES = new Set([
  "id",
  "class",
  "style",
  "title",
  "lang",
  "dir",
  "hidden",
  "slot",
  "role",
  "tabindex",
  "part",
  "translate",
  "inert",
  "draggable",
  "contenteditable",
  "spellcheck",
  "accesskey",
  "autofocus",
  "is",
  "itemscope",
  "itemtype",
  "itemprop",
  "itemid",
  "itemref",
  "property",
  "resource",
  "typeof",
  "vocab",
  "prefix",
  "about",
  "rel",
  "content",
]);

// questions HAX grades: each needs an <input> marked data-correct
const NEEDS_CORRECT_ANSWER = new Set([
  "multiple-choice",
  "true-false-question",
  "short-answer-question",
]);

// what HAXcms's import removes, so the writer should not rely on it
const REMOVED_TAGS = new Set(["script", "iframe", "object", "embed", "form"]);

const CUSTOM_TAG = /^[a-z][a-z0-9]*-[a-z0-9-]*$/;

/**
 * @param {Array<{title: string, html: string}>} pages
 * @param {{ elementByTag: Map, detailsByTag: Map }} data
 * @returns {{ problems: Array, tagsUsed: string[] }}
 */
export function checkPages(pages, data) {
  const problems = [];
  const used = new Set();
  pages.forEach((page, index) => {
    const add = (severity, message, tag) =>
      problems.push({
        page: index,
        pageTitle: page.title,
        severity,
        message,
        ...(tag ? { tag } : {}),
      });
    // open elements, innermost last: { tag, correct } for questions
    const stack = [];
    const parser = new Parser(
      {
        onopentag(name, attributes) {
          const tag = name.toLowerCase();
          const names = Object.keys(attributes).map((a) => a.toLowerCase());
          if (REMOVED_TAGS.has(tag)) {
            add(
              "error",
              "<" +
                tag +
                "> is removed when HAX imports a page. Use a HAX element instead (for example video-player for an embedded video).",
              tag,
            );
          }
          if (tag === "h1") {
            add(
              "warning",
              "The theme shows the page title as the page's heading, so start the page's own headings at <h2>.",
              tag,
            );
          }
          for (const attribute of names) {
            if (/^on/.test(attribute)) {
              add(
                "error",
                "The " +
                  attribute +
                  " attribute on <" +
                  tag +
                  "> is removed when HAX imports a page; pages can't run code.",
                tag,
              );
            }
          }
          for (const attribute of names) {
            const value = String(attributes[attribute] || "").trim();
            const isAddress = ["href", "src", "source"].includes(attribute);
            const scheme = codeScheme(value);
            // "Data: what it is" can be a heading, so data: counts only in an
            // address; HAX removes the other two from every attribute
            if (scheme && (isAddress || scheme !== "data")) {
              add(
                "error",
                "The " +
                  attribute +
                  " of <" +
                  tag +
                  "> is a " +
                  scheme +
                  ": address, which HAX removes. Use an https address.",
                tag,
              );
            } else if (isAddress && /^http:\/\//i.test(value)) {
              add(
                "warning",
                "<" +
                  tag +
                  "> points at an http address (" +
                  value.slice(0, 120) +
                  "). Use https so the browser doesn't block it.",
                tag,
              );
            }
          }
          if (
            (tag === "img" || tag === "media-image") &&
            !String(attributes.alt || "").trim() &&
            !("aria-hidden" in attributes)
          ) {
            add(
              "error",
              "<" +
                tag +
                '> has no alt text. Describe the image in alt, or use alt="" only if it is decoration.',
              tag,
            );
          }
          if (tag === "input") {
            const question = [...stack]
              .reverse()
              .find((open) => NEEDS_CORRECT_ANSWER.has(open.tag));
            if (question && "data-correct" in attributes) {
              question.correct = true;
            }
          }
          if (CUSTOM_TAG.test(tag)) {
            used.add(tag);
            const element = data.elementByTag.get(tag);
            if (!element) {
              add(
                "warning",
                "<" +
                  tag +
                  "> isn't a HAX element, so it will show nothing. Find one with search_elements.",
                tag,
              );
            } else {
              if (!element.haxCapable) {
                add(
                  "warning",
                  "<" +
                    tag +
                    "> is a HAX element, but the HAX editor can't place or edit it. Prefer an element search_elements lists as haxCapable.",
                  tag,
                );
              }
              const details = data.detailsByTag.get(tag);
              if (details && details.attributes.length) {
                const known = new Set(
                  details.attributes
                    .map((a) => a.name)
                    .concat(
                      details.settings
                        .filter((s) => s.attribute)
                        .map((s) => s.attribute),
                    ),
                );
                for (const attribute of names) {
                  if (
                    !known.has(attribute) &&
                    !GLOBAL_ATTRIBUTES.has(attribute) &&
                    !/^(data|aria)-/.test(attribute) &&
                    !/^on/.test(attribute)
                  ) {
                    add(
                      "warning",
                      "<" +
                        tag +
                        "> has no " +
                        attribute +
                        " attribute, so it will be ignored. get_element lists the ones it has.",
                      tag,
                    );
                  }
                }
              }
            }
          }
          stack.push({ tag, correct: false });
        },
        onclosetag(name) {
          const tag = name.toLowerCase();
          // close back to the matching element (HTML forgives missing ends)
          for (let i = stack.length - 1; i >= 0; i--) {
            if (stack[i].tag === tag) {
              const [closed] = stack.splice(i);
              if (NEEDS_CORRECT_ANSWER.has(closed.tag) && !closed.correct) {
                add(
                  "error",
                  "<" +
                    closed.tag +
                    '> has no right answer: mark at least one <input> inside it with data-correct="true".',
                  closed.tag,
                );
              }
              break;
            }
          }
        },
      },
      { lowerCaseTags: true, lowerCaseAttributeNames: true },
    );
    parser.write(String(page.html || ""));
    parser.end();
  });
  return { problems, tagsUsed: [...used].sort() };
}
