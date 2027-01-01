/**
 * Copyright 2026 The Pennsylvania State University
 * @license Apache-2.0, see LICENSE for full text.
 */
/*
 * The snapshot data the tools answer from (scripts/build-data.mjs writes it
 * at build time). Imported, not fetched, so a request never reaches out to
 * another server.
 */
import elementsFile from "../data/elements.json" with { type: "json" };
import skeletonsFile from "../data/skeletons.json" with { type: "json" };
import themesFile from "../data/themes.json" with { type: "json" };
import docsFile from "../data/docs.json" with { type: "json" };
import detailsFile from "../data/element-details.json" with { type: "json" };
import kitsFile from "../data/kits.json" with { type: "json" };
import portFile from "../data/port.json" with { type: "json" };

export const elements = elementsFile.elements;
export const preferredElements = elementsFile.preferred;
export const skeletons = skeletonsFile.skeletons;
export const themes = themesFile.themes;
export const docs = docsFile.docs;
// Kits from the suppliers Make certifies (scripts/kit-data.mjs)
export const kits = kitsFile.kits;
export const kitsCertifiedBy = kitsFile.certifiedBy;

// what replaces another platform's plugins (scripts/port-data.mjs)
export const portPlatforms = portFile.platforms;
export const portSource = portFile.source;

export const elementDetails = detailsFile.elements;

export const elementByTag = new Map(elements.map((e) => [e.tag, e]));
export const detailsByTag = new Map(elementDetails.map((d) => [d.tag, d]));
// the categories skeletons are filed under, for list_skeletons' schema
export const skeletonCategories = [
  ...new Set(skeletons.flatMap((s) => s.category)),
].sort();
export const themeByElement = new Map(themes.map((t) => [t.element, t]));
export const skeletonByName = new Map(skeletons.map((s) => [s.machineName, s]));
