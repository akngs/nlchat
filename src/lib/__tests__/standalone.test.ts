import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import {
	ALLOWED_EFFORTS,
	ALLOWED_MODELS,
	API_KEY_COOKIE_NAME,
	DEFAULT_EFFORT,
	DEFAULT_MODEL,
	handleApiRequest,
	SYSTEM_INSTRUCTIONS
} from '../../../cloudflare/src/api';
import {
	computeNewNodePosition,
	createEmptyGraph,
	DEFAULT_NODE_WIDTH,
	findIntermediateCycleNodes,
	makeId,
	wouldCreateCycle
} from '../dag/dag';
import { buildAnchorFromInlineElement, extractInlineLinkAnchors } from '../html/anchors';
import { renderMarkdownIntoElement } from '../markdown/render';
import { parseFrontmatter } from '../markdown/frontmatter';
import {
	compileExtendedMarkdown,
	markdownToPlainText,
	stripInlineLinkMarkupFromMarkdown
} from '../markdown/render';
import { applyStandaloneAction } from '../standalone/client';
import { getQuickActionsForSelection } from '../standalone/quickActions';
import type { GraphStore } from '../state/graphStore.svelte';
import type {
	CreateNodeInput,
	DagEdge,
	DagNode,
	EffectiveSource,
	GraphDocument,
	MergeNodesInput,
	UpdateNodeInput
} from '../types/graph';

function createStandaloneMockStore() {
	const { window } = new JSDOM('');
	const doc = window.document;
	const activeGraph: GraphDocument = createEmptyGraph('Standalone Test');
	let clearedCount = 0;

	const resolveMd = (raw: string, fallbackTitle: string) => {
		const { frontmatter, body } = parseFrontmatter(raw);
		const trimmed = body.trim();
		const { sanitizedHtml } = compileExtendedMarkdown(trimmed, window);
		const { cleanHtml, anchorsByTargetId } = extractInlineLinkAnchors(sanitizedHtml, doc);
		const cleanMarkdown = stripInlineLinkMarkupFromMarkdown(trimmed).trim();
		const responseText = markdownToPlainText(cleanMarkdown, doc);
		return {
			title: frontmatter.title || fallbackTitle,
			summary: frontmatter.summary || responseText.slice(0, 120),
			userPrompt: frontmatter.query || '',
			markdown: cleanMarkdown,
			responseHtml: cleanHtml,
			responseText,
			anchorsByTargetId
		};
	};

	const mock = {
		activeGraph,
		clearSelection() {
			clearedCount++;
		},
		focusNode(nodeId: string) {
			return activeGraph.nodes.some((n) => n.id === nodeId);
		},
		createNodeFromTool(input: CreateNodeInput) {
			const nodeMap = new Map(activeGraph.nodes.map((n) => [n.id, n]));
			const sources: EffectiveSource[] = [];
			if (input.effectiveSources && input.effectiveSources.length > 0) {
				for (const s of input.effectiveSources) {
					if (!nodeMap.has(s.nodeId)) continue;
					sources.push({
						nodeId: s.nodeId,
						wholeNode: s.wholeNode,
						anchors: s.anchors.map((a) => ({ ...a }))
					});
				}
			}
			const payload = resolveMd(input.markdown, 'New Node');
			const newId = `n${activeGraph.nextNodeSeq++}`;
			for (const s of sources) {
				if (wouldCreateCycle(activeGraph.edges, s.nodeId, newId)) {
					return { ok: false, error: 'cycle' };
				}
			}
			const now = new Date().toISOString();
			const node: DagNode = {
				id: newId,
				title: payload.title,
				summary: payload.summary,
				userPrompt: payload.userPrompt,
				markdown: payload.markdown,
				responseHtml: payload.responseHtml,
				responseText: payload.responseText,
				createdAt: now,
				updatedAt: now,
				position: computeNewNodePosition(
					activeGraph.nodes,
					activeGraph.edges,
					sources.map((s) => s.nodeId)
				),
				width: DEFAULT_NODE_WIDTH
			};
			const edges: DagEdge[] = sources.map((s) => ({
				id: makeId('e'),
				fromNodeId: s.nodeId,
				toNodeId: newId,
				anchors: s.anchors,
				createdAt: now
			}));
			activeGraph.nodes.push(node);
			activeGraph.edges.push(...edges);
			if (input.clearSelectionAfter !== false) mock.clearSelection();
			return { ok: true, node, edges, parentIds: sources.map((s) => s.nodeId) };
		},
		updateNode(input: UpdateNodeInput) {
			const node = activeGraph.nodes.find((n) => n.id === input.nodeId);
			if (!node) return { ok: false, error: 'missing' };
			if (input.markdown !== undefined) {
				const p = resolveMd(input.markdown, node.title);
				node.title = p.title;
				node.summary = p.summary;
				node.userPrompt = p.userPrompt || node.userPrompt;
				node.markdown = p.markdown;
				node.responseHtml = p.responseHtml;
				node.responseText = p.responseText;
			}
			return { ok: true, node };
		},
		mergeNodesFromTool(input: MergeNodesInput) {
			const ids = [...new Set(input.sourceNodeIds ?? [])];
			if (ids.length < 2) return { ok: false, error: 'need 2+' };
			const blockers = findIntermediateCycleNodes(activeGraph.edges, ids);
			if (blockers.length > 0) return { ok: false, error: `blocked by ${blockers.join(',')}` };
			const payload = resolveMd(input.markdown, 'Merged');
			const sourceSet = new Set(ids);
			const newId = `n${activeGraph.nextNodeSeq++}`;
			const now = new Date().toISOString();
			const node: DagNode = {
				id: newId,
				title: payload.title,
				summary: payload.summary,
				userPrompt: payload.userPrompt,
				markdown: payload.markdown,
				responseHtml: payload.responseHtml,
				responseText: payload.responseText,
				createdAt: now,
				updatedAt: now,
				position: { x: 0, y: 0 },
				width: DEFAULT_NODE_WIDTH
			};
			const kept: DagEdge[] = [];
			const inFrom = new Set<string>();
			const outTo = new Set<string>();
			for (const e of activeGraph.edges) {
				const fi = sourceSet.has(e.fromNodeId);
				const ti = sourceSet.has(e.toNodeId);
				if (!fi && !ti) kept.push(e);
				else if (!fi && ti) inFrom.add(e.fromNodeId);
				else if (fi && !ti) outTo.add(e.toNodeId);
			}
			const inEdges: DagEdge[] = [...inFrom].map((fromNodeId) => ({
				id: makeId('e'),
				fromNodeId,
				toNodeId: newId,
				anchors: [],
				createdAt: now
			}));
			const outEdges: DagEdge[] = [...outTo].map((toNodeId) => ({
				id: makeId('e'),
				fromNodeId: newId,
				toNodeId,
				anchors: payload.anchorsByTargetId[toNodeId] ?? [],
				createdAt: now
			}));
			activeGraph.nodes = [...activeGraph.nodes.filter((n) => !sourceSet.has(n.id)), node];
			activeGraph.edges = [...kept, ...inEdges, ...outEdges];
			mock.clearSelection();
			return {
				ok: true,
				node,
				mergedNodeIds: ids,
				incomingCount: inEdges.length,
				outgoingCount: outEdges.length,
				remappedTargetIds: Object.keys(payload.anchorsByTargetId)
			};
		}
	};

	return {
		mock,
		store: mock as unknown as GraphStore,
		getClearedCount: () => clearedCount
	};
}

describe('standalone worker API handler', () => {
	test('GET /api/health reports cookie key status and masked hint', async () => {
		const resMissing = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/health')
		);
		expect(resMissing.status).toBe(200);
		const bodyMissing = (await resMissing.json()) as Record<string, unknown>;
		expect(bodyMissing.ok).toBe(true);
		expect(bodyMissing.standalone).toBe(true);
		expect(bodyMissing.hasKey).toBe(false);
		expect(bodyMissing.keyHint).toBeNull();
		expect(bodyMissing.defaultModel).toBe(DEFAULT_MODEL);
		expect(bodyMissing.models).toEqual([...ALLOWED_MODELS]);
		expect(bodyMissing.defaultModel).toBe('gpt-6.3-astra');
		expect(bodyMissing.models).toEqual(['gpt-6.3-astra', 'gpt-6.2-sol']);
		expect(bodyMissing.defaultEffort).toBe(DEFAULT_EFFORT);
		expect(bodyMissing.efforts).toEqual([...ALLOWED_EFFORTS]);
		expect(bodyMissing.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max']);

		const resReady = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/health', {
				headers: { Cookie: `${API_KEY_COOKIE_NAME}=sk-test-1234567890` }
			})
		);
		expect(resReady.status).toBe(200);
		const bodyReady = (await resReady.json()) as Record<string, unknown>;
		expect(bodyReady.standalone).toBe(true);
		expect(bodyReady.hasKey).toBe(true);
		expect(bodyReady.keyHint).toBe('sk-…7890');
	});

	test('POST/DELETE /api/key validates key and manages HttpOnly cookie', async () => {
		const badShort = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/key', {
				method: 'POST',
				body: JSON.stringify({ apiKey: 'sk-123' })
			})
		);
		expect(badShort.status).toBe(400);

		const badSpace = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/key', {
				method: 'POST',
				body: JSON.stringify({ apiKey: 'sk-abc def 123456' })
			})
		);
		expect(badSpace.status).toBe(400);

		const okHttps = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/key', {
				method: 'POST',
				body: JSON.stringify({ apiKey: 'sk-valid-key-9876' })
			})
		);
		expect(okHttps.status).toBe(200);
		const httpsCookie = okHttps.headers.get('set-cookie') || '';
		expect(httpsCookie).toContain(`${API_KEY_COOKIE_NAME}=sk-valid-key-9876`);
		expect(httpsCookie).toContain('HttpOnly');
		expect(httpsCookie).toContain('SameSite=Lax');
		expect(httpsCookie).toContain('Path=/');
		expect(httpsCookie).toContain('Secure');
		const okHttpsBody = (await okHttps.json()) as Record<string, unknown>;
		expect(okHttpsBody.hasKey).toBe(true);
		expect(okHttpsBody.keyHint).toBe('sk-…9876');

		const okHttp = await handleApiRequest(
			new Request('http://127.0.0.1:4173/api/key', {
				method: 'POST',
				body: JSON.stringify({ apiKey: 'sk-local-key-1234' })
			})
		);
		expect(okHttp.status).toBe(200);
		const httpCookie = okHttp.headers.get('set-cookie') || '';
		expect(httpCookie).toContain('HttpOnly');
		expect(httpCookie).not.toContain('Secure');

		const del = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/key', { method: 'DELETE' })
		);
		expect(del.status).toBe(200);
		expect(del.headers.get('set-cookie') || '').toContain('Max-Age=0');
		const delBody = (await del.json()) as Record<string, unknown>;
		expect(delBody.hasKey).toBe(false);
		expect(delBody.keyHint).toBeNull();
	});

	test('POST /api/chat validates cookie key, message, model, and effort', async () => {
		const noKey = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				body: JSON.stringify({ message: 'hi' })
			})
		);
		expect(noKey.status).toBe(401);
		const noKeyBody = (await noKey.json()) as Record<string, unknown>;
		expect(noKeyBody.code).toBe('MISSING_API_KEY');

		const cookieHeader = { Cookie: `${API_KEY_COOKIE_NAME}=sk-test-1234567890` };

		const emptyMsg = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: cookieHeader,
				body: JSON.stringify({ message: '   ' })
			})
		);
		expect(emptyMsg.status).toBe(400);

		const badModel = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: cookieHeader,
				body: JSON.stringify({ message: 'hi', model: 'not-a-model' })
			})
		);
		expect(badModel.status).toBe(400);

		const noneEffort = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: cookieHeader,
				body: JSON.stringify({ message: 'hi', effort: 'none' })
			})
		);
		expect(noneEffort.status).toBe(400);

		const badEffort = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: cookieHeader,
				body: JSON.stringify({ message: 'hi', effort: 'invalid' })
			})
		);
		expect(badEffort.status).toBe(400);
	});

	test('POST /api/chat calls OpenAI Responses API with cookie key, model, and reasoning effort', async () => {
		let capturedAuth = '';
		let capturedBody: Record<string, unknown> = {};
		const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			const headers = new Headers(init?.headers);
			capturedAuth = headers.get('Authorization') || '';
			capturedBody = JSON.parse(String(init?.body || '{}'));
			return new Response(
				JSON.stringify({
					status: 'completed',
					output: [
						{
							content: [
								{
									type: 'output_text',
									text: JSON.stringify({
										action: 'create_node',
										targetNodeId: null,
										sourceNodeIds: null,
										markdown: '---\ntitle: 테스트\nsummary: 요약\nquery: 1+1?\n---\n\n$$1+1=2$$',
										note: '수식으로 설명했습니다.'
									})
								}
							]
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		}) as unknown as typeof fetch;

		const res = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Cookie: `${API_KEY_COOKIE_NAME}=sk-super-secret`
				},
				body: JSON.stringify({
					message: '1+1 설명해줘',
					model: 'gpt-6.2-sol',
					effort: 'xhigh',
					selectedSources: []
				})
			}),
			{},
			fakeFetch
		);

		expect(res.status).toBe(200);
		expect(capturedAuth).toBe('Bearer sk-super-secret');
		expect(capturedBody.model).toBe('gpt-6.2-sol');
		expect(capturedBody.reasoning).toEqual({ effort: 'xhigh' });
		const data = (await res.json()) as Record<string, unknown>;
		expect(data.ok).toBe(true);
		expect(data.model).toBe('gpt-6.2-sol');
		expect(data.effort).toBe('xhigh');
		expect(data.action).toBe('create_node');
		expect(String(data.markdown)).toContain('1+1=2');
	});

	test('POST /api/chat defaults effort to medium when omitted', async () => {
		let capturedBody: Record<string, unknown> = {};
		const fakeFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
			capturedBody = JSON.parse(String(init?.body || '{}'));
			return new Response(
				JSON.stringify({
					status: 'completed',
					output_text: JSON.stringify({
						action: 'create_node',
						targetNodeId: null,
						sourceNodeIds: null,
						markdown: '---\ntitle: T\n---\n\nbody',
						note: ''
					})
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		}) as unknown as typeof fetch;

		const res = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: { Cookie: `${API_KEY_COOKIE_NAME}=sk-test-1234567890` },
				body: JSON.stringify({ message: 'hi' })
			}),
			{},
			fakeFetch
		);
		expect(res.status).toBe(200);
		expect(capturedBody.model).toBe('gpt-6.3-astra');
		expect(capturedBody.reasoning).toEqual({ effort: 'medium' });
		const data = (await res.json()) as Record<string, unknown>;
		expect(data.effort).toBe('medium');
	});

	test('POST /api/chat redacts secret key on upstream error', async () => {
		const fakeFetch = (async () =>
			new Response(
				JSON.stringify({
					error: { message: 'Incorrect API key provided: sk-leak-me' }
				}),
				{ status: 401, headers: { 'Content-Type': 'application/json' } }
			)) as unknown as typeof fetch;

		const res = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: { Cookie: `${API_KEY_COOKIE_NAME}=sk-leak-me` },
				body: JSON.stringify({ message: 'hi' })
			}),
			{},
			fakeFetch
		);

		expect(res.status).toBe(401);
		const text = await res.text();
		expect(text).not.toContain('sk-leak-me');
		expect(text).toContain('[REDACTED]');
	});

	test('POST /api/chat streams SSE start, delta, and done events when stream=true', async () => {
		const encoder = new TextEncoder();
		const upstreamStream = new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(
					encoder.encode(
						'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"---\\n"}\n\n'
					)
				);
				controller.enqueue(
					encoder.encode(
						'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"title: Hi\\n---\\n\\n안녕"}\n\n'
					)
				);
				controller.enqueue(
					encoder.encode(
						'event: response.completed\ndata: {"type":"response.completed"}\n\n'
					)
				);
				controller.close();
			}
		});

		const fakeFetch = (async () =>
			new Response(upstreamStream, {
				status: 200,
				headers: { 'Content-Type': 'text/event-stream' }
			})) as unknown as typeof fetch;

		const res = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					Cookie: `${API_KEY_COOKIE_NAME}=sk-stream-secret`
				},
				body: JSON.stringify({
					message: 'hi',
					model: 'gpt-6.3-astra',
					effort: 'low',
					stream: true
				})
			}),
			{},
			fakeFetch
		);

		expect(res.status).toBe(200);
		expect(res.headers.get('content-type')).toContain('text/event-stream');
		const raw = await res.text();
		expect(raw).toContain('event: start');
		expect(raw).toContain('event: delta');
		expect(raw).toContain('안녕');
		expect(raw).toContain('event: done');
	});
});

describe('applyStandaloneAction', () => {
	test('create_node preserves snapshotted element anchors and clears selection', () => {
		const { mock, store, getClearedCount } = createStandaloneMockStore();
		const rootRes = applyStandaloneAction(
			store,
			{
				action: 'create_node',
				targetNodeId: null,
				sourceNodeIds: null,
				markdown: '---\ntitle: Root\nsummary: s\nquery: q\n---\n\nFirst paragraph.',
				note: 'root'
			},
			[]
		);
		expect(rootRes.ok).toBe(true);
		expect(rootRes.nodeId).toBe('n1');

		const snap: EffectiveSource[] = [
			{
				nodeId: 'n1',
				wholeNode: false,
				anchors: [
					{
						id: 'anc-el',
						quote: 'First paragraph.',
						section: 'response',
						elementIndex: 0,
						elementTag: 'p'
					}
				]
			}
		];

		const childRes = applyStandaloneAction(
			store,
			{
				action: 'create_node',
				targetNodeId: null,
				sourceNodeIds: null,
				markdown: '---\ntitle: Child\nsummary: s\nquery: q2\n---\n\nDerived answer.',
				note: 'child'
			},
			snap
		);
		expect(childRes.ok).toBe(true);
		expect(childRes.nodeId).toBe('n2');
		expect(mock.activeGraph.edges[0].anchors[0].elementIndex).toBe(0);
		expect(mock.activeGraph.edges[0].anchors[0].elementTag).toBe('p');
		expect(getClearedCount()).toBe(2);
	});

	test('merge_nodes preserves outgoing anchors and falls back to create_node with <2 valid nodes', () => {
		const { mock, store } = createStandaloneMockStore();
		applyStandaloneAction(
			store,
			{
				action: 'create_node',
				targetNodeId: null,
				sourceNodeIds: null,
				markdown: '---\ntitle: P\nquery: p\n---\n\nparent',
				note: ''
			},
			[]
		);
		applyStandaloneAction(
			store,
			{
				action: 'create_node',
				targetNodeId: null,
				sourceNodeIds: null,
				markdown: '---\ntitle: A\nquery: a\n---\n\nalpha',
				note: ''
			},
			[{ nodeId: 'n1', wholeNode: true, anchors: [] }]
		);
		applyStandaloneAction(
			store,
			{
				action: 'create_node',
				targetNodeId: null,
				sourceNodeIds: null,
				markdown: '---\ntitle: B\nquery: b\n---\n\nbeta',
				note: ''
			},
			[{ nodeId: 'n1', wholeNode: true, anchors: [] }]
		);
		applyStandaloneAction(
			store,
			{
				action: 'create_node',
				targetNodeId: null,
				sourceNodeIds: null,
				markdown: '---\ntitle: C\nquery: c\n---\n\nchild',
				note: ''
			},
			[{ nodeId: 'n2', wholeNode: false, anchors: [{ id: 'a1', quote: 'alpha', section: 'response' }] }]
		);

		const merged = applyStandaloneAction(
			store,
			{
				action: 'merge_nodes',
				targetNodeId: null,
				sourceNodeIds: ['n2', 'n3'],
				markdown:
					'---\ntitle: AB\nsummary: combined\nquery: How do A and B connect?\n---\n\nMerged <span data-link-to="n4">alpha core</span> with beta.',
				note: ''
			},
			[]
		);
		expect(merged.ok).toBe(true);
		expect(merged.actionUsed).toBe('merge_nodes');
		const outEdge = mock.activeGraph.edges.find(
			(e) => e.fromNodeId === merged.nodeId && e.toNodeId === 'n4'
		);
		expect(outEdge?.anchors[0].quote).toBe('alpha core');

		const fallback = applyStandaloneAction(
			store,
			{
				action: 'merge_nodes',
				targetNodeId: null,
				sourceNodeIds: ['n1'],
				markdown: '---\ntitle: Single\nquery: q\n---\n\nfallback',
				note: ''
			},
			[{ nodeId: 'n1', wholeNode: true, anchors: [] }]
		);
		expect(fallback.ok).toBe(true);
		expect(fallback.actionUsed).toBe('create_node');
	});

	test('update_node updates existing node in place', () => {
		const { mock, store } = createStandaloneMockStore();
		applyStandaloneAction(
			store,
			{
				action: 'create_node',
				targetNodeId: null,
				sourceNodeIds: null,
				markdown: '---\ntitle: Original\nquery: q\n---\n\nold text',
				note: ''
			},
			[]
		);

		const upd = applyStandaloneAction(
			store,
			{
				action: 'update_node',
				targetNodeId: 'n1',
				sourceNodeIds: null,
				markdown: '---\ntitle: Updated\nsummary: new\nquery: q\n---\n\nnew text',
				note: ''
			},
			[{ nodeId: 'n1', wholeNode: true, anchors: [] }]
		);
		expect(upd.ok).toBe(true);
		expect(upd.actionUsed).toBe('update_node');
		expect(mock.activeGraph.nodes[0].title).toBe('Updated');
		expect(mock.activeGraph.nodes[0].markdown).toBe('new text');
	});

	test('SYSTEM_INSTRUCTIONS guides wiki links and buildAnchorFromInlineElement anchors clicked link', () => {
		expect(SYSTEM_INSTRUCTIONS).toContain('[[');
		expect(SYSTEM_INSTRUCTIONS).toContain('wiki link');

		const { window: win } = new JSDOM('');
		const el = win.document.createElement('div');
		renderMarkdownIntoElement(el, 'Read about [[RAG]] and [[RAG|검색 증강]] here.');
		const btns = el.querySelectorAll('button.nl-wikilink');
		expect(btns).toHaveLength(2);
		const anchor = buildAnchorFromInlineElement(btns[1], el, 'response');
		expect(anchor.quote).toBe('검색 증강');
		expect(anchor.startOffset).toBeGreaterThan(0);
		expect(anchor.prefix).toContain('and ');
	});

	test('getQuickActionsForSelection tailors actions by selection count and element type', () => {
		expect(getQuickActionsForSelection([])).toEqual([]);

		expect(
			getQuickActionsForSelection([{ nodeId: 'n1', wholeNode: true, anchors: [] }]).map(
				(a) => a.label
			)
		).toEqual(['더 깊게', '예시', '요약']);

		expect(
			getQuickActionsForSelection([
				{
					nodeId: 'n1',
					wholeNode: false,
					anchors: [{ id: 'a1', quote: '$x^2$', section: 'response', elementTag: 'math' }]
				}
			]).map((a) => a.label)
		).toEqual(['직관적 해석', '유도 과정', '예시']);

		expect(
			getQuickActionsForSelection([
				{
					nodeId: 'n1',
					wholeNode: false,
					anchors: [{ id: 'a2', quote: '[Mermaid]', section: 'response', elementTag: 'mermaid' }]
				}
			]).map((a) => a.label)
		).toEqual(['단계별 설명', '세부 확장', '한계/주의점']);

		expect(
			getQuickActionsForSelection([
				{
					nodeId: 'n1',
					wholeNode: false,
					anchors: [{ id: 'a3', quote: 'const x = 1', section: 'response', elementTag: 'pre' }]
				}
			]).map((a) => a.label)
		).toEqual(['코드 설명', '개선/예외']);

		expect(
			getQuickActionsForSelection([
				{
					nodeId: 'n1',
					wholeNode: false,
					anchors: [{ id: 'a4', quote: '문장', section: 'response', elementTag: 'p' }]
				}
			]).map((a) => a.label)
		).toEqual(['자세히', '예시', '반론/한계']);

		const multi = getQuickActionsForSelection([
			{ nodeId: 'n1', wholeNode: true, anchors: [] },
			{ nodeId: 'n2', wholeNode: true, anchors: [] }
		]);
		expect(multi.map((a) => a.label)).toEqual(['병합', '비교']);
		expect(multi[0].kind).toBe('merge');
	});
});
