import createDOMPurify from 'dompurify';

type PurifyLike = ReturnType<typeof createDOMPurify>;
type PurifyWindow = Parameters<typeof createDOMPurify>[0];

let cachedPurify: PurifyLike | null = null;

function getPurify(win?: PurifyWindow): PurifyLike | null {
	if (win) {
		const p = createDOMPurify(win);
		configureHooks(p);
		return p;
	}
	if (typeof window === 'undefined') return null;
	if (!cachedPurify) {
		cachedPurify = createDOMPurify(window as unknown as PurifyWindow);
		configureHooks(cachedPurify);
	}
	return cachedPurify;
}

const configuredPurifiers = new WeakSet<object>();

function configureHooks(purify: PurifyLike): void {
	if (configuredPurifiers.has(purify as unknown as object)) return;
	configuredPurifiers.add(purify as unknown as object);

	purify.addHook('afterSanitizeAttributes', (node) => {
		if (node.tagName === 'A') {
			const href = node.getAttribute('href') ?? '';
			if (/^\s*javascript:/i.test(href)) {
				node.removeAttribute('href');
			} else if (/^https?:\/\//i.test(href)) {
				node.setAttribute('target', '_blank');
				node.setAttribute('rel', 'noopener noreferrer');
			}
		}
	});
}

const SANITIZE_CONFIG = {
	USE_PROFILES: { html: true, svg: true, svgFilters: true },
	FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'style', 'link', 'meta', 'base'],
	FORBID_ATTR: [
		'onerror',
		'onload',
		'onclick',
		'ondblclick',
		'onmouseover',
		'onmouseout',
		'onmouseenter',
		'onmouseleave',
		'onfocus',
		'onblur',
		'onsubmit',
		'oninput',
		'onchange',
		'onkeydown',
		'onkeyup'
	],
	ALLOW_DATA_ATTR: true,
	ADD_TAGS: ['details', 'summary', 'figure', 'figcaption', 'mark'],
	ADD_ATTR: ['open', 'viewBox', 'preserveAspectRatio', 'markerWidth', 'markerHeight', 'refX', 'refY', 'orient', 'target', 'rel']
};

/**
 * Sanitizes arbitrary LLM HTML fragments while preserving rich semantic HTML and inline SVG.
 */
export function sanitizeResponseHtml(rawHtml: string, win?: PurifyWindow): string {
	if (!rawHtml) return '';
	const purify = getPurify(win);
	if (!purify) {
		return rawHtml;
	}
	return purify.sanitize(rawHtml, SANITIZE_CONFIG);
}

/**
 * Extracts normalized readable plain text from an HTML fragment (including SVG <text> labels).
 */
export function extractPlainText(html: string, doc?: Document): string {
	if (!html) return '';
	const targetDoc = doc ?? (typeof document !== 'undefined' ? document : null);
	if (!targetDoc) {
		return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
	}
	const container = targetDoc.createElement('div');
	container.innerHTML = html;

	// Separate block/SVG text nodes cleanly
	const parts: string[] = [];
	const walker = targetDoc.createTreeWalker(container, 4 /* NodeFilter.SHOW_TEXT */);
	let current = walker.nextNode();
	while (current) {
		const txt = current.nodeValue?.trim();
		if (txt) parts.push(txt);
		current = walker.nextNode();
	}
	return parts.join(' ').replace(/\s+/g, ' ').trim();
}
