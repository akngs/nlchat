import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import {
	ALLOWED_MODELS,
	DEFAULT_MODEL,
	handleApiRequest
} from '../../../cloudflare/src/api';
import {
	computeNewNodePosition,
	createEmptyGraph,
	DEFAULT_NODE_WIDTH,
	findIntermediateCycleNodes,
	makeId,
	wouldCreateCycle
} from '../dag/dag';
import { extractInlineLinkAnchors } from '../html/anchors';
import { parseFrontmatter } from '../markdown/frontmatter';
import {
	compileExtendedMarkdown,
	markdownToPlainText,
	stripInlineLinkMarkupFromMarkdown
} from '../markdown/render';
import { applyStandaloneAction } from '../standalone/client';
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
	test('GET /api/health reports standalone availability based on OPENAI_API_KEY', async () => {
		const resMissing = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/health'),
			{}
		);
		expect(resMissing.status).toBe(200);
		const bodyMissing = (await resMissing.json()) as Record<string, unknown>;
		expect(bodyMissing.ok).toBe(true);
		expect(bodyMissing.standalone).toBe(false);
		expect(bodyMissing.defaultModel).toBe(DEFAULT_MODEL);
		expect(bodyMissing.models).toEqual([...ALLOWED_MODELS]);

		const resReady = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/health'),
			{ OPENAI_API_KEY: 'sk-test-secret' }
		);
		expect(resReady.status).toBe(200);
		const bodyReady = (await resReady.json()) as Record<string, unknown>;
		expect(bodyReady.standalone).toBe(true);
	});

	test('POST /api/chat validates key, message, and model', async () => {
		const noKey = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				body: JSON.stringify({ message: 'hi' })
			}),
			{}
		);
		expect(noKey.status).toBe(503);

		const emptyMsg = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				body: JSON.stringify({ message: '   ' })
			}),
			{ OPENAI_API_KEY: 'sk-test' }
		);
		expect(emptyMsg.status).toBe(400);

		const badModel = await handleApiRequest(
			new Request('https://nlchat.g15e.com/api/chat', {
				method: 'POST',
				body: JSON.stringify({ message: 'hi', model: 'not-a-model' })
			}),
			{ OPENAI_API_KEY: 'sk-test' }
		);
		expect(badModel.status).toBe(400);
	});

	test('POST /api/chat calls OpenAI Responses API and returns structured action', async () => {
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
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					message: '1+1 설명해줘',
					model: 'gpt-5.4-mini',
					selectedSources: []
				})
			}),
			{ OPENAI_API_KEY: 'sk-super-secret' },
			fakeFetch
		);

		expect(res.status).toBe(200);
		expect(capturedAuth).toBe('Bearer sk-super-secret');
		expect(capturedBody.model).toBe('gpt-5.4-mini');
		const data = (await res.json()) as Record<string, unknown>;
		expect(data.ok).toBe(true);
		expect(data.action).toBe('create_node');
		expect(String(data.markdown)).toContain('1+1=2');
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
				body: JSON.stringify({ message: 'hi' })
			}),
			{ OPENAI_API_KEY: 'sk-leak-me' },
			fakeFetch
		);

		expect(res.status).toBe(401);
		const text = await res.text();
		expect(text).not.toContain('sk-leak-me');
		expect(text).toContain('[REDACTED]');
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
});
