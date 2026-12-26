// Run: npm run test:e2e   (needs Docker)
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { installHelpers, startObsidian } from "./harness.mjs";

const PDF = "Papers/fixture.pdf";

/** What the fake model streams back: the shapes that have broken before. */
const ANSWER = [
	"A policy gradient method maximises expected reward directly. The key estimate:",
	"",
	"$$\\mathbf{g} = \\mathbb{E}\\left[\\sum_t \\Psi_t \\, \\nabla_\\theta \\log \\pi_\\theta(a_t \\mid s_t)\\right]$$",
	"",
	"- $\\pi_\\theta(a_t|s_t)$: the policy",
	"- $\\Psi_t$: how good $a_t$ was, e.g. the advantage $A^\\pi$",
	"",
	"```mermaid",
	"flowchart TD",
	"    A[Roll out trajectories<br>with policy π_θ] --> B[Compute weight Ψ_t]",
	"    B --> C[Estimate gradient ĝ = Σ Ψ_t ∇log π]",
	"    C --> D[Update θ ← θ + α ĝ]",
	"```",
	"",
	"The paper's contribution is *which* $\\Psi_t$ to use.",
].join("\n");

/** Ask a new question the way a reader does: select text on page 1, then
 *  submit an Enquiry from the gloss bar. Resolves when the answer has landed. */
async function askAboutSelection(q) {
	const span = [...document.querySelectorAll('.page[data-page-number="1"] .textLayer span')]
		.find((s) => s.textContent.startsWith("The advantage function"));
	const range = document.createRange();
	range.setStart(span.firstChild, 4);
	range.setEnd(span.firstChild, 22);
	getSelection().removeAllRanges();
	getSelection().addRange(range);
	const c = e2e.controller();
	c.child.containerEl.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
	await e2e.wait(() => c.pending, "the selection to register");
	await c.persist("enquiry", q);
	const saved = await e2e.wait(() => c.saved.find((h) => h.userText === q), "the new highlight");
	await e2e.wait(() => saved.aiState === "complete" || saved.aiState === "error", "the answer", 60_000);
	if (saved.aiState === "error") throw new Error(saved.aiError);
	const bubble = [...document.querySelectorAll(".tmr-conv-log .tmr-conv-turn-ai-bubble")].at(-1);
	// Mermaid and MathJax render asynchronously; give them a moment past the diagram.
	await e2e.wait(() => bubble.querySelector(".mermaid svg, code.language-mermaid") && bubble.querySelector("mjx-container"), "the answer to render");
	await new Promise((r) => setTimeout(r, 1000));
	return e2e.rendering(bubble);
}

for (const mobile of [false, true]) {
	describe(mobile ? "touch (emulated mobile)" : "desktop", () => {
		let obsidian;
		before(async () => {
			obsidian = await startObsidian();
			if (mobile) {
				await obsidian.emulateMobile();
			}
			await installHelpers(obsidian.page);
			await obsidian.page.evaluate((p) => e2e.openPdf(p), PDF);
		});
		after(() => obsidian?.stop());

		test("a saved answer renders its diagram, maths and table in the pane", async () => {
			const r = await obsidian.page.evaluate(async () => {
				const c = e2e.controller();
				c.openConversationFor(0, c.saved[0]);
				await e2e.wait(() => document.querySelector(".tmr-conv-log .mermaid svg"), "the diagram");
				await e2e.wait(() => document.querySelectorAll(".tmr-conv-log mjx-container").length >= 3, "the maths");
				return e2e.rendering(document.querySelector(".tmr-conv-log .tmr-conv-turn-ai-bubble"));
			});
			assert.deepEqual(r, { mermaidSvg: 1, mermaidAsCode: 0, math: 3, rawDollar: false, tables: 1, tinyMath: 0 });
		});

		test("the hover preview renders markdown, not source", async () => {
			const r = await obsidian.page.evaluate(async () => {
				const c = e2e.controller();
				c.preview.showFor(0, c.saved[0], 200, 200);
				const body = await e2e.wait(() => document.querySelector(".tmr-annotation-preview-body mjx-container")
					&& document.querySelector(".tmr-annotation-preview-body"), "the preview's maths");
				const out = e2e.rendering(body);
				c.preview.hide();
				return out;
			});
			assert.equal(r.rawDollar, false);
			assert.ok(r.math > 0);
		});

		test("a new answer renders its diagram and maths once it lands", async () => {
			obsidian.model.state.answer = ANSWER;
			const r = await obsidian.page.evaluate(askAboutSelection, "What is a policy gradient method?");
			assert.deepEqual(r, { mermaidSvg: 1, mermaidAsCode: 0, math: 6, rawDollar: false, tables: 0, tinyMath: 0 });
		});

		test("the question carries the reader's profile, the paper's text and the page image", () => {
			const req = obsidian.model.state.requests.at(-1);
			const system = req.messages.find((m) => m.role === "system").content;
			assert.match(system, /E2E-PROFILE-MARKER/);
			assert.match(system, /\[Page 1\][\s\S]*Generalized advantage estimation/);
			assert.match(system, /\[Page 2\][\s\S]*value function baseline/);
			const user = req.messages.find((m) => m.role === "user");
			assert.ok(Array.isArray(user.content), "user message has content parts");
			assert.ok(user.content.some((p) => p.type === "image_url" && p.image_url.url.startsWith("data:image/png;base64,")));
		});

		test("the page keeps scrolling while the pane is open", async () => {
			const hit = await obsidian.page.evaluate(() => {
				const c = e2e.controller();
				if (!c.pane.isOpen) c.pane.toggle();
				const page = document.querySelector('.page[data-page-number="1"]').getBoundingClientRect();
				const el = document.elementFromPoint(page.left + 40, page.top + 100);
				const modal = document.querySelector(".modal");
				return { onBackdrop: !!el.closest(".tmr-highlights-backdrop"), onPage: !!el.closest(".page"),
					hit: `${el.className}${modal ? ` (modal open: ${modal.innerText.slice(0, 120)})` : ""}` };
			});
			assert.equal(hit.onBackdrop, false, `tap landed on ${hit.hit}`);
			assert.equal(hit.onPage, true, `tap landed on ${hit.hit}`);
		});

		if (mobile) {
			test("tapping the preview opens the full answer", async () => {
				const r = await obsidian.page.evaluate(async () => {
					const c = e2e.controller();
					if (c.pane.isOpen) c.pane.toggle();
					c.preview.showFor(0, c.saved[0], 200, 200);
					const el = await e2e.wait(() => document.querySelector(".tmr-annotation-preview:not(.tmr-hidden)"), "the preview");
					const box = el.getBoundingClientRect();
					const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
					const catchesTaps = !!target.closest(".tmr-annotation-preview");
					target.click();
					await e2e.wait(() => c.pane.isOpen, "the pane to open");
					return { catchesTaps, hint: el.innerText.includes("Tap for the full answer"), openIdx: c.pane.activeConversationIdx };
				});
				assert.deepEqual(r, { catchesTaps: true, hint: true, openIdx: 0 });
			});
		}

		test("no errors reached the console", () => {
			assert.deepEqual(obsidian.page.consoleErrors.filter((e) => /third-mind-reader|tmr|ThirdMind/i.test(e)), []);
		});
	});
}
