import { extractMathPlaceholders, renderTexToSvg, type MathItem } from '$lib/html/math';
import { extractPlainText, sanitizeResponseHtml } from '$lib/html/sanitize';
import { Marked, type Tokens } from 'marked';
import { render as renderPele } from 'pele';

export interface CompiledMarkdown {
	sanitizedHtml: string;
	mathItems: MathItem[];
	mermaidBlocks: string[];
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

/**
 * Compiles extended Markdown (GFM + MathJax placeholders + Pele Mermaid placeholders + embedded SVG)
 * into sanitized HTML ready for hydration.
 */
export function compileExtendedMarkdown(
	markdown: string,
	win?: Parameters<typeof sanitizeResponseHtml>[1]
): CompiledMarkdown {
	if (!markdown) {
		return { sanitizedHtml: '', mathItems: [], mermaidBlocks: [] };
	}

	const { maskedMarkdown, mathItems } = extractMathPlaceholders(markdown);
	const mermaidBlocks: string[] = [];

	const marked = new Marked({ gfm: true, breaks: false });
	marked.use({
		renderer: {
			code({ text, lang }: Tokens.Code) {
				const normalizedLang = (lang ?? '').trim().toLowerCase();
				if (normalizedLang === 'mermaid') {
					const idx = mermaidBlocks.length;
					mermaidBlocks.push(text);
					return `<div data-nl-mermaid="${idx}"></div>\n`;
				}
				if (normalizedLang === 'svg') {
					return `${text}\n`;
				}
				const cls = normalizedLang ? ` class="language-${escapeHtml(normalizedLang)}"` : '';
				return `<pre><code${cls}>${escapeHtml(text)}</code></pre>\n`;
			}
		}
	});

	const rawHtml = marked.parse(maskedMarkdown) as string;
	const sanitizedHtml = sanitizeResponseHtml(rawHtml, win);
	return { sanitizedHtml, mathItems, mermaidBlocks };
}

/**
 * Replaces `[data-nl-mermaid]` and `[data-nl-mjx]` placeholders with trusted Pele/MathJax SVGs.
 */
export function hydrateTrustedBlocks(
	containerEl: HTMLElement,
	mathItems: MathItem[],
	mermaidBlocks: string[]
): void {
	const doc = containerEl.ownerDocument;

	const mermaidSlots = Array.from(containerEl.querySelectorAll('[data-nl-mermaid]'));
	for (const slot of mermaidSlots) {
		const idx = Number(slot.getAttribute('data-nl-mermaid'));
		const code = mermaidBlocks[idx];
		if (code === undefined) continue;
		const wrapper = doc.createElement('div');
		wrapper.className = 'nl-mermaid';
		wrapper.setAttribute('data-mermaid', code);
		try {
			const { svg } = renderPele(code);
			wrapper.innerHTML = svg;
		} catch (err) {
			const pre = doc.createElement('pre');
			pre.className = 'nl-mermaid-error';
			pre.textContent =
				err instanceof Error ? `Mermaid error: ${err.message}\n${code}` : code;
			wrapper.appendChild(pre);
		}
		slot.parentNode?.replaceChild(wrapper, slot);
	}

	const mathSlots = Array.from(containerEl.querySelectorAll('[data-nl-mjx]'));
	for (const slot of mathSlots) {
		const idx = Number(slot.getAttribute('data-nl-mjx'));
		const item = mathItems[idx];
		if (!item) continue;
		const span = doc.createElement('span');
		span.className = item.displayMode ? 'nl-math nl-math--display' : 'nl-math';
		span.setAttribute('data-tex', item.tex);
		span.innerHTML = renderTexToSvg(item.tex, item.displayMode);
		slot.parentNode?.replaceChild(span, slot);
	}
}

/**
 * Renders extended Markdown directly into a DOM container with Pele Mermaid & MathJax SVG hydration.
 */
export function renderMarkdownIntoElement(containerEl: HTMLElement, markdown: string): void {
	const win = containerEl.ownerDocument.defaultView ?? undefined;
	const { sanitizedHtml, mathItems, mermaidBlocks } = compileExtendedMarkdown(markdown, win);
	containerEl.innerHTML = sanitizedHtml;
	hydrateTrustedBlocks(containerEl, mathItems, mermaidBlocks);
}

/**
 * Removes inline `<span data-link-to="...">...</span>`, `<div data-link-to="...">...</div>` wrappers,
 * and `data-link-to="..."` attributes from Markdown outside fenced code blocks.
 */
export function stripInlineLinkMarkupFromMarkdown(markdown: string): string {
	if (!markdown || !markdown.includes('data-link-to')) return markdown;

	const lines = markdown.split('\n');
	const out: string[] = [];
	let inFence = false;
	let fencePrefix = '';

	const stripLine = (text: string): string => {
		let res = text;
		// Remove opening/closing span|div tags that carry data-link-to (bottom-up repeatedly for nesting)
		let prev = '';
		while (res !== prev) {
			prev = res;
			res = res.replace(
				/<(span|div)\b[^>]*\bdata-link-to=(?:"[^"]*"|'[^']*'|[^\s>]+)[^>]*>([\s\S]*?)<\/\1>/gi,
				'$2'
			);
		}
		// Remove standalone attribute on other elements like <p data-link-to="n4">
		res = res.replace(/\s*\bdata-link-to=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
		return res;
	};

	for (const line of lines) {
		const trimmed = line.trimStart();
		if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
			inFence = true;
			fencePrefix = trimmed.slice(0, 3);
			out.push(line);
			continue;
		}
		if (inFence) {
			out.push(line);
			if (trimmed.startsWith(fencePrefix) && trimmed.slice(3).trim() === '') {
				inFence = false;
				fencePrefix = '';
			}
			continue;
		}
		out.push(line);
	}

	// Process non-fenced segments across multiple lines too
	const parts: string[] = [];
	let buf: string[] = [];
	inFence = false;
	fencePrefix = '';

	const flush = () => {
		if (buf.length > 0) {
			parts.push(stripLine(buf.join('\n')));
			buf = [];
		}
	};

	for (const line of out) {
		const trimmed = line.trimStart();
		if (!inFence && (trimmed.startsWith('```') || trimmed.startsWith('~~~'))) {
			flush();
			inFence = true;
			fencePrefix = trimmed.slice(0, 3);
			parts.push(line);
			continue;
		}
		if (inFence) {
			parts.push(line);
			if (trimmed.startsWith(fencePrefix) && trimmed.slice(3).trim() === '') {
				inFence = false;
				fencePrefix = '';
			}
			continue;
		}
		buf.push(line);
	}
	flush();

	return parts.join('\n');
}

/**
 * Extracts normalized readable plain text from extended Markdown (keeping raw TeX formulas & mermaid text).
 */
export function markdownToPlainText(markdown: string, doc?: Document): string {
	if (!markdown) return '';
	const win = doc?.defaultView ?? undefined;
	const { sanitizedHtml, mathItems, mermaidBlocks } = compileExtendedMarkdown(markdown, win);
	const restored = sanitizedHtml
		.replace(/<(?:span|div)[^>]*data-nl-mjx="(\d+)"[^>]*><\/(?:span|div)>/g, (_m, idx) => {
			const item = mathItems[Number(idx)];
			if (!item) return '';
			return item.displayMode ? ` $$${item.tex}$$ ` : ` $${item.tex}$ `;
		})
		.replace(/<div[^>]*data-nl-mermaid="(\d+)"[^>]*><\/div>/g, (_m, idx) => {
			const code = mermaidBlocks[Number(idx)] ?? '';
			return ` ${code.replace(/\s+/g, ' ')} `;
		});
	return extractPlainText(restored, doc);
}
