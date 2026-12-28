import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import { applyHighlightsToElement, extractInlineLinkAnchors, indexSelectableElements } from '../html/anchors';
import { parseFrontmatter, serializeFrontmatter } from '../markdown/frontmatter';
import {
	compileExtendedMarkdown,
	hydrateTrustedBlocks,
	markdownToPlainText,
	renderMarkdownIntoElement,
	stripInlineLinkMarkupFromMarkdown
} from '../markdown/render';

describe('Extended Markdown, Frontmatter, Pele Mermaid, and MathJax', () => {
	test('parseFrontmatter and serializeFrontmatter handle quoted, unquoted, multiline, and aliases', () => {
		const raw = `---
title: "Graph: Overview"
one_line_summary: 'Summarizes DAG nodes'
question: |
  How do nodes merge
  without cycles?
---

Body **content**.`;
		const { frontmatter, body } = parseFrontmatter(raw);
		expect(frontmatter.title).toBe('Graph: Overview');
		expect(frontmatter.summary).toBe('Summarizes DAG nodes');
		expect(frontmatter.query).toBe('How do nodes merge\nwithout cycles?');
		expect(body).toBe('Body **content**.');

		const roundtrip = serializeFrontmatter(
			{ title: frontmatter.title, summary: frontmatter.summary, query: frontmatter.query },
			body
		);
		expect(roundtrip).toContain('title: "Graph: Overview"');
		expect(roundtrip).toContain('summary: Summarizes DAG nodes');
		expect(roundtrip).toContain('Body **content**.');
	});

	test('compileExtendedMarkdown preserves underscores in MathJax, currency, renders Pele Mermaid, and sanitizes SVG', () => {
		const { window: win } = new JSDOM('');
		const md = `Price is $5 and $10. Inline math $a_i + b_j = c_{ij}$ stays intact.

$$\\frac{x_1 + x_2}{2}$$

\`\`\`mermaid
flowchart LR
  A[Start] --> B[End]
\`\`\`

\`\`\`svg
<svg viewBox="0 0 80 30" xmlns="http://www.w3.org/2000/svg"><rect width="80" height="30" onclick="bad()"/><text x="10" y="20">Hi</text></svg>
\`\`\`

<script>evil()</script>`;

		const compiled = compileExtendedMarkdown(md, win);
		expect(compiled.sanitizedHtml).not.toContain('<script');
		expect(compiled.sanitizedHtml).not.toContain('onclick=');
		expect(compiled.sanitizedHtml).not.toContain('<em>');
		expect(compiled.sanitizedHtml).toContain('$5 and $10');
		expect(compiled.mathItems.length).toBe(2);
		expect(compiled.mathItems[0].tex).toBe('a_i + b_j = c_{ij}');
		expect(compiled.mathItems[1].displayMode).toBe(true);
		expect(compiled.mermaidBlocks.length).toBe(1);

		const el = win.document.createElement('div');
		el.innerHTML = compiled.sanitizedHtml;
		hydrateTrustedBlocks(el, compiled.mathItems, compiled.mermaidBlocks);
		expect(el.querySelectorAll('.nl-mermaid svg.pele').length).toBe(1);
		expect(el.querySelectorAll('.nl-math mjx-container svg').length).toBe(2);
		expect(el.querySelectorAll('svg').length).toBeGreaterThanOrEqual(4);

		const plain = markdownToPlainText(md, win.document);
		expect(plain).toContain('$a_i + b_j = c_{ij}$');
		expect(plain).toContain('flowchart LR');
	});

	test('stripInlineLinkMarkupFromMarkdown and extractInlineLinkAnchors work cleanly', () => {
		const { window: win } = new JSDOM('');
		const raw = `Keep <span data-link-to="n2,n3">linked phrase</span> here.

\`\`\`html
<span data-link-to="n9">leave code alone</span>
\`\`\``;
		const stripped = stripInlineLinkMarkupFromMarkdown(raw);
		expect(stripped).toContain('Keep linked phrase here.');
		expect(stripped).toContain('<span data-link-to="n9">leave code alone</span>');

		const el = win.document.createElement('div');
		renderMarkdownIntoElement(el, raw);
		const { cleanHtml, anchorsByTargetId } = extractInlineLinkAnchors(el.innerHTML, win.document);
		expect(anchorsByTargetId.n2?.[0].quote).toBe('linked phrase');
		expect(anchorsByTargetId.n3?.[0].quote).toBe('linked phrase');

		el.innerHTML = cleanHtml;
		indexSelectableElements(el);
		applyHighlightsToElement(el, [
			{ id: 'h1', kind: 'edge', edgeId: 'e1', targetNodeId: 'n2', anchor: anchorsByTargetId.n2[0] }
		]);
		expect(el.querySelector('mark.nl-mark')?.textContent).toBe('linked phrase');
	});
});
