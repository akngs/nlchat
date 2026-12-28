import { describe, expect, test } from 'bun:test';
import { JSDOM } from 'jsdom';
import {
	computeNewNodePosition,
	createEmptyGraph,
	DEFAULT_NODE_WIDTH,
	findIntermediateCycleNodes,
	makeId,
	wouldCreateCycle
} from '../dag/dag';
import { extractInlineLinkAnchors, findAnchorOffsetsInText } from '../html/anchors';
import { parseFrontmatter } from '../markdown/frontmatter';
import {
	compileExtendedMarkdown,
	markdownToPlainText,
	stripInlineLinkMarkupFromMarkdown
} from '../markdown/render';
import type { GraphStore } from '../state/graphStore.svelte';
import type {
	CreateNodeInput,
	DagEdge,
	DagNode,
	EffectiveSource,
	GraphDocument,
	MergeNodesInput,
	StagedSelectionItem,
	TextAnchor,
	UpdateNodeInput
} from '../types/graph';
import { createWebMcpTools } from '../webmcp/tools';

function createMockStore() {
	const { window } = new JSDOM('');
	const doc = window.document;
	const activeGraph: GraphDocument = createEmptyGraph('Test Graph');
	const stagedItems: StagedSelectionItem[] = [];
	const logs: Array<{ toolName: string; ok: boolean }> = [];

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
		stagedItems,
		liveSelection: null as { nodeId: string; anchor: TextAnchor } | null,
		logToolCall(toolName: string, _args: unknown, _result: unknown, ok: boolean) {
			logs.push({ toolName, ok });
		},
		getEffectiveSources(): EffectiveSource[] {
			const map = new Map<string, EffectiveSource>();
			const ensure = (nodeId: string) => {
				let e = map.get(nodeId);
				if (!e) {
					e = { nodeId, wholeNode: false, anchors: [] };
					map.set(nodeId, e);
				}
				return e;
			};
			for (const item of stagedItems) {
				const e = ensure(item.nodeId);
				if (item.kind === 'node') e.wholeNode = true;
				else e.anchors.push(item.anchor);
			}
			if (mock.liveSelection) {
				ensure(mock.liveSelection.nodeId).anchors.push(mock.liveSelection.anchor);
			}
			return [...map.values()];
		},
		clearSelection() {
			stagedItems.length = 0;
			mock.liveSelection = null;
		},
		focusNode(nodeId: string) {
			return activeGraph.nodes.some((n) => n.id === nodeId);
		},
		createNodeFromTool(input: CreateNodeInput) {
			const nodeMap = new Map(activeGraph.nodes.map((n) => [n.id, n]));
			const sources: EffectiveSource[] = [];
			if (input.sources && input.sources.length > 0) {
				for (const s of input.sources) {
					const parent = nodeMap.get(s.nodeId);
					if (!parent) return { ok: false, error: `부모 노드 "${s.nodeId}"를 찾을 수 없습니다.` };
					const anchors: TextAnchor[] = (s.quotes ?? []).map((q) => {
						const found = findAnchorOffsetsInText(parent.responseText, q);
						return {
							id: makeId('anc'),
							quote: q,
							startOffset: found?.start,
							endOffset: found?.end,
							section: s.section ?? 'response'
						};
					});
					sources.push({ nodeId: s.nodeId, wholeNode: Boolean(s.wholeNode), anchors });
				}
			} else if (input.useSelectedContext !== false) {
				sources.push(...mock.getEffectiveSources());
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
				position: computeNewNodePosition(activeGraph.nodes, activeGraph.edges, sources.map((s) => s.nodeId)),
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
			if (input.clearSelectionAfter !== false && (!input.sources || input.sources.length === 0)) {
				mock.clearSelection();
			}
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
			} else if (input.appendMarkdown !== undefined) {
				const p = resolveMd(`${node.markdown ?? ''}\n\n${input.appendMarkdown}`, node.title);
				node.markdown = p.markdown;
				node.responseHtml = p.responseHtml;
				node.responseText = p.responseText;
			}
			return { ok: true, node };
		},
		mergeNodesFromTool(input: MergeNodesInput) {
			const ids = [...new Set(input.sourceNodeIds ?? mock.getEffectiveSources().map((s) => s.nodeId))];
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

	return { mock, store: mock as unknown as GraphStore, logs };
}

function assertStrictObjectSchemas(schema: Record<string, unknown>, path = 'root'): void {
	if (schema.type === 'object') {
		expect(schema.additionalProperties, `${path} must set additionalProperties: false`).toBe(false);
		const props = schema.properties as Record<string, Record<string, unknown>> | undefined;
		if (props) {
			for (const [k, v] of Object.entries(props)) {
				assertStrictObjectSchemas(v, `${path}.${k}`);
			}
		}
	}
	if (schema.type === 'array' && schema.items && typeof schema.items === 'object') {
		assertStrictObjectSchemas(schema.items as Record<string, unknown>, `${path}[]`);
	}
}

describe('WebMCP tools contract (extended Markdown + frontmatter)', () => {
	test('all tools define strict OpenAI-compatible inputSchema with additionalProperties: false', () => {
		const { store } = createMockStore();
		const tools = createWebMcpTools(store);
		expect(tools.length).toBe(8);
		for (const tool of tools) {
			assertStrictObjectSchemas(tool.inputSchema, tool.name);
		}
	});

	test('single text, multi-text same node, multi-node merge, overview, detail, and update workflow', async () => {
		const { mock, store } = createMockStore();
		const tools = createWebMcpTools(store);
		const byName = new Map(tools.map((t) => [t.name, t]));

		const r1 = JSON.parse(
			await byName.get('create_node')!.execute({
				markdown: `---
title: Root
summary: Introduces Alpha and Beta.
query: Start here?
---

Concept Alpha and Concept Beta are complementary.`
			})
		);
		expect(r1.ok).toBe(true);
		expect(r1.nodeId).toBe('n1');
		expect(r1.title).toBe('Root');
		expect(r1.summary).toBe('Introduces Alpha and Beta.');

		mock.stagedItems.push(
			{
				id: 's1',
				kind: 'text',
				nodeId: 'n1',
				anchor: { id: 'a1', quote: 'Concept Alpha', section: 'response' },
				createdAt: ''
			},
			{
				id: 's2',
				kind: 'text',
				nodeId: 'n1',
				anchor: { id: 'a2', quote: 'Concept Beta', section: 'response' },
				createdAt: ''
			}
		);

		const ctx1 = JSON.parse(await byName.get('get_selected_context')!.execute({}));
		expect(ctx1.hasSelection).toBe(true);
		expect(ctx1.selectedSources[0].quotes).toHaveLength(2);

		const r2 = JSON.parse(
			await byName.get('create_node')!.execute({
				markdown: `---
title: Child from 2 quotes
summary: Compares Alpha and Beta.
query: Compare Alpha and Beta
---

Comparison result`
			})
		);
		expect(r2.ok).toBe(true);
		expect(r2.nodeId).toBe('n2');
		expect(mock.activeGraph.edges[0].anchors).toHaveLength(2);
		expect(mock.stagedItems).toHaveLength(0);

		mock.stagedItems.push({ id: 's3', kind: 'node', nodeId: 'n1', createdAt: '' });
		mock.liveSelection = {
			nodeId: 'n2',
			anchor: { id: 'a3', quote: 'Comparison result', section: 'response' }
		};

		const r3 = JSON.parse(
			await byName.get('create_node')!.execute({
				markdown: `---
title: Merged Branch
summary: Synthesizes n1 and n2.
query: Synthesize n1 and n2
---

\`\`\`mermaid
flowchart LR
  n1 --> n3
  n2 --> n3
\`\`\``
			})
		);
		expect(r3.ok).toBe(true);
		expect(r3.nodeId).toBe('n3');
		expect(r3.parentIds).toEqual(['n1', 'n2']);

		const rBad = JSON.parse(
			await byName.get('create_node')!.execute({
				markdown: '---\ntitle: Bad\n---\n\nx',
				sources: [{ nodeId: 'does_not_exist' }]
			})
		);
		expect(rBad.ok).toBe(false);

		const overview = JSON.parse(await byName.get('get_graph_overview')!.execute({}));
		expect(overview.nodeCount).toBe(3);
		expect(overview.nodes[0].summary).toBe('Introduces Alpha and Beta.');
		expect(overview.nodes[0].query).toBe('Start here?');

		const detail = JSON.parse(await byName.get('get_node_detail')!.execute({ nodeIds: ['n3', 'missing'] }));
		expect(detail.nodes).toHaveLength(1);
		expect(detail.nodes[0].markdown).toContain('title: Merged Branch');
		expect(detail.nodes[0].markdown).toContain('flowchart LR');
		expect(detail.missingIds).toEqual(['missing']);

		const upd = JSON.parse(
			await byName.get('update_node')!.execute({
				nodeId: 'n3',
				appendMarkdown: 'Appended note'
			})
		);
		expect(upd.ok).toBe(true);
		expect(mock.activeGraph.nodes[2].markdown).toContain('Appended note');
	});

	test('get_selected_context exposes outgoingLinks and merge_nodes rewires edges with data-link-to', async () => {
		const { mock, store } = createMockStore();
		const tools = createWebMcpTools(store);
		const byName = new Map(tools.map((t) => [t.name, t]));

		await byName.get('create_node')!.execute({ markdown: '---\ntitle: P\nquery: p\n---\n\nparent' });
		await byName.get('create_node')!.execute({ markdown: '---\ntitle: A\nquery: a\n---\n\nalpha', sources: [{ nodeId: 'n1' }] });
		await byName.get('create_node')!.execute({ markdown: '---\ntitle: B\nquery: b\n---\n\nbeta', sources: [{ nodeId: 'n1' }] });
		await byName.get('create_node')!.execute({
			markdown: '---\ntitle: Child\nquery: c\n---\n\nchild',
			sources: [{ nodeId: 'n2', quotes: ['alpha'] }]
		});

		const badMerge = JSON.parse(
			await byName.get('merge_nodes')!.execute({
				sourceNodeIds: ['n1', 'n4'],
				markdown: '---\ntitle: Bad\n---\n\nbad'
			})
		);
		expect(badMerge.ok).toBe(false);
		expect(badMerge.error).toContain('n2');

		mock.stagedItems.push(
			{ id: 's1', kind: 'node', nodeId: 'n2', createdAt: '' },
			{ id: 's2', kind: 'node', nodeId: 'n3', createdAt: '' }
		);
		const ctx = JSON.parse(await byName.get('get_selected_context')!.execute({}));
		const n2Ctx = ctx.selectedSources.find((s: { nodeId: string }) => s.nodeId === 'n2');
		expect(n2Ctx.outgoingLinks).toEqual([{ toNodeId: 'n4', toTitle: 'Child', quotes: ['alpha'] }]);

		const merged = JSON.parse(
			await byName.get('merge_nodes')!.execute({
				markdown: `---
title: A+B
summary: Combines alpha and beta.
query: How do A and B relate?
---

Summary combines <span data-link-to="n4">alpha core</span> and beta.`
			})
		);
		expect(merged.ok).toBe(true);
		expect(merged.mergedNodeIds).toEqual(['n2', 'n3']);
		expect(merged.incomingCount).toBe(1);
		expect(merged.outgoingCount).toBe(1);
		expect(merged.remappedTargetIds).toEqual(['n4']);

		const mergedNode = mock.activeGraph.nodes.find((n) => n.id === merged.nodeId)!;
		expect(mergedNode.userPrompt).toBe('How do A and B relate?');
		expect(mergedNode.markdown).not.toContain('data-link-to');
		expect(mergedNode.responseHtml).not.toContain('data-link-to');
		const outEdge = mock.activeGraph.edges.find((e) => e.fromNodeId === merged.nodeId && e.toNodeId === 'n4')!;
		expect(outEdge.anchors[0].quote).toBe('alpha core');
	});
});
