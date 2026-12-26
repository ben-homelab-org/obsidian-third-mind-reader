// Run: node --experimental-strip-types scripts/check-markdown-blocks.mjs
import assert from "node:assert/strict";
import { leadingBlocks } from "../markdown-blocks.ts";

const md = "Intro para.\n\n$$\nL = 1\n\nstill math\n$$\n\n```mermaid\nflowchart TD\n\nA-->B\n```\n\nTail.";
assert.deepEqual(leadingBlocks(md, 1000), { text: md, truncated: false }, "fits whole");
assert.deepEqual(leadingBlocks(md, 15), { text: "Intro para.", truncated: true }, "cuts before the math block");
assert.equal(leadingBlocks(md, 40).text, "Intro para.\n\n$$\nL = 1\n\nstill math\n$$", "blank line inside $$ is not a boundary");
assert.equal(leadingBlocks("One line $$x$$ inline.\n\nNext", 25).text, "One line $$x$$ inline.", "inline $$ opens no fence");
assert.equal(leadingBlocks("$$a = b$$\n\nNext", 12).text, "$$a = b$$", "one-line display math opens no fence");
assert.equal(leadingBlocks("A very long first paragraph.", 5).text, "A very long first paragraph.", "first block always kept");
console.log("markdown-blocks ok");
