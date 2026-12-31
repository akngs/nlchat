import type { DagEdge, DagNode, GraphDocument, NodePosition, NodeSize } from '$lib/types/graph';

export const DEFAULT_NODE_WIDTH = 660;
export const DEFAULT_NODE_HEIGHT = 260;
const H_GAP = 64;
const V_GAP = 96;

export function makeId(prefix: string): string {
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
		return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
	}
	return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

export function getParentIds(edges: DagEdge[], nodeId: string): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const edge of edges) {
		if (edge.toNodeId === nodeId && !seen.has(edge.fromNodeId)) {
			seen.add(edge.fromNodeId);
			result.push(edge.fromNodeId);
		}
	}
	return result;
}

export function getChildIds(edges: DagEdge[], nodeId: string): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const edge of edges) {
		if (edge.fromNodeId === nodeId && !seen.has(edge.toNodeId)) {
			seen.add(edge.toNodeId);
			result.push(edge.toNodeId);
		}
	}
	return result;
}

/**
 * Returns true if adding an edge fromNodeId -> toNodeId would introduce a cycle.
 */
export function wouldCreateCycle(edges: DagEdge[], fromNodeId: string, toNodeId: string): boolean {
	if (fromNodeId === toNodeId) return true;
	const adj = new Map<string, string[]>();
	for (const e of edges) {
		let list = adj.get(e.fromNodeId);
		if (!list) {
			list = [];
			adj.set(e.fromNodeId, list);
		}
		list.push(e.toNodeId);
	}
	const visited = new Set<string>();
	const stack = [toNodeId];
	while (stack.length > 0) {
		const cur = stack.pop()!;
		if (cur === fromNodeId) return true;
		if (visited.has(cur)) continue;
		visited.add(cur);
		const next = adj.get(cur);
		if (next) {
			for (const n of next) {
				if (!visited.has(n)) stack.push(n);
			}
		}
	}
	return false;
}

/**
 * Returns external nodes that sit strictly between nodes in `sourceNodeIds` (i.e. both reachable
 * from `sourceNodeIds` and able to reach back to `sourceNodeIds`), which would cause a cycle if
 * `sourceNodeIds` were collapsed into a single merged node.
 */
export function findIntermediateCycleNodes(edges: DagEdge[], sourceNodeIds: string[]): string[] {
	const sourceSet = new Set(sourceNodeIds);
	const outAdj = new Map<string, string[]>();
	const inAdj = new Map<string, string[]>();
	for (const e of edges) {
		let outs = outAdj.get(e.fromNodeId);
		if (!outs) {
			outs = [];
			outAdj.set(e.fromNodeId, outs);
		}
		outs.push(e.toNodeId);

		let ins = inAdj.get(e.toNodeId);
		if (!ins) {
			ins = [];
			inAdj.set(e.toNodeId, ins);
		}
		ins.push(e.fromNodeId);
	}

	const descendants = new Set<string>();
	const downStack = [...sourceSet];
	while (downStack.length > 0) {
		const cur = downStack.pop()!;
		for (const next of outAdj.get(cur) ?? []) {
			if (sourceSet.has(next) || descendants.has(next)) continue;
			descendants.add(next);
			downStack.push(next);
		}
	}

	const ancestors = new Set<string>();
	const upStack = [...sourceSet];
	while (upStack.length > 0) {
		const cur = upStack.pop()!;
		for (const prev of inAdj.get(cur) ?? []) {
			if (sourceSet.has(prev) || ancestors.has(prev)) continue;
			ancestors.add(prev);
			upStack.push(prev);
		}
	}

	const blockers: string[] = [];
	for (const id of descendants) {
		if (ancestors.has(id)) blockers.push(id);
	}
	return blockers;
}

export interface AncestorSummary {
	nodeId: string;
	title: string;
	summary: string;
	depth: number;
	userPrompt: string;
	excerpt: string;
	parentIds: string[];
}

export function getAncestorSummaries(
	nodes: DagNode[],
	edges: DagEdge[],
	startNodeIds: string[],
	maxDepth = 4
): AncestorSummary[] {
	const nodeMap = new Map(nodes.map((n) => [n.id, n]));
	const visited = new Set<string>(startNodeIds);
	const queue: Array<{ id: string; depth: number }> = [];

	for (const startId of startNodeIds) {
		for (const pid of getParentIds(edges, startId)) {
			if (!visited.has(pid)) {
				visited.add(pid);
				queue.push({ id: pid, depth: 1 });
			}
		}
	}

	const summaries: AncestorSummary[] = [];
	while (queue.length > 0) {
		const { id, depth } = queue.shift()!;
		if (depth > maxDepth) continue;
		const node = nodeMap.get(id);
		if (!node) continue;
		const parentIds = getParentIds(edges, id);
		summaries.push({
			nodeId: node.id,
			title: node.title,
			summary: node.summary || '',
			depth,
			userPrompt: node.userPrompt.slice(0, 180),
			excerpt: (node.summary || node.responseText).slice(0, 260),
			parentIds
		});
		if (depth < maxDepth) {
			for (const pid of parentIds) {
				if (!visited.has(pid)) {
					visited.add(pid);
					queue.push({ id: pid, depth: depth + 1 });
				}
			}
		}
	}
	return summaries;
}

export function getContextLineage(
	nodes: DagNode[],
	edges: DagEdge[],
	startNodeIds: string[],
	maxDepth = 4
): { ancestorNodeIds: Set<string>; edgeIds: Set<string> } {
	const nodeSet = new Set(nodes.map((n) => n.id));
	const startSet = new Set(startNodeIds.filter((id) => nodeSet.has(id)));
	const ancestorNodeIds = new Set<string>();
	const edgeIds = new Set<string>();
	if (startSet.size === 0) {
		return { ancestorNodeIds, edgeIds };
	}

	const incomingByTarget = new Map<string, DagEdge[]>();
	for (const e of edges) {
		if (!nodeSet.has(e.fromNodeId) || !nodeSet.has(e.toNodeId)) continue;
		let list = incomingByTarget.get(e.toNodeId);
		if (!list) {
			list = [];
			incomingByTarget.set(e.toNodeId, list);
		}
		list.push(e);
	}

	const depthByNode = new Map<string, number>();
	const queue: Array<{ id: string; depth: number }> = [];
	for (const id of startSet) {
		depthByNode.set(id, 0);
		queue.push({ id, depth: 0 });
	}

	while (queue.length > 0) {
		const { id, depth } = queue.shift()!;
		if (depth >= maxDepth) continue;
		for (const edge of incomingByTarget.get(id) ?? []) {
			edgeIds.add(edge.id);
			const parentId = edge.fromNodeId;
			if (!startSet.has(parentId)) {
				ancestorNodeIds.add(parentId);
			}
			if (!depthByNode.has(parentId)) {
				depthByNode.set(parentId, depth + 1);
				queue.push({ id: parentId, depth: depth + 1 });
			}
		}
	}

	return { ancestorNodeIds, edgeIds };
}

export function findNeighborNodeId(
	nodes: DagNode[],
	edges: DagEdge[],
	currentId: string,
	direction: 'up' | 'down' | 'left' | 'right'
): string | null {
	const nodeMap = new Map(nodes.map((n) => [n.id, n]));
	const current = nodeMap.get(currentId);
	if (!current) return null;

	const pickClosestX = (ids: string[]): string | null => {
		const candidates = ids
			.map((id) => nodeMap.get(id))
			.filter((n): n is DagNode => Boolean(n && n.id !== currentId));
		if (candidates.length === 0) return null;
		candidates.sort((a, b) => {
			const dx = Math.abs(a.position.x - current.position.x) - Math.abs(b.position.x - current.position.x);
			if (dx !== 0) return dx;
			return a.id.localeCompare(b.id);
		});
		return candidates[0].id;
	};

	if (direction === 'up') {
		return pickClosestX(getParentIds(edges, currentId));
	}
	if (direction === 'down') {
		return pickClosestX(getChildIds(edges, currentId));
	}

	// left / right: siblings sharing any parent, or all roots if root, else nearby same-band nodes
	const parentIds = getParentIds(edges, currentId);
	let pool: DagNode[];
	if (parentIds.length === 0) {
		pool = nodes.filter((n) => getParentIds(edges, n.id).length === 0);
	} else {
		const siblingSet = new Set<string>([currentId]);
		for (const pid of parentIds) {
			for (const cid of getChildIds(edges, pid)) {
				siblingSet.add(cid);
			}
		}
		pool = [...siblingSet].map((id) => nodeMap.get(id)).filter((n): n is DagNode => Boolean(n));
	}

	if (pool.length <= 1) {
		pool = nodes.filter((n) => Math.abs(n.position.y - current.position.y) <= 220);
	}
	if (pool.length <= 1) return null;

	pool.sort((a, b) => {
		if (a.position.x !== b.position.x) return a.position.x - b.position.x;
		if (a.position.y !== b.position.y) return a.position.y - b.position.y;
		return a.id.localeCompare(b.id);
	});

	const idx = pool.findIndex((n) => n.id === currentId);
	if (idx === -1) return null;
	if (direction === 'left') {
		return idx > 0 ? pool[idx - 1].id : null;
	}
	return idx < pool.length - 1 ? pool[idx + 1].id : null;
}

export interface SearchResultItem {
	nodeId: string;
	title: string;
	snippet: string;
}

function makeSnippet(text: string, queryLower: string, maxLen = 92): string {
	const clean = text.replace(/\s+/g, ' ').trim();
	if (!clean) return '';
	const idx = clean.toLowerCase().indexOf(queryLower);
	if (idx === -1) {
		return clean.length <= maxLen ? clean : clean.slice(0, maxLen) + '…';
	}
	const start = Math.max(0, idx - 26);
	const end = Math.min(clean.length, start + maxLen);
	const prefix = start > 0 ? '…' : '';
	const suffix = end < clean.length ? '…' : '';
	return `${prefix}${clean.slice(start, end)}${suffix}`;
}

export function searchGraphNodes(
	nodes: DagNode[],
	query: string,
	limit = 20
): SearchResultItem[] {
	const q = query.trim().toLowerCase();
	if (!q) {
		return [...nodes]
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
			.slice(0, limit)
			.map((n) => ({
				nodeId: n.id,
				title: n.title,
				snippet: (n.summary || n.responseText || n.userPrompt).replace(/\s+/g, ' ').trim().slice(0, 92)
			}));
	}

	const scored: Array<{ item: SearchResultItem; score: number; updatedAt: string }> = [];
	for (const n of nodes) {
		const idLower = n.id.toLowerCase();
		const titleLower = n.title.toLowerCase();
		const wikiLower = (n.wikiTarget ?? '').toLowerCase();
		const promptLower = n.userPrompt.toLowerCase();
		const summaryLower = (n.summary ?? '').toLowerCase();
		const bodyLower = n.responseText.toLowerCase();

		let score = 0;
		let snippet = '';
		if (idLower === q) {
			score = 100;
			snippet = n.summary || n.responseText.slice(0, 92);
		} else if (titleLower.includes(q) || wikiLower.includes(q)) {
			score = titleLower.startsWith(q) ? 90 : 80;
			snippet = n.summary || makeSnippet(n.responseText || n.userPrompt, q);
		} else if (promptLower.includes(q)) {
			score = 60;
			snippet = makeSnippet(n.userPrompt, q);
		} else if (summaryLower.includes(q)) {
			score = 50;
			snippet = makeSnippet(n.summary || '', q);
		} else if (bodyLower.includes(q)) {
			score = 30;
			snippet = makeSnippet(n.responseText, q);
		} else if (idLower.includes(q)) {
			score = 40;
			snippet = n.summary || n.responseText.slice(0, 92);
		}

		if (score > 0) {
			scored.push({
				item: { nodeId: n.id, title: n.title, snippet },
				score,
				updatedAt: n.updatedAt
			});
		}
	}

	scored.sort((a, b) => {
		if (b.score !== a.score) return b.score - a.score;
		return b.updatedAt.localeCompare(a.updatedAt);
	});
	return scored.slice(0, limit).map((s) => s.item);
}

function getSize(node: DagNode, nodeSizes?: Record<string, NodeSize>): NodeSize {
	const measured = nodeSizes?.[node.id];
	return {
		width: measured?.width || Math.max(node.width || 0, DEFAULT_NODE_WIDTH),
		height: measured?.height || (node.collapsed ? 78 : DEFAULT_NODE_HEIGHT)
	};
}

function rectsOverlap(
	a: { x: number; y: number; w: number; h: number },
	b: { x: number; y: number; w: number; h: number },
	pad = 24
): boolean {
	return (
		a.x < b.x + b.w + pad &&
		a.x + a.w + pad > b.x &&
		a.y < b.y + b.h + pad &&
		a.y + a.h + pad > b.y
	);
}

function resolveCollision(
	candidate: NodePosition,
	size: NodeSize,
	nodes: DagNode[],
	nodeSizes?: Record<string, NodeSize>
): NodePosition {
	const boxes = nodes.map((n) => {
		const s = getSize(n, nodeSizes);
		return { x: n.position.x, y: n.position.y, w: s.width, h: s.height };
	});
	let x = candidate.x;
	const y = candidate.y;
	let attempts = 0;
	while (attempts < 40) {
		const cur = { x, y, w: size.width, h: size.height };
		const hit = boxes.find((b) => rectsOverlap(cur, b, 24));
		if (!hit) break;
		x = hit.x + hit.w + H_GAP;
		attempts++;
	}
	return { x: Math.round(x), y: Math.round(y) };
}

export function computeNewNodePosition(
	nodes: DagNode[],
	edges: DagEdge[],
	parentNodeIds: string[],
	nodeSizes?: Record<string, NodeSize>
): NodePosition {
	const newSize: NodeSize = { width: DEFAULT_NODE_WIDTH, height: DEFAULT_NODE_HEIGHT };

	if (nodes.length === 0) {
		return { x: 80, y: 80 };
	}

	const nodeMap = new Map(nodes.map((n) => [n.id, n]));
	const validParents = [...new Set(parentNodeIds)]
		.map((id) => nodeMap.get(id))
		.filter((n): n is DagNode => Boolean(n));

	// 0 parents: place to the right of rightmost root
	if (validParents.length === 0) {
		const roots = nodes.filter((n) => getParentIds(edges, n.id).length === 0);
		const pool = roots.length > 0 ? roots : nodes;
		let maxRight = 80;
		let minY = 80;
		for (const n of pool) {
			const s = getSize(n, nodeSizes);
			maxRight = Math.max(maxRight, n.position.x + s.width);
			if (roots.length > 0) {
				minY = Math.min(minY, n.position.y);
			}
		}
		return resolveCollision({ x: maxRight + H_GAP, y: minY }, newSize, nodes, nodeSizes);
	}

	// 1 parent: fan out below parent among existing siblings
	if (validParents.length === 1) {
		const parent = validParents[0];
		const pSize = getSize(parent, nodeSizes);
		const targetY = parent.position.y + pSize.height + V_GAP;
		const existingChildIds = getChildIds(edges, parent.id);
		const existingChildren = existingChildIds
			.map((id) => nodeMap.get(id))
			.filter((n): n is DagNode => Boolean(n));

		let targetX: number;
		if (existingChildren.length === 0) {
			targetX = parent.position.x + (pSize.width - newSize.width) / 2;
		} else {
			let rightmost = -Infinity;
			for (const c of existingChildren) {
				const cs = getSize(c, nodeSizes);
				rightmost = Math.max(rightmost, c.position.x + cs.width);
			}
			targetX = rightmost + H_GAP;
		}
		return resolveCollision({ x: targetX, y: targetY }, newSize, nodes, nodeSizes);
	}

	// 2+ parents (merge node): center under average parent center, below lowest parent bottom
	let sumCenterX = 0;
	let maxBottomY = -Infinity;
	for (const p of validParents) {
		const ps = getSize(p, nodeSizes);
		sumCenterX += p.position.x + ps.width / 2;
		maxBottomY = Math.max(maxBottomY, p.position.y + ps.height);
	}
	const avgCenterX = sumCenterX / validParents.length;
	const candidate: NodePosition = {
		x: avgCenterX - newSize.width / 2,
		y: maxBottomY + V_GAP + 18
	};
	return resolveCollision(candidate, newSize, nodes, nodeSizes);
}

/**
 * Topological longest-path layering with barycenter ordering within each layer.
 */
export function autoLayoutDag(
	nodes: DagNode[],
	edges: DagEdge[],
	nodeSizes?: Record<string, NodeSize>
): Record<string, NodePosition> {
	if (nodes.length === 0) return {};

	const nodeMap = new Map(nodes.map((n) => [n.id, n]));
	const parentsOf = new Map<string, string[]>();
	const childrenOf = new Map<string, string[]>();
	for (const n of nodes) {
		parentsOf.set(n.id, []);
		childrenOf.set(n.id, []);
	}
	for (const e of edges) {
		if (!nodeMap.has(e.fromNodeId) || !nodeMap.has(e.toNodeId)) continue;
		const p = parentsOf.get(e.toNodeId)!;
		if (!p.includes(e.fromNodeId)) p.push(e.fromNodeId);
		const c = childrenOf.get(e.fromNodeId)!;
		if (!c.includes(e.toNodeId)) c.push(e.toNodeId);
	}

	// Longest-path layer assignment via Kahn's topological order
	const inDegree = new Map<string, number>();
	const layer = new Map<string, number>();
	for (const n of nodes) {
		const deg = parentsOf.get(n.id)!.length;
		inDegree.set(n.id, deg);
		layer.set(n.id, 0);
	}

	const queue: string[] = [];
	for (const n of nodes) {
		if ((inDegree.get(n.id) ?? 0) === 0) queue.push(n.id);
	}

	const topoOrder: string[] = [];
	while (queue.length > 0) {
		const id = queue.shift()!;
		topoOrder.push(id);
		const curLayer = layer.get(id) ?? 0;
		for (const cid of childrenOf.get(id) ?? []) {
			layer.set(cid, Math.max(layer.get(cid) ?? 0, curLayer + 1));
			const nextDeg = (inDegree.get(cid) ?? 1) - 1;
			inDegree.set(cid, nextDeg);
			if (nextDeg === 0) queue.push(cid);
		}
	}

	// Fallback if unexpected disconnected/cyclic entries existed
	for (const n of nodes) {
		if (!topoOrder.includes(n.id)) topoOrder.push(n.id);
	}

	const layers = new Map<number, DagNode[]>();
	let maxLayer = 0;
	for (const id of topoOrder) {
		const l = layer.get(id) ?? 0;
		maxLayer = Math.max(maxLayer, l);
		let bucket = layers.get(l);
		if (!bucket) {
			bucket = [];
			layers.set(l, bucket);
		}
		bucket.push(nodeMap.get(id)!);
	}

	const positions: Record<string, NodePosition> = {};
	const layerWidths = new Map<number, number>();
	const layerHeights = new Map<number, number>();

	// Sort each layer by barycenter of parents' assigned X center
	let maxTotalWidth = 0;
	for (let l = 0; l <= maxLayer; l++) {
		const bucket = layers.get(l) ?? [];
		if (l > 0) {
			bucket.sort((a, b) => {
				const avgParentX = (node: DagNode) => {
					const ps = parentsOf.get(node.id) ?? [];
					if (ps.length === 0) return node.position.x;
					let sum = 0;
					let count = 0;
					for (const pid of ps) {
						const pPos = positions[pid];
						const pNode = nodeMap.get(pid);
						if (pPos && pNode) {
							sum += pPos.x + getSize(pNode, nodeSizes).width / 2;
							count++;
						}
					}
					return count > 0 ? sum / count : node.position.x;
				};
				return avgParentX(a) - avgParentX(b);
			});
		} else {
			bucket.sort((a, b) => a.position.x - b.position.x || a.createdAt.localeCompare(b.createdAt));
		}

		let totalW = 0;
		let maxH = 0;
		for (let i = 0; i < bucket.length; i++) {
			const s = getSize(bucket[i], nodeSizes);
			totalW += s.width + (i > 0 ? H_GAP : 0);
			maxH = Math.max(maxH, s.height);
		}
		layerWidths.set(l, totalW);
		layerHeights.set(l, maxH);
		maxTotalWidth = Math.max(maxTotalWidth, totalW);

		// Temporary relative x for next layer's barycenter calculation
		let curX = 0;
		for (const node of bucket) {
			const s = getSize(node, nodeSizes);
			positions[node.id] = { x: curX, y: 0 };
			curX += s.width + H_GAP;
		}
	}

	// Center every layer horizontally around maxTotalWidth and assign final Y
	let curY = 80;
	for (let l = 0; l <= maxLayer; l++) {
		const bucket = layers.get(l) ?? [];
		const w = layerWidths.get(l) ?? 0;
		const h = layerHeights.get(l) ?? DEFAULT_NODE_HEIGHT;
		let curX = 80 + (maxTotalWidth - w) / 2;
		for (const node of bucket) {
			const s = getSize(node, nodeSizes);
			positions[node.id] = { x: Math.round(curX), y: Math.round(curY) };
			curX += s.width + H_GAP;
		}
		curY += h + V_GAP;
	}

	return positions;
}

const STARTER_MARKDOWN = `이 캔버스는 **WebMCP**를 통해 ChatGPT 앱과 실시간으로 연결되는 [[비선형 DAG 대화]] UI입니다. 응답은 [[확장 마크다운]](Mermaid · MathJax · 인라인 SVG)으로 작성되며 **OPFS**에 저장됩니다.

\`\`\`mermaid
flowchart TB
  n1["n1 · 시작 노드"] --> n2["n2 · 발췌 A"]
  n1 --> n3["n3 · 발췌 B"]
  n2 --> n4["n4 · 다중 부모 병합"]
  n3 --> n4
\`\`\`

인라인 수식 $\\mathrm{Attention}(Q,K,V) = \\mathrm{softmax}\\!\\left(\\frac{QK^{\\top}}{\\sqrt{d_k}}\\right)V$ 도 바로 렌더링됩니다.

- **단일 요소 선택**: 문단, 항목, 수식, 다이어그램을 클릭하면 바로 선택됩니다.
- **다중 선택 · 토글**: \`Shift + Click\`으로 여러 문장·요소·노드를 모아 병합하거나 분기할 수 있습니다.
- **노드 병합**: 여러 노드를 고르고 "요약해서 합쳐줘"라고 하면 기존 연결을 유지한 채 하나로 합쳐집니다.`;

const STARTER_TEXT =
	'이 캔버스는 WebMCP를 통해 ChatGPT 앱과 실시간으로 연결되는 비선형 DAG 대화 UI입니다. 응답은 확장 Markdown(Mermaid, MathJax, 인라인 SVG)으로 작성되며 OPFS에 저장됩니다. 단일 요소 선택: 문단, 항목, 수식, 다이어그램을 클릭하면 바로 선택됩니다. 다중 선택, 토글: Shift + Click으로 여러 문장, 요소, 노드를 모아 병합하거나 분기할 수 있습니다. 노드 병합: 여러 노드를 고르고 요약해서 합쳐줘라고 하면 기존 연결을 유지한 채 하나로 합쳐집니다.';

export function createStarterGraph(name = 'NLChat Workspace'): GraphDocument {
	const now = new Date().toISOString();
	return {
		version: 1,
		id: makeId('g'),
		name,
		createdAt: now,
		updatedAt: now,
		nextNodeSeq: 2,
		nodes: [
			{
				id: 'n1',
				title: '시작 가이드 · 비선형 DAG 대화',
				summary: '클릭/Shift+Click으로 분기·병합하고 확장 Markdown으로 대화합니다.',
				userPrompt: 'NLChat은 어떻게 사용하나요?',
				markdown: STARTER_MARKDOWN,
				responseHtml: '',
				responseText: STARTER_TEXT,
				createdAt: now,
				updatedAt: now,
				position: { x: 160, y: 72 },
				width: DEFAULT_NODE_WIDTH
			}
		],
		edges: [],
		viewport: { x: 120, y: 24, zoom: 1 }
	};
}

export function createEmptyGraph(name = 'Untitled Graph'): GraphDocument {
	const now = new Date().toISOString();
	return {
		version: 1,
		id: makeId('g'),
		name,
		createdAt: now,
		updatedAt: now,
		nextNodeSeq: 1,
		nodes: [],
		edges: [],
		viewport: { x: 0, y: 0, zoom: 1 }
	};
}
