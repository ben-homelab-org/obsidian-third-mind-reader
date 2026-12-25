// Run: node --experimental-strip-types scripts/check-reading-context.mjs
import assert from "node:assert/strict";
import { pageWindow, extractPdfPages } from "../reading-context.ts";

const pages = ["aaaa", "bbbb", "cccc", "dddd", "eeee"]; // 4 chars each
assert.deepEqual(pageWindow(pages, 3, 100), [1, 5], "fits: whole document");
assert.deepEqual(pageWindow(pages, 3, 12), [2, 4], "grows around the focus page");
assert.deepEqual(pageWindow(pages, 1, 8), [1, 2], "focus at the start grows forward");
assert.deepEqual(pageWindow(pages, 5, 8), [4, 5], "focus at the end grows back");
assert.deepEqual(pageWindow(pages, 2, 1), [2, 2], "focus page kept even over budget");

const doc = { numPages: 2, getPage: async (n) => ({ getTextContent: async () => ({ items: [{ str: `p${n}`, hasEOL: true }, { str: "x" }] }) }) };
assert.deepEqual(await extractPdfPages(doc), ["p1\nx", "p2\nx"]);
console.log("reading-context ok");
