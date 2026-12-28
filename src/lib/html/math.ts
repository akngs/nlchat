import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { SVG } from 'mathjax-full/js/output/svg.js';

const NODE_FILTER_SHOW_TEXT = 4;
const SKIP_TAG_NAMES = new Set(['code', 'pre', 'svg', 'script', 'style', 'textarea']);

export interface MathItem {
	tex: string;
	displayMode: boolean;
}

interface MathToken {
	type: 'text' | 'math';
	value: string;
	displayMode?: boolean;
}

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

const texInput = new TeX({ packages: AllPackages });
const svgOutput = new SVG({ fontCache: 'none' });
const mathDoc = mathjax.document('', {
	InputJax: texInput,
	OutputJax: svgOutput
});

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

/**
 * Synchronously renders a TeX expression into standalone MathJax SVG markup.
 */
export function renderTexToSvg(tex: string, displayMode: boolean): string {
	try {
		const node = mathDoc.convert(tex, { display: displayMode });
		return adaptor.outerHTML(node);
	} catch {
		return `<span class="nl-math-error">${escapeHtml(tex)}</span>`;
	}
}

function isEscaped(str: string, index: number): boolean {
	let backslashes = 0;
	for (let i = index - 1; i >= 0 && str[i] === '\\'; i--) {
		backslashes++;
	}
	return backslashes % 2 === 1;
}

function findClosingDoubleDollar(str: string, from: number): number {
	let idx = from;
	while (idx < str.length - 1) {
		const pos = str.indexOf('$$', idx);
		if (pos === -1) return -1;
		if (!isEscaped(str, pos)) return pos;
		idx = pos + 2;
	}
	return -1;
}

function findClosingSingleDollar(str: string, from: number): number {
	for (let j = from; j < str.length; j++) {
		const ch = str[j];
		if (ch === '\n' || ch === '\r') return -1;
		if (ch === '$' && !isEscaped(str, j)) {
			if (str[j + 1] === '$') return -1;
			return j;
		}
	}
	return -1;
}

/**
 * Splits text into plain text and TeX math tokens.
 * Supports `$$...$$`, `\[...\]`, `\(...\)`, and `$...$` while ignoring `\$` and obvious currency.
 */
function tokenizeMath(input: string): MathToken[] | null {
	if (!input.includes('$') && !input.includes('\\(') && !input.includes('\\[')) {
		return null;
	}

	const tokens: MathToken[] = [];
	let buf = '';
	let i = 0;
	let foundMath = false;

	const flushText = () => {
		if (buf) {
			tokens.push({ type: 'text', value: buf });
			buf = '';
		}
	};

	while (i < input.length) {
		// 1. Display $$...$$
		if (input[i] === '$' && input[i + 1] === '$' && !isEscaped(input, i)) {
			const end = findClosingDoubleDollar(input, i + 2);
			if (end !== -1) {
				const tex = input.slice(i + 2, end).trim();
				if (tex) {
					flushText();
					tokens.push({ type: 'math', value: tex, displayMode: true });
					foundMath = true;
					i = end + 2;
					continue;
				}
			}
		}

		// 2. Display \[...\]
		if (input[i] === '\\' && input[i + 1] === '[' && !isEscaped(input, i)) {
			const end = input.indexOf('\\]', i + 2);
			if (end !== -1) {
				const tex = input.slice(i + 2, end).trim();
				if (tex) {
					flushText();
					tokens.push({ type: 'math', value: tex, displayMode: true });
					foundMath = true;
					i = end + 2;
					continue;
				}
			}
		}

		// 3. Inline \(...\)
		if (input[i] === '\\' && input[i + 1] === '(' && !isEscaped(input, i)) {
			const end = input.indexOf('\\)', i + 2);
			if (end !== -1) {
				const tex = input.slice(i + 2, end).trim();
				if (tex) {
					flushText();
					tokens.push({ type: 'math', value: tex, displayMode: false });
					foundMath = true;
					i = end + 2;
					continue;
				}
			}
		}

		// 4. Inline $...$ (strict: no newline, non-whitespace immediately inside delimiters)
		if (
			input[i] === '$' &&
			input[i + 1] !== '$' &&
			!isEscaped(input, i) &&
			i + 1 < input.length &&
			!/\s/.test(input[i + 1])
		) {
			const end = findClosingSingleDollar(input, i + 1);
			if (end !== -1) {
				const tex = input.slice(i + 1, end);
				if (tex.length > 0 && !/\s/.test(tex[tex.length - 1])) {
					const looksCurrency = /^\d[\d.,]*(\s|$)/.test(tex) && !/[\\^_={}]/.test(tex);
					if (!looksCurrency) {
						flushText();
						tokens.push({ type: 'math', value: tex, displayMode: false });
						foundMath = true;
						i = end + 1;
						continue;
					}
				}
			}
		}

		buf += input[i];
		i++;
	}

	if (!foundMath) return null;
	flushText();
	return tokens;
}

/**
 * Extracts math expressions out of Markdown BEFORE parsing so underscores/backslashes aren't mangled.
 * Skips fenced code blocks (``` / ~~~) and inline backtick code spans.
 */
export function extractMathPlaceholders(markdown: string): {
	maskedMarkdown: string;
	mathItems: MathItem[];
} {
	const mathItems: MathItem[] = [];
	if (!markdown || (!markdown.includes('$') && !markdown.includes('\\(') && !markdown.includes('\\['))) {
		return { maskedMarkdown: markdown, mathItems };
	}

	let out = '';
	let i = 0;

	const flushPlainChunk = (chunk: string) => {
		const tokens = tokenizeMath(chunk);
		if (!tokens) {
			out += chunk;
			return;
		}
		for (const tok of tokens) {
			if (tok.type === 'text') {
				out += tok.value;
			} else {
				const idx = mathItems.length;
				mathItems.push({ tex: tok.value, displayMode: Boolean(tok.displayMode) });
				out += tok.displayMode
					? `<div data-nl-mjx="${idx}" data-display="1"></div>`
					: `<span data-nl-mjx="${idx}"></span>`;
			}
		}
	};

	let plainStart = 0;
	while (i < markdown.length) {
		const atLineStart = i === 0 || markdown[i - 1] === '\n';

		// Skip fenced code blocks ``` or ~~~
		if (atLineStart && (markdown.startsWith('```', i) || markdown.startsWith('~~~', i))) {
			const fenceChar = markdown[i];
			let fenceLen = 0;
			while (markdown[i + fenceLen] === fenceChar) fenceLen++;
			const fence = fenceChar.repeat(fenceLen);
			if (i > plainStart) flushPlainChunk(markdown.slice(plainStart, i));

			let j = markdown.indexOf('\n', i + fenceLen);
			if (j === -1) {
				out += markdown.slice(i);
				return { maskedMarkdown: out, mathItems };
			}
			j++;
			let closeIdx = -1;
			while (j < markdown.length) {
				const lineEnd = markdown.indexOf('\n', j);
				const line = lineEnd === -1 ? markdown.slice(j) : markdown.slice(j, lineEnd);
				if (line.trimStart().startsWith(fence) && line.trimStart().slice(fenceLen).trim() === '') {
					closeIdx = lineEnd === -1 ? markdown.length : lineEnd + 1;
					break;
				}
				if (lineEnd === -1) break;
				j = lineEnd + 1;
			}
			const endPos = closeIdx === -1 ? markdown.length : closeIdx;
			out += markdown.slice(i, endPos);
			i = endPos;
			plainStart = i;
			continue;
		}

		// Skip inline backtick code spans
		if (markdown[i] === '`') {
			let tickLen = 0;
			while (markdown[i + tickLen] === '`') tickLen++;
			const closer = '`'.repeat(tickLen);
			const end = markdown.indexOf(closer, i + tickLen);
			if (end !== -1) {
				if (i > plainStart) flushPlainChunk(markdown.slice(plainStart, i));
				const endPos = end + tickLen;
				out += markdown.slice(i, endPos);
				i = endPos;
				plainStart = i;
				continue;
			}
		}

		i++;
	}

	if (plainStart < markdown.length) {
		flushPlainChunk(markdown.slice(plainStart));
	}

	return { maskedMarkdown: out, mathItems };
}

function shouldSkipMathTextNode(node: Text): boolean {
	let el: Element | null = node.parentElement;
	while (el) {
		const tag = el.tagName.toLowerCase();
		if (SKIP_TAG_NAMES.has(tag)) return true;
		if (el.classList.contains('nl-math') || tag === 'mjx-container') return true;
		el = el.parentElement;
	}
	return false;
}

function createMathElement(doc: Document, tex: string, displayMode: boolean): HTMLSpanElement {
	const span = doc.createElement('span');
	span.className = displayMode ? 'nl-math nl-math--display' : 'nl-math';
	span.setAttribute('data-tex', tex);
	span.innerHTML = renderTexToSvg(tex, displayMode);
	return span;
}

/**
 * Legacy helper: renders MathJax in-place for stored HTML nodes without `markdown`.
 */
export function renderMathInContainer(containerEl: HTMLElement): void {
	const doc = containerEl.ownerDocument;

	const explicitNodes = Array.from(containerEl.querySelectorAll('[data-math]'));
	for (const el of explicitNodes) {
		const tex = (el.getAttribute('data-math') ?? el.textContent ?? '').trim();
		if (!tex) continue;
		const displayAttr = el.getAttribute('data-display');
		const isDisplay =
			displayAttr === 'true' || displayAttr === '1' || el.tagName.toLowerCase() === 'div';
		el.classList.add('nl-math');
		if (isDisplay) el.classList.add('nl-math--display');
		el.setAttribute('data-tex', tex);
		el.innerHTML = renderTexToSvg(tex, isDisplay);
	}

	const walker = doc.createTreeWalker(containerEl, NODE_FILTER_SHOW_TEXT);
	const targets: Array<{ node: Text; tokens: MathToken[] }> = [];
	let current = walker.nextNode() as Text | null;
	while (current) {
		if (!shouldSkipMathTextNode(current)) {
			const val = current.nodeValue ?? '';
			const tokens = tokenizeMath(val);
			if (tokens) targets.push({ node: current, tokens });
		}
		current = walker.nextNode() as Text | null;
	}

	for (const { node, tokens } of targets) {
		const parent = node.parentNode;
		if (!parent) continue;
		const frag = doc.createDocumentFragment();
		for (const tok of tokens) {
			if (tok.type === 'text') {
				frag.appendChild(doc.createTextNode(tok.value));
			} else {
				frag.appendChild(createMathElement(doc, tok.value, Boolean(tok.displayMode)));
			}
		}
		parent.replaceChild(frag, node);
	}
}
