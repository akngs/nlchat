import { getAncestorSummaries, getChildIds, getParentIds } from '$lib/dag/dag';
import { serializeFrontmatter } from '$lib/markdown/frontmatter';
import type { GraphStore } from '$lib/state/graphStore.svelte';
import type { CreateNodeSourceInput } from '$lib/types/graph';

export interface WebMcpToolDefinition {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	annotations?: {
		readOnlyHint?: boolean;
		untrustedContentHint?: boolean;
	};
	execute: (args: Record<string, unknown>) => Promise<string>;
}

export const CHATGPT_SYSTEM_PROMPT = `이 페이지는 NLChat(비선형 DAG 대화 UI)이며 WebMCP 도구를 제공합니다.
1. 질문마다 get_selected_context를 호출해 선택한 텍스트/요소/노드와 outgoingLinks를 확인하세요.
2. 필요 시 get_graph_overview / get_node_detail로 추가 노드를 읽으세요.
3. 답변은 create_node로 저장하고, markdown 필드에 YAML frontmatter(title, summary, query)와 확장 Markdown(Mermaid, MathJax, 인라인 SVG, [[위키 링크]] 지원)을 작성하세요.
4. 여러 노드 병합 요청이면 merge_nodes를 호출하고, frontmatter의 query는 기존 질문을 통합한 자연스러운 질문으로 쓰며, 기존 outgoingLinks에 대응하는 구절을 data-link-to="자식ID"(복수면 쉼표 구분)로 감싸 앵커를 보존하세요.
5. 채팅창에는 완료 여부와 1~2줄 요약만 남기세요.`;

function truncate(str: string, maxLen: number): string {
	if (!str || str.length <= maxLen) return str;
	return str.slice(0, maxLen) + '…';
}

function wrapTool(
	store: GraphStore,
	def: Omit<WebMcpToolDefinition, 'execute'>,
	handler: (args: Record<string, unknown>) => unknown
): WebMcpToolDefinition {
	return {
		...def,
		execute: async (args: Record<string, unknown> = {}) => {
			const start = typeof performance !== 'undefined' ? performance.now() : Date.now();
			try {
				const raw = await handler(args ?? {});
				const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - start;
				store.logToolCall(def.name, args, raw, true, elapsed);
				return JSON.stringify(raw);
			} catch (err) {
				const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - start;
				const message = err instanceof Error ? err.message : String(err);
				const payload = { ok: false, error: message };
				store.logToolCall(def.name, args, payload, false, elapsed);
				return JSON.stringify(payload);
			}
		}
	};
}

export function createWebMcpTools(store: GraphStore): WebMcpToolDefinition[] {
	const getSelectedContext = wrapTool(
		store,
		{
			name: 'get_selected_context',
			description:
				'Read selected text/elements/nodes, outgoingLinks, and ancestor summaries from the active NLChat DAG canvas. Call before answering or merging.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true }
		},
		() => {
			const sources = store.getEffectiveSources();
			const nodeMap = new Map(store.activeGraph.nodes.map((n) => [n.id, n]));
			const selectedSources = sources
				.map((src) => {
					const node = nodeMap.get(src.nodeId);
					if (!node) return null;
					return {
						nodeId: node.id,
						title: node.title,
						summary: node.summary || '',
						query: node.userPrompt,
						selectionMode:
							src.wholeNode && src.anchors.length > 0
								? 'whole_node_and_quotes'
								: src.wholeNode
									? 'whole_node'
									: 'quotes',
						quotes: src.anchors.map((a) => ({
							section: a.section,
							quote: a.quote,
							...(a.elementTag ? { elementTag: a.elementTag } : {}),
							...(a.elementTag === 'mermaid' && a.elementHtml
								? { mermaidSource: truncate(a.elementHtml, 4000) }
								: {}),
							...(a.elementTag === 'svg' && a.elementHtml
								? { svgMarkup: truncate(a.elementHtml, 4000) }
								: {})
						})),
						responseTextExcerpt: truncate(node.responseText, src.wholeNode ? 1800 : 800),
						outgoingLinks: store.activeGraph.edges
							.filter((e) => e.fromNodeId === node.id)
							.map((e) => ({
								toNodeId: e.toNodeId,
								toTitle: nodeMap.get(e.toNodeId)?.title ?? '',
								quotes: e.anchors.map((a) => a.quote)
							}))
					};
				})
				.filter((item): item is NonNullable<typeof item> => item !== null);

			const ancestorSummaries = getAncestorSummaries(
				store.activeGraph.nodes,
				store.activeGraph.edges,
				selectedSources.map((s) => s.nodeId),
				4
			);

			return {
				graphId: store.activeGraph.id,
				graphName: store.activeGraph.name,
				totalNodes: store.activeGraph.nodes.length,
				hasSelection: selectedSources.length > 0,
				selectedSources,
				ancestorSummaries,
				guidance:
					'Save your answer via create_node (or merge_nodes) with extended Markdown and YAML frontmatter (title, summary, query); Mermaid, MathJax, and inline SVG are supported.'
			};
		}
	);

	const createNode = wrapTool(
		store,
		{
			name: 'create_node',
			description:
				'Create a DAG node linked from selected parent sources. Accepts extended Markdown with YAML frontmatter (title, summary, query). Supports Mermaid, MathJax, embedded SVG, and [[wiki links]].',
			inputSchema: {
				type: 'object',
				properties: {
					markdown: {
						type: 'string',
						description:
							'Extended Markdown with YAML frontmatter (`title`, `summary`, `query`). Supports Mermaid (` ```mermaid `), MathJax, and inline SVG.'
					},
					useSelectedContext: {
						type: 'boolean',
						description: 'Link from currently selected UI context when sources is omitted (default true).'
					},
					sources: {
						type: 'array',
						description: 'Optional explicit parent sources.',
						items: {
							type: 'object',
							properties: {
								nodeId: { type: 'string', description: 'Existing parent node ID.' },
								wholeNode: { type: 'boolean', description: 'Reference the whole parent node.' },
								quotes: {
									type: 'array',
									items: { type: 'string' },
									description: 'Quoted excerpts from parent.'
								},
								section: {
									type: 'string',
									enum: ['prompt', 'response'],
									description: 'Section containing quotes.'
								}
							},
							required: ['nodeId'],
							additionalProperties: false
						}
					},
					clearSelectionAfter: {
						type: 'boolean',
						description: 'Clear UI selection after creation (default true).'
					}
				},
				required: ['markdown'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: false }
		},
		(args) => {
			const result = store.createNodeFromTool({
				markdown: String(args.markdown ?? ''),
				useSelectedContext:
					typeof args.useSelectedContext === 'boolean' ? args.useSelectedContext : true,
				sources: Array.isArray(args.sources)
					? (args.sources as CreateNodeSourceInput[])
					: undefined,
				clearSelectionAfter:
					typeof args.clearSelectionAfter === 'boolean' ? args.clearSelectionAfter : true
			});
			if (!result.ok || !result.node) {
				return { ok: false, error: result.error ?? 'Failed to create node.' };
			}
			return {
				ok: true,
				nodeId: result.node.id,
				title: result.node.title,
				summary: result.node.summary,
				parentIds: result.parentIds ?? [],
				edgeCount: result.edges?.length ?? 0,
				position: result.node.position
			};
		}
	);

	const mergeNodes = wrapTool(
		store,
		{
			name: 'merge_nodes',
			description:
				'Merge 2+ nodes into one while preserving external edges. Use YAML frontmatter (title, summary, query — synthesize a coherent standalone query) and extended Markdown (Mermaid, MathJax, SVG). Wrap passages tied to existing outgoingLinks with data-link-to="childId" (comma-separated allowed); markers are stripped into anchors.',
			inputSchema: {
				type: 'object',
				properties: {
					markdown: {
						type: 'string',
						description:
							'Extended Markdown with YAML frontmatter (`title`, `summary`, `query`). Wrap passages linked to outgoingLinks with `<span data-link-to="id">...</span>` or `<div data-link-to="id">...</div>`.'
					},
					sourceNodeIds: {
						type: 'array',
						items: { type: 'string' },
						minItems: 2,
						description: 'Optional node IDs to merge (defaults to UI selection).'
					},
					clearSelectionAfter: {
						type: 'boolean',
						description: 'Clear UI selection after merging (default true).'
					}
				},
				required: ['markdown'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: false }
		},
		(args) => {
			const res = store.mergeNodesFromTool({
				markdown: String(args.markdown ?? ''),
				sourceNodeIds: Array.isArray(args.sourceNodeIds)
					? args.sourceNodeIds.map((id) => String(id))
					: undefined,
				clearSelectionAfter:
					typeof args.clearSelectionAfter === 'boolean' ? args.clearSelectionAfter : true
			});
			if (!res.ok || !res.node) {
				return { ok: false, error: res.error ?? 'Failed to merge nodes.' };
			}
			return {
				ok: true,
				nodeId: res.node.id,
				title: res.node.title,
				summary: res.node.summary,
				mergedNodeIds: res.mergedNodeIds ?? [],
				incomingCount: res.incomingCount ?? 0,
				outgoingCount: res.outgoingCount ?? 0,
				remappedTargetIds: res.remappedTargetIds ?? []
			};
		}
	);

	const getGraphOverview = wrapTool(
		store,
		{
			name: 'get_graph_overview',
			description: 'List all nodes (id, title, summary, query, links) and edges in the active DAG.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			annotations: { readOnlyHint: true }
		},
		() => {
			const nodes = store.activeGraph.nodes.map((n) => ({
				id: n.id,
				title: n.title,
				summary: n.summary || truncate(n.responseText, 140),
				query: truncate(n.userPrompt, 140),
				parentIds: getParentIds(store.activeGraph.edges, n.id),
				childIds: getChildIds(store.activeGraph.edges, n.id),
				createdAt: n.createdAt
			}));
			const edges = store.activeGraph.edges.map((e) => ({
				id: e.id,
				fromNodeId: e.fromNodeId,
				toNodeId: e.toNodeId,
				anchorCount: e.anchors.length,
				quotes: e.anchors.map((a) => truncate(a.quote, 120))
			}));
			return {
				graphId: store.activeGraph.id,
				graphName: store.activeGraph.name,
				nodeCount: nodes.length,
				edgeCount: edges.length,
				nodes,
				edges
			};
		}
	);

	const getNodeDetail = wrapTool(
		store,
		{
			name: 'get_node_detail',
			description: 'Retrieve full markdown (with frontmatter) and links for 1 to 10 node IDs.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeIds: {
						type: 'array',
						items: { type: 'string' },
						minItems: 1,
						maxItems: 10,
						description: 'List of node IDs to inspect.'
					}
				},
				required: ['nodeIds'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: true }
		},
		(args) => {
			const ids = Array.isArray(args.nodeIds)
				? args.nodeIds.map((v) => String(v)).slice(0, 10)
				: [];
			const nodeMap = new Map(store.activeGraph.nodes.map((n) => [n.id, n]));
			const found = ids
				.map((id) => {
					const n = nodeMap.get(id);
					if (!n) return null;
					const incoming = store.activeGraph.edges
						.filter((e) => e.toNodeId === id)
						.map((e) => ({
							edgeId: e.id,
							fromNodeId: e.fromNodeId,
							quotes: e.anchors.map((a) => ({ section: a.section, quote: a.quote }))
						}));
					const outgoing = store.activeGraph.edges
						.filter((e) => e.fromNodeId === id)
						.map((e) => ({
							edgeId: e.id,
							toNodeId: e.toNodeId,
							quotes: e.anchors.map((a) => ({ section: a.section, quote: a.quote }))
						}));
					const fullMarkdown =
						n.markdown !== undefined
							? serializeFrontmatter(
									{ title: n.title, summary: n.summary, query: n.userPrompt },
									n.markdown
								)
							: undefined;
					return {
						id: n.id,
						title: n.title,
						summary: n.summary || '',
						query: n.userPrompt,
						...(fullMarkdown !== undefined ? { markdown: fullMarkdown } : { responseHtml: n.responseHtml }),
						incoming,
						outgoing
					};
				})
				.filter((item): item is NonNullable<typeof item> => item !== null);
			const missingIds = ids.filter((id) => !nodeMap.has(id));
			return { nodes: found, missingIds };
		}
	);

	const updateNode = wrapTool(
		store,
		{
			name: 'update_node',
			description: 'Replace or append extended Markdown (frontmatter optional) on an existing node.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string', description: 'Target node ID.' },
					markdown: {
						type: 'string',
						description: 'Replacement extended Markdown (supports frontmatter, Mermaid, MathJax, SVG).'
					},
					appendMarkdown: {
						type: 'string',
						description: 'Extended Markdown to append.'
					}
				},
				required: ['nodeId'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: false }
		},
		(args) => {
			const res = store.updateNode({
				nodeId: String(args.nodeId ?? ''),
				markdown: typeof args.markdown === 'string' ? args.markdown : undefined,
				appendMarkdown: typeof args.appendMarkdown === 'string' ? args.appendMarkdown : undefined
			});
			if (!res.ok || !res.node) {
				return { ok: false, error: res.error ?? 'Failed to update node.' };
			}
			return { ok: true, nodeId: res.node.id, title: res.node.title, summary: res.node.summary };
		}
	);

	const focusNode = wrapTool(
		store,
		{
			name: 'focus_node',
			description: 'Smoothly pan and zoom to center a node.',
			inputSchema: {
				type: 'object',
				properties: {
					nodeId: { type: 'string', description: 'Node ID to focus.' }
				},
				required: ['nodeId'],
				additionalProperties: false
			},
			annotations: { readOnlyHint: false }
		},
		(args) => {
			const nodeId = String(args.nodeId ?? '');
			const ok = store.focusNode(nodeId, { fitReading: true, animate: true });
			return ok ? { ok: true, nodeId } : { ok: false, error: `노드 "${nodeId}"를 찾을 수 없습니다.` };
		}
	);

	const clearSelectedContext = wrapTool(
		store,
		{
			name: 'clear_selected_context',
			description: 'Clear all selections from the Context Basket.',
			inputSchema: {
				type: 'object',
				properties: {},
				additionalProperties: false
			},
			annotations: { readOnlyHint: false }
		},
		() => {
			store.clearSelection();
			return { ok: true };
		}
	);

	return [
		getSelectedContext,
		createNode,
		mergeNodes,
		getGraphOverview,
		getNodeDetail,
		updateNode,
		focusNode,
		clearSelectedContext
	];
}
