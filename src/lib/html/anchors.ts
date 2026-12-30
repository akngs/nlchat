import { makeId } from '$lib/dag/dag';
import type { AnchorSection, LiveTextSelection, TextAnchor } from '$lib/types/graph';

const NODE_FILTER_SHOW_TEXT = 4;

export const SELECTABLE_ELEMENT_SELECTOR =
	'.nl-mermaid, .nl-math, text, svg, h1, h2, h3, h4, h5, h6, li, p, span, blockquote, pre, td, th, figcaption';

const INTERACTIVE_SKIP_SELECTOR = 'a, button, input, textarea, select, summary';

export interface HighlightSpec {
	id: string;
	anchor: TextAnchor;
	kind: 'edge' | 'staged' | 'active';
	edgeId?: string;
	targetNodeId?: string;
}

interface TextSegmentNode {
	node: Text;
	start: number;
	end: number;
}

function isInsideSvg(node: Node): boolean {
	let el: Element | null =
		node.nodeType === 1 /* ELEMENT_NODE */ ? (node as Element) : node.parentElement;
	while (el) {
		if (el.tagName.toLowerCase() === 'svg') return true;
		el = el.parentElement;
	}
	return false;
}

function isInsideMath(node: Node): boolean {
	let el: Element | null =
		node.nodeType === 1 /* ELEMENT_NODE */ ? (node as Element) : node.parentElement;
	while (el) {
		if (
			el.classList.contains('nl-math') ||
			el.classList.contains('katex') ||
			el.tagName.toLowerCase() === 'mjx-container'
		) {
			return true;
		}
		el = el.parentElement;
	}
	return false;
}

/**
 * Assigns deterministic `data-nl-el` indices to selectable elements inside `containerEl`.
 * - Skips elements nested inside `.nl-math` / `mjx-container` so equations select as a whole unit.
 * - Skips `.nl-mermaid > svg` wrapper so clicking Mermaid backgrounds picks `.nl-mermaid`, while `<text>` labels remain selectable.
 */
export function indexSelectableElements(containerEl: HTMLElement): void {
	const elements = containerEl.querySelectorAll(SELECTABLE_ELEMENT_SELECTOR);
	let idx = 0;
	for (const el of elements) {
		if (el.classList.contains('nl-math')) {
			if (el.parentElement?.closest('.nl-math, mjx-container, .katex')) continue;
			el.setAttribute('data-nl-el', String(idx++));
			continue;
		}
		if (el.closest('.nl-math, mjx-container, .katex')) continue;
		const tag = el.tagName.toLowerCase();
		if (tag === 'svg') {
			// Skip <svg> nested inside another <svg> or direct wrapper inside .nl-mermaid
			if (el.parentElement?.closest('svg')) continue;
			if (el.parentElement?.classList.contains('nl-mermaid')) continue;
		}
		el.setAttribute('data-nl-el', String(idx++));
	}
}

/**
 * Finds the innermost clickable selectable element for a DOM event target inside `containerEl`.
 */
export function findSelectableElement(
	target: EventTarget | null,
	containerEl: HTMLElement
): Element | null {
	if (!target || typeof (target as Node).nodeType !== 'number') return null;
	const node = target as Node;
	const startEl: Element | null =
		node.nodeType === 1 ? (node as Element) : node.parentElement;
	if (!startEl || !containerEl.contains(startEl)) return null;
	if (startEl.closest(INTERACTIVE_SKIP_SELECTOR)) return null;

	const mathEl = startEl.closest('.nl-math');
	if (mathEl && containerEl.contains(mathEl)) return mathEl;

	const indexed = startEl.closest('[data-nl-el]');
	if (indexed && containerEl.contains(indexed)) return indexed;
	return null;
}

function extractTextWithMathTex(el: Element): string {
	const parts: string[] = [];
	const walk = (node: Node) => {
		if (node.nodeType === 3) {
			parts.push(node.nodeValue ?? '');
			return;
		}
		if (node.nodeType !== 1) return;
		const elem = node as Element;
		if (elem.classList.contains('nl-math')) {
			const tex = elem.getAttribute('data-tex') ?? elem.textContent?.trim() ?? '';
			const isDisplay = elem.classList.contains('nl-math--display');
			parts.push(isDisplay ? `$$${tex}$$` : `$${tex}$`);
			return;
		}
		for (const child of elem.childNodes) {
			walk(child);
		}
	};
	walk(el);
	return parts.join('').replace(/\s+/g, ' ').trim();
}

/**
 * Constructs a `TextAnchor` from a clicked element (`p`, `li`, `span`, `h1`-`h6`, `svg`, `text`, `.nl-math`, etc.).
 */
export function buildAnchorFromElement(
	el: Element,
	_containerEl: HTMLElement,
	section: AnchorSection
): TextAnchor {
	const rawIdx = el.getAttribute('data-nl-el');
	const elementIndex = rawIdx !== null ? Number(rawIdx) : undefined;

	if (el.classList.contains('nl-math')) {
		const tex = el.getAttribute('data-tex') ?? el.textContent?.trim() ?? '';
		const isDisplay = el.classList.contains('nl-math--display');
		return {
			id: makeId('anc'),
			quote: isDisplay ? `$$${tex}$$` : `$${tex}$`,
			section,
			elementIndex,
			elementTag: 'math'
		};
	}

	if (el.classList.contains('nl-mermaid')) {
		const code = el.getAttribute('data-mermaid') ?? '';
		const labels = Array.from(el.querySelectorAll('text'))
			.map((t) => t.textContent?.trim())
			.filter(Boolean)
			.slice(0, 6)
			.join(' / ');
		const firstLine = code.trim().split('\n')[0]?.trim() ?? '';
		return {
			id: makeId('anc'),
			quote: `[Mermaid] ${labels || firstLine || 'Diagram'}`,
			section,
			elementIndex,
			elementTag: 'mermaid',
			elementHtml: code
		};
	}

	const tag = el.tagName.toLowerCase();
	if (tag === 'svg') {
		const label =
			el.getAttribute('aria-label') ||
			Array.from(el.querySelectorAll('text'))
				.map((t) => t.textContent?.trim())
				.filter(Boolean)
				.join(' / ') ||
			'SVG Diagram';
		return {
			id: makeId('anc'),
			quote: `[SVG] ${label}`,
			section,
			elementIndex,
			elementTag: 'svg',
			elementHtml: el.outerHTML
		};
	}

	return {
		id: makeId('anc'),
		quote: extractTextWithMathTex(el),
		section,
		elementIndex,
		elementTag: tag
	};
}

/**
 * Constructs a precise text-range `TextAnchor` for an inline element such as a `[[wiki link]]` button.
 */
export function buildAnchorFromInlineElement(
	el: Element,
	containerEl: HTMLElement,
	section: AnchorSection
): TextAnchor {
	const { segments, fullText } = collectHtmlTextNodes(containerEl);
	const textSegs = segments.filter((seg) => el.contains(seg.node));
	if (textSegs.length > 0 && fullText.length > 0) {
		const rawStart = textSegs[0].start;
		const rawEnd = textSegs[textSegs.length - 1].end;
		const rawSlice = fullText.slice(rawStart, rawEnd);
		const leadTrim = rawSlice.length - rawSlice.trimStart().length;
		const trailTrim = rawSlice.length - rawSlice.trimEnd().length;
		const adjStart = rawStart + leadTrim;
		const adjEnd = rawEnd - trailTrim;
		if (adjEnd > adjStart) {
			const quote = fullText.slice(adjStart, adjEnd).trim();
			if (quote) {
				return {
					id: makeId('anc'),
					quote,
					prefix: fullText.slice(Math.max(0, adjStart - 32), adjStart) || undefined,
					suffix: fullText.slice(adjEnd, Math.min(fullText.length, adjEnd + 32)) || undefined,
					startOffset: adjStart,
					endOffset: adjEnd,
					section
				};
			}
		}
	}
	return {
		id: makeId('anc'),
		quote: el.textContent?.trim() || el.getAttribute('data-wikilink')?.trim() || '',
		section
	};
}

function collectHtmlTextNodes(containerEl: HTMLElement): {
	segments: TextSegmentNode[];
	fullText: string;
} {
	const doc = containerEl.ownerDocument;
	const walker = doc.createTreeWalker(containerEl, NODE_FILTER_SHOW_TEXT);
	const segments: TextSegmentNode[] = [];
	const chunks: string[] = [];
	let cursor = 0;

	let node = walker.nextNode() as Text | null;
	while (node) {
		if (!isInsideSvg(node) && !isInsideMath(node)) {
			const val = node.nodeValue ?? '';
			if (val.length > 0) {
				segments.push({ node, start: cursor, end: cursor + val.length });
				chunks.push(val);
				cursor += val.length;
			}
		}
		node = walker.nextNode() as Text | null;
	}

	return { segments, fullText: chunks.join('') };
}

function computeOffsetForPoint(
	segments: TextSegmentNode[],
	targetNode: Node,
	targetOffset: number,
	containerEl: HTMLElement
): number | null {
	// Direct hit in a collected text node
	for (const seg of segments) {
		if (seg.node === targetNode) {
			return seg.start + Math.min(Math.max(0, targetOffset), seg.end - seg.start);
		}
	}
	// If selection boundary landed on an Element node, locate the first text node at/after child index
	if (targetNode.nodeType === 1 && containerEl.contains(targetNode)) {
		const doc = containerEl.ownerDocument;
		const range = doc.createRange();
		try {
			range.setStart(containerEl, 0);
			range.setEnd(targetNode, targetOffset);
			const prefixLen = range.toString().length;
			// Clamp into collected segments
			return Math.min(
				Math.max(0, prefixLen),
				segments.length > 0 ? segments[segments.length - 1].end : 0
			);
		} catch {
			return null;
		}
	}
	return null;
}

/**
 * Captures the current non-collapsed DOM selection inside a node's prompt or response container.
 */
export function captureSelectionInNode(
	selection: Selection,
	containerEl: HTMLElement,
	nodeId: string,
	section: AnchorSection
): LiveTextSelection | null {
	if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

	const range = selection.getRangeAt(0);
	const common = range.commonAncestorContainer;
	if (!containerEl.contains(common)) return null;

	const rawQuote = selection.toString();
	const quote = rawQuote.trim();
	if (!quote) return null;

	const { segments, fullText } = collectHtmlTextNodes(containerEl);

	const rawStart = computeOffsetForPoint(
		segments,
		range.startContainer,
		range.startOffset,
		containerEl
	);
	const rawEnd = computeOffsetForPoint(
		segments,
		range.endContainer,
		range.endOffset,
		containerEl
	);

	let startOffset: number | undefined;
	let endOffset: number | undefined;
	let prefix: string | undefined;
	let suffix: string | undefined;

	if (rawStart !== null && rawEnd !== null && rawEnd > rawStart && fullText.length > 0) {
		const sliced = fullText.slice(rawStart, rawEnd);
		const leadTrim = sliced.length - sliced.trimStart().length;
		const trailTrim = sliced.length - sliced.trimEnd().length;
		const adjStart = rawStart + leadTrim;
		const adjEnd = rawEnd - trailTrim;
		if (adjEnd > adjStart && fullText.slice(adjStart, adjEnd).trim() === quote) {
			startOffset = adjStart;
			endOffset = adjEnd;
			prefix = fullText.slice(Math.max(0, adjStart - 32), adjStart) || undefined;
			suffix = fullText.slice(adjEnd, Math.min(fullText.length, adjEnd + 32)) || undefined;
		}
	}

	if (startOffset === undefined) {
		const located = findAnchorOffsetsInText(fullText, quote);
		if (located) {
			startOffset = located.start;
			endOffset = located.end;
			prefix = fullText.slice(Math.max(0, located.start - 32), located.start) || undefined;
			suffix = fullText.slice(located.end, Math.min(fullText.length, located.end + 32)) || undefined;
		}
	}

	const clientRect = range.getBoundingClientRect();
	const fallbackRect = containerEl.getBoundingClientRect();
	const rect =
		clientRect.width > 0 || clientRect.height > 0
			? {
					top: clientRect.top,
					left: clientRect.left,
					width: clientRect.width,
					height: clientRect.height
				}
			: {
					top: fallbackRect.top + 16,
					left: fallbackRect.left + 16,
					width: 120,
					height: 20
				};

	const anchor: TextAnchor = {
		id: makeId('anc'),
		quote,
		prefix,
		suffix,
		startOffset,
		endOffset,
		section
	};

	return { nodeId, anchor, rect };
}

function commonSuffixLen(a: string, b: string): number {
	let i = 0;
	const max = Math.min(a.length, b.length);
	while (i < max && a[a.length - 1 - i] === b[b.length - 1 - i]) i++;
	return i;
}

function commonPrefixLen(a: string, b: string): number {
	let i = 0;
	const max = Math.min(a.length, b.length);
	while (i < max && a[i] === b[i]) i++;
	return i;
}

/**
 * Finds the best [start, end) character offsets of `quote` inside `fullText`.
 */
export function findAnchorOffsetsInText(
	fullText: string,
	quote: string,
	prefix?: string,
	suffix?: string,
	hintStart?: number
): { start: number; end: number } | null {
	if (!fullText || !quote) return null;

	// 1. Exact hint check
	if (
		typeof hintStart === 'number' &&
		hintStart >= 0 &&
		fullText.slice(hintStart, hintStart + quote.length) === quote
	) {
		return { start: hintStart, end: hintStart + quote.length };
	}

	// 2. All exact matches scored by prefix/suffix overlap
	const candidates: number[] = [];
	let idx = fullText.indexOf(quote);
	while (idx !== -1) {
		candidates.push(idx);
		idx = fullText.indexOf(quote, idx + 1);
	}

	if (candidates.length === 1) {
		return { start: candidates[0], end: candidates[0] + quote.length };
	}

	if (candidates.length > 1) {
		let bestIdx = candidates[0];
		let bestScore = -1;
		for (const pos of candidates) {
			let score = 0;
			if (prefix) {
				const actualPrefix = fullText.slice(Math.max(0, pos - prefix.length), pos);
				score += commonSuffixLen(actualPrefix, prefix);
			}
			if (suffix) {
				const actualSuffix = fullText.slice(pos + quote.length, pos + quote.length + suffix.length);
				score += commonPrefixLen(actualSuffix, suffix);
			}
			if (typeof hintStart === 'number') {
				score -= Math.abs(pos - hintStart) * 0.0001;
			}
			if (score > bestScore) {
				bestScore = score;
				bestIdx = pos;
			}
		}
		return { start: bestIdx, end: bestIdx + quote.length };
	}

	// 3. Case-insensitive fallback
	const lowerFull = fullText.toLowerCase();
	const lowerQuote = quote.toLowerCase();
	const ciIdx = lowerFull.indexOf(lowerQuote);
	if (ciIdx !== -1) {
		return { start: ciIdx, end: ciIdx + quote.length };
	}

	// 4. Whitespace-normalized fallback mapping back to raw offsets
	const normChars: string[] = [];
	const normToRaw: number[] = [];
	let prevSpace = false;
	for (let i = 0; i < fullText.length; i++) {
		const ch = fullText[i];
		const isWs = /\s/.test(ch);
		if (isWs) {
			if (!prevSpace && normChars.length > 0) {
				normChars.push(' ');
				normToRaw.push(i);
			}
			prevSpace = true;
		} else {
			normChars.push(ch.toLowerCase());
			normToRaw.push(i);
			prevSpace = false;
		}
	}
	const normFull = normChars.join('');
	const normQuote = quote.replace(/\s+/g, ' ').trim().toLowerCase();
	if (!normQuote) return null;

	const nIdx = normFull.indexOf(normQuote);
	if (nIdx !== -1) {
		const rawStart = normToRaw[nIdx];
		const lastNormIdx = nIdx + normQuote.length - 1;
		const rawEnd = (normToRaw[lastNormIdx] ?? rawStart) + 1;
		return { start: rawStart, end: Math.min(fullText.length, rawEnd) };
	}

	return null;
}

const KIND_PRIORITY: Record<HighlightSpec['kind'], number> = {
	edge: 1,
	staged: 2,
	active: 3
};

interface ResolvedRange {
	start: number;
	end: number;
	spec: HighlightSpec;
}

interface PartitionSegment {
	start: number;
	end: number;
	kind: HighlightSpec['kind'];
	anchorIds: string[];
	edgeIds: string[];
	primaryEdgeId?: string;
	primaryTargetNodeId?: string;
}

/**
 * Wraps matched text anchor ranges in `<mark>` elements inside `containerEl`.
 * Safely skips all text nodes inside `<svg>` elements.
 */
export function applyHighlightsToElement(
	containerEl: HTMLElement,
	highlights: HighlightSpec[]
): void {
	if (!highlights || highlights.length === 0) return;

	// 1. Element-level highlights (from one-click / Shift+Click selection)
	const elHighlights = highlights.filter((h) => typeof h.anchor.elementIndex === 'number');
	const textHighlights = highlights.filter((h) => typeof h.anchor.elementIndex !== 'number');

	if (elHighlights.length > 0) {
		const grouped = new Map<number, HighlightSpec[]>();
		for (const h of elHighlights) {
			const idx = h.anchor.elementIndex!;
			let list = grouped.get(idx);
			if (!list) {
				list = [];
				grouped.set(idx, list);
			}
			list.push(h);
		}
		for (const [idx, specs] of grouped.entries()) {
			const target = containerEl.querySelector(`[data-nl-el="${idx}"]`);
			if (!target) continue;
			specs.sort((a, b) => KIND_PRIORITY[b.kind] - KIND_PRIORITY[a.kind]);
			const winner = specs[0];
			target.classList.add(`nl-el-${winner.kind}`);
			target.setAttribute(
				'data-anchor-ids',
				[...new Set(specs.map((s) => s.anchor.id))].join(' ')
			);
			const edgeSpec = specs.find((s) => s.edgeId);
			if (edgeSpec?.edgeId) {
				target.setAttribute('data-edge-id', edgeSpec.edgeId);
			}
			if (edgeSpec?.targetNodeId) {
				target.setAttribute('data-target-node-id', edgeSpec.targetNodeId);
			}
		}
	}

	// 2. Text-range highlights (from drag-to-select substrings)
	if (textHighlights.length === 0) return;

	const { segments, fullText } = collectHtmlTextNodes(containerEl);
	if (!fullText || segments.length === 0) return;

	const resolved: ResolvedRange[] = [];
	const boundaries = new Set<number>();

	for (const spec of textHighlights) {
		const found = findAnchorOffsetsInText(
			fullText,
			spec.anchor.quote,
			spec.anchor.prefix,
			spec.anchor.suffix,
			spec.anchor.startOffset
		);
		if (!found || found.end <= found.start) continue;
		const start = Math.max(0, found.start);
		const end = Math.min(fullText.length, found.end);
		if (end <= start) continue;
		resolved.push({ start, end, spec });
		boundaries.add(start);
		boundaries.add(end);
	}

	if (resolved.length === 0) return;

	const sortedPoints = [...boundaries].sort((a, b) => a - b);
	const partitions: PartitionSegment[] = [];

	for (let i = 0; i < sortedPoints.length - 1; i++) {
		const s = sortedPoints[i];
		const e = sortedPoints[i + 1];
		if (e <= s) continue;
		const covering = resolved.filter((r) => r.start <= s && r.end >= e);
		if (covering.length === 0) continue;

		// Highest priority determines visual style
		covering.sort((a, b) => KIND_PRIORITY[b.spec.kind] - KIND_PRIORITY[a.spec.kind]);
		const winner = covering[0].spec;
		const anchorIds = [...new Set(covering.map((c) => c.spec.anchor.id))];
		const edgeIds = [...new Set(covering.map((c) => c.spec.edgeId).filter((v): v is string => Boolean(v)))];
		const edgeWinner = covering.find((c) => c.spec.edgeId)?.spec;

		partitions.push({
			start: s,
			end: e,
			kind: winner.kind,
			anchorIds,
			edgeIds,
			primaryEdgeId: edgeWinner?.edgeId,
			primaryTargetNodeId: edgeWinner?.targetNodeId
		});
	}

	if (partitions.length === 0) return;

	const doc = containerEl.ownerDocument;

	// Process partitions in reverse order so text node splits don't invalidate earlier offsets
	for (let pi = partitions.length - 1; pi >= 0; pi--) {
		const part = partitions[pi];

		// Find overlapping text nodes in reverse order
		for (let si = segments.length - 1; si >= 0; si--) {
			const seg = segments[si];
			if (seg.end <= part.start) break;
			if (seg.start >= part.end) continue;

			const overlapStart = Math.max(part.start, seg.start) - seg.start;
			const overlapEnd = Math.min(part.end, seg.end) - seg.start;
			if (overlapEnd <= overlapStart) continue;

			const textNode = seg.node;
			if (!textNode.parentNode) continue;

			let targetNode: Text = textNode;
			let afterNode: Text | null = null;
			const valLen = targetNode.nodeValue?.length ?? 0;

			if (overlapEnd < valLen) {
				afterNode = targetNode.splitText(overlapEnd);
			}
			if (overlapStart > 0) {
				targetNode = targetNode.splitText(overlapStart);
			}

			const mark = doc.createElement('mark');
			mark.className = `nl-mark nl-mark--${part.kind}`;
			mark.setAttribute('data-anchor-ids', part.anchorIds.join(' '));
			if (part.edgeIds.length > 0) {
				mark.setAttribute('data-edge-ids', part.edgeIds.join(' '));
			}
			if (part.primaryEdgeId) {
				mark.setAttribute('data-edge-id', part.primaryEdgeId);
			}
			if (part.primaryTargetNodeId) {
				mark.setAttribute('data-target-node-id', part.primaryTargetNodeId);
			}

			targetNode.parentNode!.insertBefore(mark, targetNode);
			mark.appendChild(targetNode);

			// Keep segments array accurate for earlier partitions touching the prefix part
			if (overlapStart > 0) {
				seg.end = seg.start + overlapStart;
			} else {
				segments.splice(si, 1);
			}
			// Re-track trailing slice only if needed (not needed since partitions move strictly backwards)
			void afterNode;
		}
	}
}

const BLOCK_CHILD_TAGS = new Set([
	'p',
	'div',
	'ul',
	'ol',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'blockquote',
	'pre',
	'table',
	'svg',
	'details',
	'figure'
]);

function hasBlockChild(el: Element): boolean {
	for (const child of el.children) {
		if (BLOCK_CHILD_TAGS.has(child.tagName.toLowerCase())) return true;
	}
	return false;
}

function unwrapElement(el: Element): void {
	const parent = el.parentNode;
	if (!parent) return;
	while (el.firstChild) {
		parent.insertBefore(el.firstChild, el);
	}
	parent.removeChild(el);
}

/**
 * Parses and strips inline `[data-link-to]` marker markup from sanitized HTML, returning clean HTML
 * and extracted `TextAnchor[]` grouped by target child node ID.
 */
export function extractInlineLinkAnchors(
	sanitizedHtml: string,
	doc?: Document
): { cleanHtml: string; anchorsByTargetId: Record<string, TextAnchor[]> } {
	const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
	if (!sanitizedHtml || !targetDoc) {
		return { cleanHtml: sanitizedHtml, anchorsByTargetId: {} };
	}

	const container = targetDoc.createElement('div');
	container.innerHTML = sanitizedHtml;

	const markers = Array.from(container.querySelectorAll('[data-link-to]'));
	if (markers.length === 0) {
		return { cleanHtml: container.innerHTML, anchorsByTargetId: {} };
	}

	const anchorsByTargetId: Record<string, TextAnchor[]> = {};
	const pushAnchor = (targetId: string, anchor: TextAnchor) => {
		if (!anchorsByTargetId[targetId]) anchorsByTargetId[targetId] = [];
		anchorsByTargetId[targetId].push(anchor);
	};

	const { segments, fullText } = collectHtmlTextNodes(container);
	const svgRecords: Array<{ targetIds: string[]; svgEl: Element }> = [];
	const mermaidRecords: Array<{ targetIds: string[]; mermaidEl: Element }> = [];

	// 1. Measure offsets / quotes BEFORE modifying DOM
	for (const marker of markers) {
		const rawTargets = marker.getAttribute('data-link-to') ?? '';
		const targetIds = [
			...new Set(
				rawTargets
					.split(/[,\s]+/)
					.map((s) => s.trim())
					.filter(Boolean)
			)
		];
		if (targetIds.length === 0) continue;

		const tag = marker.tagName.toLowerCase();
		const directMermaid = marker.matches('.nl-mermaid, [data-nl-mermaid]')
			? marker
			: marker.querySelector('.nl-mermaid, [data-nl-mermaid]');
		const directSvg = tag === 'svg' ? marker : marker.querySelector('svg');
		const textSegs = segments.filter((seg) => marker.contains(seg.node));
		const nonSvgText = textSegs
			.map((seg) => seg.node.nodeValue ?? '')
			.join('')
			.trim();

		if (directMermaid && !nonSvgText) {
			mermaidRecords.push({ targetIds, mermaidEl: directMermaid });
			continue;
		}

		if (directSvg && !nonSvgText) {
			svgRecords.push({ targetIds, svgEl: directSvg });
			continue;
		}

		if (textSegs.length === 0) continue;

		const rawStart = textSegs[0].start;
		const rawEnd = textSegs[textSegs.length - 1].end;
		const rawSlice = fullText.slice(rawStart, rawEnd);
		const leadTrim = rawSlice.length - rawSlice.trimStart().length;
		const trailTrim = rawSlice.length - rawSlice.trimEnd().length;
		const adjStart = rawStart + leadTrim;
		const adjEnd = rawEnd - trailTrim;
		if (adjEnd <= adjStart) continue;

		const quote = fullText.slice(adjStart, adjEnd).trim();
		if (!quote) continue;
		const prefix = fullText.slice(Math.max(0, adjStart - 32), adjStart) || undefined;
		const suffix = fullText.slice(adjEnd, Math.min(fullText.length, adjEnd + 32)) || undefined;

		for (const targetId of targetIds) {
			pushAnchor(targetId, {
				id: makeId('anc'),
				quote,
				prefix,
				suffix,
				startOffset: adjStart,
				endOffset: adjEnd,
				section: 'response'
			});
		}
	}

	// 2. Strip `[data-link-to]` markup bottom-up so nested wrappers unwrap cleanly
	for (let i = markers.length - 1; i >= 0; i--) {
		const el = markers[i];
		const tag = el.tagName.toLowerCase();
		if (tag === 'span') {
			unwrapElement(el);
		} else if (tag === 'div') {
			const hasSiblings = Boolean(el.parentNode && el.parentNode.childNodes.length > 1);
			if (hasBlockChild(el) || !hasSiblings) {
				unwrapElement(el);
			} else {
				const p = targetDoc.createElement('p');
				while (el.firstChild) {
					p.appendChild(el.firstChild);
				}
				el.parentNode?.replaceChild(p, el);
			}
		} else {
			el.removeAttribute('data-link-to');
		}
	}

	// 3. Finalize SVG-only and Mermaid-only markers with clean elementIndex
	if (svgRecords.length > 0 || mermaidRecords.length > 0) {
		indexSelectableElements(container);
		for (const { targetIds, mermaidEl } of mermaidRecords) {
			const rawIdx = mermaidEl.getAttribute('data-nl-el');
			const elementIndex = rawIdx !== null ? Number(rawIdx) : undefined;
			const code = mermaidEl.getAttribute('data-mermaid') ?? '';
			for (const targetId of targetIds) {
				pushAnchor(targetId, {
					id: makeId('anc'),
					quote: `[Mermaid] ${code.trim().split('\n')[0] || 'Diagram'}`,
					section: 'response',
					elementIndex,
					elementTag: 'mermaid',
					elementHtml: code
				});
			}
		}
		for (const { targetIds, svgEl } of svgRecords) {
			const rawIdx = svgEl.getAttribute('data-nl-el');
			const elementIndex = rawIdx !== null ? Number(rawIdx) : undefined;
			const label =
				svgEl.getAttribute('aria-label') ||
				Array.from(svgEl.querySelectorAll('text'))
					.map((t) => t.textContent?.trim())
					.filter(Boolean)
					.join(' / ') ||
				'SVG Diagram';
			for (const targetId of targetIds) {
				pushAnchor(targetId, {
					id: makeId('anc'),
					quote: `[SVG] ${label}`,
					section: 'response',
					elementIndex,
					elementTag: 'svg',
					elementHtml: svgEl.outerHTML
				});
			}
		}
		for (const indexed of container.querySelectorAll('[data-nl-el]')) {
			indexed.removeAttribute('data-nl-el');
		}
	}

	return { cleanHtml: container.innerHTML, anchorsByTargetId };
}
