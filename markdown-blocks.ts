/** The leading markdown blocks of `md` that fit in `max` characters. Cuts only
 *  between blocks, never inside a fenced or `$$` block or a paragraph, so the
 *  preview renders as markdown; at least one block is always kept, and an
 *  oversized one is clipped by the floater's max-height instead. */
export function leadingBlocks(md: string, max: number): { text: string; truncated: boolean } {
	const blocks: string[] = [];
	let current: string[] = [];
	let fence: string | null = null;
	for (const line of md.split("\n")) {
		const trimmed = line.trim();
		const opener = trimmed.match(/^(`{3,}|~{3,}|\$\$)/)?.[1] ?? null;
		if (fence) {
			if (trimmed.startsWith(fence) || (fence === "$$" && trimmed.endsWith("$$"))) fence = null;
		} else if (opener && !(opener === "$$" && trimmed.length > 2 && trimmed.endsWith("$$"))) {
			fence = opener;
		}
		if (!fence && trimmed === "") {
			if (current.length) blocks.push(current.join("\n"));
			current = [];
		} else {
			current.push(line);
		}
	}
	if (current.length) blocks.push(current.join("\n"));

	let used = 0;
	let kept = 0;
	while (kept < blocks.length && (kept === 0 || used + blocks[kept].length <= max)) {
		used += blocks[kept].length + 2;
		kept++;
	}
	return { text: blocks.slice(0, kept).join("\n\n"), truncated: kept < blocks.length };
}
