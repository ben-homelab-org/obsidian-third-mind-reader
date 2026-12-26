// End-to-end harness: Obsidian desktop in a container (testcontainers), driven
// over the Chrome DevTools Protocol, talking to a fake OpenAI-compatible model
// served from this process.
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GenericContainer, TestContainers, Wait } from "testcontainers";

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_DIR = path.dirname(E2E_DIR);
const IMAGE = "tmr-e2e-obsidian";
const PLUGIN_ID = "third-mind-reader";
export const PROVIDER_ID = "Fake model";
export const MODEL = "fake/model";

/** An OpenAI-compatible server that streams `answer` for every chat request
 *  and records each request body, so tests can assert on what the plugin sent. */
export async function startFakeModel() {
	const state = { answer: "", requests: [] };
	const server = createServer((req, res) => {
		res.setHeader("Access-Control-Allow-Origin", "*");
		res.setHeader("Access-Control-Allow-Headers", "*");
		if (req.method === "OPTIONS") return res.writeHead(204).end();
		if (req.method === "GET" && req.url === "/v1/models") {
			res.writeHead(200, { "Content-Type": "application/json" });
			return res.end(JSON.stringify({ data: [{ id: MODEL }] }));
		}
		if (req.method !== "POST" || req.url !== "/v1/chat/completions") return res.writeHead(404).end();
		let body = "";
		req.on("data", (c) => (body += c));
		req.on("end", () => {
			const parsed = JSON.parse(body);
			state.requests.push(parsed);
			const chunk = (delta) => ({ choices: [{ index: 0, delta, finish_reason: null }] });
			if (!parsed.stream) {
				res.writeHead(200, { "Content-Type": "application/json" });
				return res.end(JSON.stringify({ choices: [{ index: 0, message: { role: "assistant", content: state.answer }, finish_reason: "stop" }] }));
			}
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			// Several deltas, so the streaming bubble path runs before the final render.
			for (let i = 0; i < state.answer.length; i += 40) {
				res.write(`data: ${JSON.stringify(chunk({ content: state.answer.slice(i, i + 40) }))}\n\n`);
			}
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise((r) => server.listen(0, "0.0.0.0", r));
	return { state, port: server.address().port, stop: () => new Promise((r) => server.close(r)) };
}

/** A fresh vault: the fixtures, the built plugin, and settings that point the
 *  plugin at the fake model. */
function makeVault(modelPort, settings) {
	const vault = mkdtempSync(path.join(tmpdir(), "tmr-e2e-vault-"));
	cpSync(path.join(E2E_DIR, "fixtures/vault"), vault, { recursive: true });
	const pluginDir = path.join(vault, ".obsidian/plugins", PLUGIN_ID);
	mkdirSync(pluginDir, { recursive: true });
	for (const f of ["main.js", "manifest.json", "styles.css"]) cpSync(path.join(REPO_DIR, f), path.join(pluginDir, f));
	writeFileSync(path.join(vault, ".obsidian/community-plugins.json"), JSON.stringify([PLUGIN_ID]));
	writeFileSync(path.join(pluginDir, "data.json"), JSON.stringify({
		aiFeaturesEnabled: true,
		streaming: true,
		aiProviders: [{
			id: PROVIDER_ID,
			kind: "openai-compatible",
			endpoint: `http://host.testcontainers.internal:${modelPort}`,
			localRuntime: "generic",
			defaultModel: MODEL,
		}],
		aiDefaults: { primaryProviderId: PROVIDER_ID },
		libraryRoot: "Papers",
		annotationsFolder: "Papers",
		seenOnce: { "library-setup": true },
		includeDocumentText: true,
		sendPageImage: true,
		learnerProfilePath: "Learner profile.md",
		readingListFolder: "Papers",
		...settings,
	}));
	return vault;
}

/** Minimal CDP client on one page target: `evaluate(fn, ...args)` runs `fn`
 *  inside Obsidian and returns its (awaited, JSON-serialisable) result. */
async function connectPage(host, port) {
	let target;
	for (const deadline = Date.now() + 60_000; !target; await sleep(500)) {
		if (Date.now() > deadline) throw new Error("Obsidian page target never appeared");
		const targets = await fetch(`http://${host}:${port}/json`).then((r) => r.json()).catch(() => []);
		target = targets.find((t) => t.type === "page" && t.url.startsWith("app://obsidian.md/index.html"));
	}
	const ws = new WebSocket(target.webSocketDebuggerUrl);
	await new Promise((resolve, reject) => {
		ws.addEventListener("open", resolve, { once: true });
		ws.addEventListener("error", reject, { once: true });
	});
	let nextId = 0;
	const pending = new Map();
	const consoleErrors = [];
	ws.addEventListener("message", (m) => {
		const msg = JSON.parse(m.data);
		if (msg.method === "Runtime.exceptionThrown") consoleErrors.push(msg.params.exceptionDetails.exception?.description);
		if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
			consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description).join(" "));
		}
		pending.get(msg.id)?.(msg);
		pending.delete(msg.id);
	});
	const send = (method, params) => new Promise((resolve) => {
		const id = ++nextId;
		pending.set(id, resolve);
		ws.send(JSON.stringify({ id, method, params }));
	});
	await send("Runtime.enable", {});
	return {
		consoleErrors,
		async evaluate(fn, ...args) {
			const { result, error } = await send("Runtime.evaluate", {
				expression: `(${fn})(...${JSON.stringify(args)})`,
				awaitPromise: true,
				returnByValue: true,
			});
			if (error) throw new Error(error.message);
			if (result.exceptionDetails) {
				throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
			}
			return result.result.value;
		},
		close: () => ws.close(),
	};
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Wait until the Obsidian workspace is ready (and `extra` holds). Evaluation
 *  fails while the window is reloading, so failures here mean "not yet". */
async function waitForApp(page, extra = () => true) {
	for (const deadline = Date.now() + 60_000; ; await sleep(250)) {
		const ready = await page
			.evaluate((cond) => !!window.app?.workspace?.layoutReady && (0, eval)(cond)(), `(${extra})`)
			.catch(() => false);
		if (ready) return;
		if (Date.now() > deadline) throw new Error("Obsidian never became ready");
	}
}

/** Start Obsidian on a fresh vault with the plugin enabled. */
export async function startObsidian({ settings = {} } = {}) {
	const model = await startFakeModel();
	await TestContainers.exposeHostPorts(model.port);
	const image = await GenericContainer.fromDockerfile(E2E_DIR).build(IMAGE, { deleteOnExit: false });
	const container = await image
		.withCopyDirectoriesToContainer([{ source: makeVault(model.port, settings), target: "/vault" }])
		.withExposedPorts(9223)
		.withWaitStrategy(Wait.forLogMessage(/DevTools listening/))
		.start();
	const page = await connectPage(container.getHost(), container.getMappedPort(9223));
	await waitForApp(page);
	await page.evaluate(async (id) => {
		await app.plugins.setEnable(true);
		await app.plugins.enablePluginAndSave(id);
	}, PLUGIN_ID);
	// A first open of a vault with plugins asks whether to trust its author;
	// enabling plugins above records that trust, so a reload opens without asking.
	await page.evaluate(() => { window.e2eStale = true; location.reload(); });
	await waitForApp(page, () => !window.e2eStale && !!app.plugins.plugins["third-mind-reader"]);
	return {
		page,
		model,
		/** Switch Obsidian's mobile UI on. Obsidian reloads the window to apply it. */
		async emulateMobile() {
			await page.evaluate(() => { app.emulateMobile(true); });
			await waitForApp(page, () => window.app?.isMobile === true);
		},
		async stop() {
			page.close();
			await container.stop();
			await model.stop();
		},
	};
}

/** Page-side helpers, installed once per session as `window.e2e`. Each is
 *  plain DOM/Obsidian API code, so tests read like what a user does. */
export async function installHelpers(page) {
	await page.evaluate((pluginId) => {
		const wait = async (pred, what, ms = 20_000) => {
			for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 100))) {
				const v = pred();
				if (v) return v;
				if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
			}
		};
		window.e2e = {
			wait,
			controller: () => [...app.plugins.plugins[pluginId].pdfGloss.controllers.values()][0],
			async openPdf(filePath) {
				const leaf = app.workspace.getLeaf(true);
				await leaf.openFile(app.vault.getFileByPath(filePath));
				await wait(() => document.querySelector(".tmr-highlights-panel"), "the highlights pane to mount");
				await wait(() => window.e2e.controller()?.saved.length, "saved highlights to load");
			},
			/** Facts about how a rendered answer came out. */
			rendering(el) {
				return {
					mermaidSvg: el.querySelectorAll(".mermaid svg").length,
					mermaidAsCode: el.querySelectorAll("code.language-mermaid").length,
					math: el.querySelectorAll("mjx-container").length,
					rawDollar: /\$[^$\s][^$]*\$/.test(el.innerText),
					tables: el.querySelectorAll("table").length,
					// Rendered maths shorter than half a line of the text around it is
					// drawn without its font metrics: the glyphs come out as specks.
					tinyMath: [...el.querySelectorAll("mjx-container")].filter((m) =>
						m.getBoundingClientRect().height < 0.5 * parseFloat(getComputedStyle(m.parentElement).fontSize)).length,
				};
			},
		};
	}, PLUGIN_ID);
}

export function readFixture(rel) {
	return readFileSync(path.join(E2E_DIR, "fixtures", rel), "utf8");
}
