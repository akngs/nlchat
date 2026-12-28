import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import {
	applyHighlightsToElement,
	buildAnchorFromElement,
	extractInlineLinkAnchors,
	findAnchorOffsetsInText,
	findSelectableElement,
	indexSelectableElements
} from '../html/anchors';
import { renderMathInContainer } from '../html/math';
import { extractPlainText, sanitizeResponseHtml } from '../html/sanitize';

describe('HTML/SVG sanitization and highlighting', () => {
	test('sanitizeResponseHtml preserves tables and inline SVG while stripping dangerous markup', () => {
		const { window: win } = new JSDOM('');
		const dirty = `
			<div onclick="alert(1)">
				<h3>Diagram</h3>
				<script>window.hacked = true;</script>
				<a href="javascript:alert(2)">Bad</a>
				<a href="https://example.com">Good</a>
				<table><tr><th>Col</th></tr><tr><td>Val</td></tr></table>
				<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg">
					<rect x="0" y="0" width="100" height="40" fill="#eee" onload="evil()"/>
					<text x="50" y="24">Node A</text>
				</svg>
			</div>
		`;
		const clean = sanitizeResponseHtml(dirty, win);
		expect(clean).not.toContain('<script');
		expect(clean).not.toContain('onclick=');
		expect(clean).not.toContain('onload=');
		expect(clean).not.toContain('javascript:');
		expect(clean).toContain('<table>');
		expect(clean).toContain('<svg');
		expect(clean).toContain('<rect');
		expect(clean).toContain('<text');
		expect(clean).toContain('target="_blank"');
		expect(clean).toContain('rel="noopener noreferrer"');

		const text = extractPlainText(clean, win.document);
		expect(text).toContain('Diagram');
		expect(text).toContain('Node A');
	});

	test('findAnchorOffsetsInText disambiguates duplicate quotes via prefix/suffix', () => {
		const full = 'alpha beta gamma. delta beta epsilon.';
		const hit = findAnchorOffsetsInText(full, 'beta', 'delta ', ' epsilon');
		expect(hit).toEqual({ start: 24, end: 28 });
		expect(full.slice(hit!.start, hit!.end)).toBe('beta');
	});

	test('applyHighlightsToElement handles multiple & overlapping quotes and skips SVG text', () => {
		const { window: win } = new JSDOM('');
		const doc = win.document;
		const el = doc.createElement('div');
		el.innerHTML = `<p>First important phrase and second key phrase.</p><svg viewBox="0 0 100 30"><text x="10" y="20">important phrase</text></svg>`;

		applyHighlightsToElement(el, [
			{
				id: 'h1',
				kind: 'edge',
				edgeId: 'e1',
				targetNodeId: 'n2',
				anchor: { id: 'a1', quote: 'important phrase', section: 'response' }
			},
			{
				id: 'h2',
				kind: 'staged',
				anchor: { id: 'a2', quote: 'phrase and second', section: 'response' }
			},
			{
				id: 'h3',
				kind: 'active',
				edgeId: 'e2',
				targetNodeId: 'n3',
				anchor: { id: 'a3', quote: 'key phrase', section: 'response' }
			}
		]);

		const marks = el.querySelectorAll('mark.nl-mark');
		expect(marks.length).toBeGreaterThanOrEqual(3);

		// Ensure NO <mark> was injected inside <svg>
		const svgMarks = el.querySelectorAll('svg mark');
		expect(svgMarks.length).toBe(0);

		const activeMark = el.querySelector('mark.nl-mark--active');
		expect(activeMark?.textContent).toBe('key phrase');
		expect(activeMark?.getAttribute('data-target-node-id')).toBe('n3');
	});

	test('renderMathInContainer renders TeX while preserving currency and indexes selectable elements', () => {
		const { window: win } = new JSDOM('');
		const doc = win.document;
		const el = doc.createElement('div');
		el.innerHTML = `<p>Price is $5 and $10. Inline $E=mc^2$ and block $$\\frac{a}{b}$$.</p><code>$notMath$</code><svg viewBox="0 0 100 30"><text x="10" y="20">Label A</text></svg>`;

		renderMathInContainer(el);
		const mathNodes = el.querySelectorAll('.nl-math');
		expect(mathNodes.length).toBe(2);
		expect(mathNodes[0].getAttribute('data-tex')).toBe('E=mc^2');
		expect(mathNodes[1].getAttribute('data-tex')).toBe('\\frac{a}{b}');
		expect(mathNodes[1].classList.contains('nl-math--display')).toBe(true);
		expect(el.querySelector('code')?.textContent).toBe('$notMath$');
		expect(el.querySelector('p')?.textContent).toContain('$5 and $10');

		indexSelectableElements(el);
		// Clicking deep inside MathJax <mjx-container> resolves to the whole .nl-math element
		const innerMjx = mathNodes[0].querySelector('mjx-container') ?? mathNodes[0];
		const pickedMath = findSelectableElement(innerMjx, el);
		expect(pickedMath).toBe(mathNodes[0]);
		const mathAnchor = buildAnchorFromElement(pickedMath!, el, 'response');
		expect(mathAnchor.elementTag).toBe('math');
		expect(mathAnchor.quote).toBe('$E=mc^2$');

		// Clicking SVG <text> resolves to <text>, clicking diagram <svg> resolves to <svg> with outerHTML
		const svgEl = el.querySelector('svg[viewBox="0 0 100 30"]')!;
		const svgText = svgEl.querySelector('text')!;
		expect(findSelectableElement(svgText, el)).toBe(svgText);
		expect(mathNodes[0].querySelector('svg')?.hasAttribute('data-nl-el')).toBe(false);
		const svgAnchor = buildAnchorFromElement(svgEl, el, 'response');
		expect(svgAnchor.elementTag).toBe('svg');
		expect(svgAnchor.elementHtml).toContain('<svg');
		expect(svgAnchor.quote).toContain('Label A');

		// Highlighting selected element applies .nl-el-staged
		applyHighlightsToElement(el, [
			{ id: 'h-el', kind: 'staged', anchor: svgAnchor }
		]);
		expect(svgEl.classList.contains('nl-el-staged')).toBe(true);
	});

	test('extractInlineLinkAnchors strips data-link-to wrappers and produces highlightable anchors', () => {
		const { window: win } = new JSDOM('');
		const doc = win.document;
		const html = `<p>Intro <span data-link-to="n4, n5">shared <span data-link-to="n6">nested</span> insight</span> end.</p><div data-link-to="n7">Standalone summary block</div><div data-link-to="n8"><svg viewBox="0 0 80 30"><text x="10" y="20">Diag</text></svg></div>`;

		const { cleanHtml, anchorsByTargetId } = extractInlineLinkAnchors(html, doc);
		expect(cleanHtml).not.toContain('data-link-to');
		expect(anchorsByTargetId.n4?.[0].quote).toBe('shared nested insight');
		expect(anchorsByTargetId.n5?.[0].quote).toBe('shared nested insight');
		expect(anchorsByTargetId.n6?.[0].quote).toBe('nested');
		expect(anchorsByTargetId.n7?.[0].quote).toBe('Standalone summary block');
		expect(anchorsByTargetId.n8?.[0].elementTag).toBe('svg');
		expect(anchorsByTargetId.n8?.[0].quote).toContain('Diag');
		expect(anchorsByTargetId.n8?.[0].elementHtml).toContain('<svg');

		// Verify extracted offsets apply cleanly onto cleanHtml
		const el = doc.createElement('div');
		el.innerHTML = cleanHtml;
		indexSelectableElements(el);
		applyHighlightsToElement(el, [
			{ id: 'e4', kind: 'edge', edgeId: 'e_4', targetNodeId: 'n4', anchor: anchorsByTargetId.n4[0] },
			{ id: 'e6', kind: 'active', edgeId: 'e_6', targetNodeId: 'n6', anchor: anchorsByTargetId.n6[0] },
			{ id: 'e8', kind: 'edge', edgeId: 'e_8', targetNodeId: 'n8', anchor: anchorsByTargetId.n8[0] }
		]);
		expect(el.querySelector('mark.nl-mark--active')?.textContent).toBe('nested');
		expect(el.querySelector('svg')?.classList.contains('nl-el-edge')).toBe(true);
		expect(el.querySelector('p')?.textContent).toBe('Intro shared nested insight end.');
		// Inline-only div with siblings became a plain <p>
		expect(el.querySelectorAll('p').length).toBe(2);
	});
});
