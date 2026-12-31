/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * What page HTML has to pass before the in-chat preview draws it. Its two
 * dependencies are handed in, so the tests run these same rules
 * (test/clean.test.mjs).
 */
export const CUSTOM_TAG = /^[a-z][a-z0-9]*-[a-z0-9-]*$/;

/**
 * @param {import("dompurify").DOMPurify} DOMPurify
 * @param {(value: string) => string} codeScheme src/address.js
 * @returns {(html: string) => DocumentFragment}
 */
export function createClean(DOMPurify, codeScheme) {
  // no address an element could follow into code, whatever the attribute.
  // DOMPurify checks addresses only in the attributes it knows, not in a HAX
  // element's own (simple-cta's link)
  DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
    if (/^on/i.test(data.attrName) || codeScheme(data.attrValue)) {
      data.keepAttr = false;
    }
  });
  // a page body as sanitized nodes, never as an HTML string
  return (html) =>
    DOMPurify.sanitize(String(html || ""), {
      RETURN_DOM_FRAGMENT: true,
      FORBID_TAGS: [
        "script",
        "style",
        "iframe",
        "object",
        "embed",
        "form",
        "base",
        "link",
        "meta",
      ],
      CUSTOM_ELEMENT_HANDLING: {
        tagNameCheck: CUSTOM_TAG,
        attributeNameCheck: /^(?!on)[a-z][a-z0-9-]*$/i,
        allowCustomizedBuiltInElements: false,
      },
      // HAX questions are made of inputs; keep their values and markers
      ADD_TAGS: ["input"],
      ADD_ATTR: ["data-correct", "slot", "value"],
    });
}
