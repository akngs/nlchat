import { getAncestorSummaries, getChildIds, getParentIds } from '$lib/dag/dag';
import type { GraphStore } from '$lib/state/graphStore.svelte';
import type { EffectiveSource } from '$lib/types/graph';

export interface StandaloneHealth {
	standalone: boolean;
	defaultModel: string;
	models: string[];
}

export interface ChatActionPayload {
	action: 'create_node' | 'merge_nodes' | 'update_node';
	targetNodeId: string | null;
	sourceNodeIds: string[] | null;
	markdown: string;
	note: string;
}

export interface StandaloneChatResult extends ChatActionPayload {
	ok: true;
	model: string;
}

export interface StandaloneChatRequest {
	message: string;
	model: string;
	selectedSources: Array<{
		nodeId: string;
		title: string;
		summary: string;
		query: string;
		selectionMode: 'whole_node' | 'quotes' | 'whole_node_and_quotes';
		quotes: Array<{
			section: string;
			quote: string;
			elementTag?: string;
			elementHtml?: string;
		}>;
		responseTextExcerpt: string;
		markdownExcerpt?: string;
		outgoingLinks: Array<{
			toNodeId: string;
			toTitle: string;
			quotes: string[];
		}>;
	}>;
	ancestorSummaries: Array<{
		nodeId: string;
		title: string;
		summary: string;
		query: string;
	}>;
	graphOverview: {
		nodeCount: number;
		edgeCount: number;
		nodes: Array<{
			id: string;
			title: string;
			summary: string;
			parentIds: string[];
			childIds: string[];
		}>;
	};
}

function truncate(str: string | undefined, maxLen: number): string {
	if (!str) return '';
	return str.length <= maxLen ? str : str.slice(0, maxLen) + '…';
}

export async function checkStandaloneHealth(basePath = ''): Promise<StandaloneHealth> {
	const fallback: StandaloneHealth = {
		standalone: false,
		defaultModel: 'gpt-5.4-mini',
		models: []
	};
	try {
		const res = await fetch(`${basePath}/api/health`, {
			method: 'GET',
			headers: { Accept: 'application/json' },
			cache: 'no-store'
		});
		if (!res.ok) return fallback;
		const contentType = res.headers.get('content-type') || '';
		if (!contentType.includes('application/json')) return fallback;
		const data = (await res.json()) as Partial<StandaloneHealth> & { ok?: boolean };
		if (!data?.ok || !data.standalone) return fallback;
		return {
			standalone: true,
			defaultModel:
				typeof data.defaultModel === 'string' && data.defaultModel
					? data.defaultModel
					: 'gpt-5.4-mini',
			models: Array.isArray(data.models) ? data.models.filter((m): m is string => typeof m === 'string') : []
		};
	} catch {
		return fallback;
	}
}

export function buildStandaloneChatRequest(
	store: GraphStore,
	message: string,
	model: string,
	snapshotSources: EffectiveSource[]
): StandaloneChatRequest {
	const nodeMap = new Map(store.activeGraph.nodes.map((n) => [n.id, n]));
	const selectedSources = snapshotSources
		.map((src) => {
			const node = nodeMap.get(src.nodeId);
			if (!node) return null;
			return {
				nodeId: node.id,
				title: node.title,
				summary: node.summary || '',
				query: node.userPrompt || '',
				selectionMode:
					src.wholeNode && src.anchors.length > 0
						? ('whole_node_and_quotes' as const)
						: src.wholeNode
							? ('whole_node' as const)
							: ('quotes' as const),
				quotes: src.anchors.map((a) => ({
					section: a.section,
					quote: truncate(a.quote, 2000),
					...(a.elementTag ? { elementTag: a.elementTag } : {}),
					...(a.elementHtml && (a.elementTag === 'mermaid' || a.elementTag === 'svg')
						? { elementHtml: truncate(a.elementHtml, 3000) }
						: {})
				})),
				responseTextExcerpt: truncate(node.responseText, src.wholeNode ? 2200 : 900),
				...(src.wholeNode && node.markdown
					? { markdownExcerpt: truncate(node.markdown, 5000) }
					: {}),
				outgoingLinks: store.activeGraph.edges
					.filter((e) => e.fromNodeId === node.id)
					.map((e) => ({
						toNodeId: e.toNodeId,
						toTitle: nodeMap.get(e.toNodeId)?.title ?? '',
						quotes: e.anchors.map((a) => truncate(a.quote, 400))
					}))
			};
		})
		.filter((item): item is NonNullable<typeof item> => item !== null);

	const rawAncestors = getAncestorSummaries(
		store.activeGraph.nodes,
		store.activeGraph.edges,
		selectedSources.map((s) => s.nodeId),
		4
	);

	const ancestorSummaries = rawAncestors.map((a) => ({
		nodeId: a.nodeId,
		title: a.title,
		summary: truncate(a.summary, 280),
		query: truncate(a.userPrompt, 280)
	}));

	const graphOverview = {
		nodeCount: store.activeGraph.nodes.length,
		edgeCount: store.activeGraph.edges.length,
		nodes: store.activeGraph.nodes.slice(-30).map((n) => ({
			id: n.id,
			title: n.title,
			summary: truncate(n.summary || n.responseText, 140),
			parentIds: getParentIds(store.activeGraph.edges, n.id),
			childIds: getChildIds(store.activeGraph.edges, n.id)
		}))
	};

	return {
		message,
		model,
		selectedSources,
		ancestorSummaries,
		graphOverview
	};
}

export async function sendStandaloneChat(
	payload: StandaloneChatRequest,
	signal?: AbortSignal,
	basePath = ''
): Promise<StandaloneChatResult> {
	const res = await fetch(`${basePath}/api/chat`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Accept: 'application/json'
		},
		body: JSON.stringify(payload),
		signal
	});

	let data: Record<string, unknown> | null = null;
	try {
		data = (await res.json()) as Record<string, unknown>;
	} catch {
		// Fall through to generic error
	}

	if (!res.ok || !data?.ok) {
		const errMsg =
			typeof data?.error === 'string' && data.error.trim()
				? data.error
				: `요청 실패 (HTTP ${res.status})`;
		throw new Error(errMsg);
	}

	return data as unknown as StandaloneChatResult;
}

export function applyStandaloneAction(
	store: GraphStore,
	action: ChatActionPayload,
	snapshotSources: EffectiveSource[]
): { ok: boolean; nodeId?: string; error?: string; actionUsed: ChatActionPayload['action'] } {
	const existingIds = new Set(store.activeGraph.nodes.map((n) => n.id));

	if (action.action === 'merge_nodes') {
		const candidateIds =
			action.sourceNodeIds && action.sourceNodeIds.length > 0
				? action.sourceNodeIds
				: snapshotSources.map((s) => s.nodeId);
		const validUnique = [...new Set(candidateIds.filter((id) => existingIds.has(id)))];
		if (validUnique.length >= 2) {
			const res = store.mergeNodesFromTool({
				markdown: action.markdown,
				sourceNodeIds: validUnique,
				clearSelectionAfter: true
			});
			if (res.ok && res.node) {
				return { ok: true, nodeId: res.node.id, actionUsed: 'merge_nodes' };
			}
			return { ok: false, error: res.error, actionUsed: 'merge_nodes' };
		}
		// Fallback to create_node if fewer than 2 valid nodes remain
	}

	if (action.action === 'update_node' && action.targetNodeId && existingIds.has(action.targetNodeId)) {
		const res = store.updateNode({
			nodeId: action.targetNodeId,
			markdown: action.markdown
		});
		if (res.ok && res.node) {
			store.focusNode(res.node.id, { fitReading: true, animate: true });
			store.clearSelection();
			return { ok: true, nodeId: res.node.id, actionUsed: 'update_node' };
		}
		return { ok: false, error: res.error, actionUsed: 'update_node' };
	}

	const res = store.createNodeFromTool({
		markdown: action.markdown,
		effectiveSources: snapshotSources.length > 0 ? snapshotSources : undefined,
		useSelectedContext: false,
		clearSelectionAfter: true
	});
	if (res.ok && res.node) {
		return { ok: true, nodeId: res.node.id, actionUsed: 'create_node' };
	}
	return { ok: false, error: res.error, actionUsed: 'create_node' };
}
