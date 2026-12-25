import type { App, TFile } from "obsidian";

/** Extra context prepended to every AI Gloss system prompt: who the reader is,
 *  where they are in their reading list, their note on this document, and the
 *  document's own text. Every part is optional and off by default. */
export interface ReadingContextSettings {
	/** Vault path of a note describing the reader (background, learning style).
	 *  Empty = off. */
	learnerProfilePath: string;
	/** Vault folder whose notes form a reading list; each note with a `status`
	 *  frontmatter key is listed with that status (and `week`, if set). Empty = off. */
	readingListFolder: string;
	/** Send the open document's text, not just the selected passage. */
	includeDocumentText: boolean;
	/** Character budget for the document text. Longer documents are cut to a
	 *  window of whole pages around the selection. */
	maxDocumentChars: number;
	/** Attach an image of the selected passage's page, so the model can read
	 *  equations, figures and tables the text layer flattens. Needs a
	 *  vision-capable model. */
	sendPageImage: boolean;
}

export const DEFAULT_READING_CONTEXT: ReadingContextSettings = {
	learnerProfilePath: "",
	readingListFolder: "",
	includeDocumentText: false,
	maxDocumentChars: 160_000,
	sendPageImage: false,
};

/** The slice of pdf.js's `PDFDocumentProxy` text extraction needs. */
export interface PdfTextSource {
	numPages: number;
	getPage(n: number): Promise<{
		getTextContent(): Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }>;
		getViewport(opts: { scale: number }): { width: number; height: number };
		render(opts: { canvasContext: CanvasRenderingContext2D; viewport: { width: number; height: number } }): { promise: Promise<void> };
	}>;
}

/** Width the page image is rendered at. Enough for subscripts to stay legible
 *  (~1.1k image tokens on Qwen-VL-style models). */
const PAGE_IMAGE_WIDTH = 1000;

/** One page rendered to a PNG data URL. */
export async function renderPdfPage(doc: PdfTextSource, n: number): Promise<string> {
	const page = await doc.getPage(n);
	const viewport = page.getViewport({ scale: PAGE_IMAGE_WIDTH / page.getViewport({ scale: 1 }).width });
	const canvas = document.createElement("canvas");
	canvas.width = Math.ceil(viewport.width);
	canvas.height = Math.ceil(viewport.height);
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Canvas 2D context unavailable");
	await page.render({ canvasContext: ctx, viewport }).promise;
	return canvas.toDataURL("image/png");
}

/** Plain text of every page, index 0 = page 1. */
export async function extractPdfPages(doc: PdfTextSource): Promise<string[]> {
	const pages: string[] = [];
	for (let n = 1; n <= doc.numPages; n++) {
		const content = await (await doc.getPage(n)).getTextContent();
		pages.push(content.items.map((i) => (i.str ?? "") + (i.hasEOL ? "\n" : "")).join(""));
	}
	return pages;
}

/** Inclusive 1-based page range to send: everything if it fits `max` chars,
 *  else the focus page grown outward one page at a time, alternating forward
 *  then back, while the total stays within budget. The focus page is always
 *  included, even if it alone exceeds the budget. */
export function pageWindow(pages: string[], focus: number, max: number): [number, number] {
	const total = pages.reduce((n, p) => n + p.length, 0);
	if (total <= max) return [1, pages.length];
	let lo = Math.min(Math.max(focus, 1), pages.length);
	let hi = lo;
	let used = pages[lo - 1].length;
	let grew = true;
	while (grew) {
		grew = false;
		if (hi < pages.length && used + pages[hi].length <= max) { used += pages[hi].length; hi++; grew = true; }
		if (lo > 1 && used + pages[lo - 2].length <= max) { used += pages[lo - 2].length; lo--; grew = true; }
	}
	return [lo, hi];
}

function stripFrontmatter(md: string): string {
	return md.replace(/^---\n[\s\S]*?\n---\n?/, "").trim();
}

async function readNote(app: App, path: string): Promise<string> {
	const file = app.vault.getFileByPath(path);
	// A configured path that doesn't resolve is a settings error worth seeing,
	// not something to answer around silently.
	if (!file) throw new Error(`Reading context: note not found: ${path}`);
	return stripFrontmatter(await app.vault.cachedRead(file));
}

function readingList(app: App, folder: string): string {
	const prefix = folder.replace(/\/+$/, "") + "/";
	const rows = app.vault.getMarkdownFiles()
		.filter((f) => f.path.startsWith(prefix))
		.map((f) => ({ f, fm: app.metadataCache.getFileCache(f)?.frontmatter }))
		.filter(({ fm }) => fm?.status !== undefined)
		.sort((a, b) => (Number(a.fm?.week) || 0) - (Number(b.fm?.week) || 0) || a.f.basename.localeCompare(b.f.basename));
	return rows.map(({ f, fm }) => `- ${f.basename}: ${fm?.status}${fm?.week !== undefined ? ` (week ${fm.week})` : ""}`).join("\n");
}

/** Build the context block. Ordered stable-first (profile, document, reading
 *  list, then the note that grows with every answer) so a local server's
 *  prompt cache can reuse the prefix across questions on the same document. */
export async function buildReadingContext(
	app: App,
	settings: ReadingContextSettings,
	opts: { companion: TFile | null; pages: string[] | null; focusPage?: number },
): Promise<string> {
	const parts: string[] = [];
	if (settings.learnerProfilePath.trim()) {
		parts.push(`## About the reader\n\n${await readNote(app, settings.learnerProfilePath.trim())}`);
	}
	if (opts.pages?.length) {
		const [lo, hi] = pageWindow(opts.pages, opts.focusPage ?? 1, settings.maxDocumentChars);
		const scope = lo === 1 && hi === opts.pages.length
			? `all ${opts.pages.length} pages`
			: `pages ${lo}–${hi} of ${opts.pages.length}`;
		const body = opts.pages.slice(lo - 1, hi).map((t, i) => `[Page ${lo + i}]\n${t.trim()}`).join("\n\n");
		parts.push(`## Document text (${scope})\n\n${body}`);
	}
	if (settings.readingListFolder.trim()) {
		const list = readingList(app, settings.readingListFolder.trim());
		if (list) parts.push(`## The reader's reading list and progress\n\n${list}`);
	}
	if (opts.companion) {
		const note = stripFrontmatter(await app.vault.cachedRead(opts.companion));
		if (note) parts.push(`## The reader's note on this document\n\n${note}`);
	}
	if (opts.focusPage) parts.push(`The selected passage is on page ${opts.focusPage}.`);
	return parts.join("\n\n");
}
