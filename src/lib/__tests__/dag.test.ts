import { describe, expect, test } from 'bun:test';
import {
	autoLayoutDag,
	computeNewNodePosition,
	DEFAULT_NODE_WIDTH,
	findIntermediateCycleNodes,
	findNeighborNodeId,
	getAncestorSummaries,
	getChildIds,
	getContextLineage,
	getParentIds,
	searchGraphNodes,
	wouldCreateCycle
} from '../dag/dag';
import type { DagEdge, DagNode } from '../types/graph';

function makeNode(id: string, x = 0, y = 0, title = id): DagNode {
	return {
		id,
		title,
		summary: `Summary for ${id}`,
		userPrompt: `Q for ${id}`,
		responseHtml: `<p>Response for ${id}</p>`,
		responseText: `Response for ${id}`,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z',
		position: { x, y },
		width: DEFAULT_NODE_WIDTH
	};
}

function makeEdge(id: string, fromNodeId: string, toNodeId: string): DagEdge {
	return {
		id,
		fromNodeId,
		toNodeId,
		anchors: [],
		createdAt: '2026-01-01T00:00:00.000Z'
	};
}

describe('DAG helpers', () => {
	test('wouldCreateCycle detects self-loops and transitive cycles', () => {
		const edges = [makeEdge('e1', 'n1', 'n2'), makeEdge('e2', 'n2', 'n3')];
		expect(wouldCreateCycle(edges, 'n1', 'n1')).toBe(true);
		expect(wouldCreateCycle(edges, 'n3', 'n1')).toBe(true);
		expect(wouldCreateCycle(edges, 'n2', 'n1')).toBe(true);
		// Diamond merge is valid (no cycle)
		expect(wouldCreateCycle(edges, 'n1', 'n3')).toBe(false);
		expect(wouldCreateCycle(edges, 'n3', 'n4')).toBe(false);
	});

	test('getParentIds and getChildIds return unique neighbors', () => {
		const edges = [
			makeEdge('e1', 'n1', 'n3'),
			makeEdge('e2', 'n2', 'n3'),
			makeEdge('e3', 'n1', 'n4')
		];
		expect(getParentIds(edges, 'n3')).toEqual(['n1', 'n2']);
		expect(getChildIds(edges, 'n1')).toEqual(['n3', 'n4']);
	});

	test('getAncestorSummaries performs bounded upward BFS', () => {
		const nodes = [makeNode('n1'), makeNode('n2'), makeNode('n3'), makeNode('n4')];
		const edges = [
			makeEdge('e1', 'n1', 'n2'),
			makeEdge('e2', 'n2', 'n3'),
			makeEdge('e3', 'n3', 'n4')
		];
		const summaries = getAncestorSummaries(nodes, edges, ['n4'], 2);
		expect(summaries.map((s) => s.nodeId)).toEqual(['n3', 'n2']);
	});

	test('computeNewNodePosition places root, sibling fan-out, and merge node without overlap', () => {
		const n1 = makeNode('n1', 100, 80);
		const rootPos = computeNewNodePosition([], [], []);
		expect(rootPos).toEqual({ x: 80, y: 80 });

		const firstChildPos = computeNewNodePosition([n1], [], ['n1']);
		expect(firstChildPos.y).toBeGreaterThan(n1.position.y + 260);

		const n2 = makeNode('n2', firstChildPos.x, firstChildPos.y);
		const secondChildPos = computeNewNodePosition([n1, n2], [makeEdge('e1', 'n1', 'n2')], ['n1']);
		expect(secondChildPos.x).toBeGreaterThan(n2.position.x + 400);

		const n3 = makeNode('n3', secondChildPos.x, secondChildPos.y);
		const mergePos = computeNewNodePosition(
			[n1, n2, n3],
			[makeEdge('e1', 'n1', 'n2'), makeEdge('e2', 'n1', 'n3')],
			['n2', 'n3']
		);
		expect(mergePos.y).toBeGreaterThan(Math.max(n2.position.y, n3.position.y) + 260);
		const parentCenterAvg =
			(n2.position.x + DEFAULT_NODE_WIDTH / 2 + n3.position.x + DEFAULT_NODE_WIDTH / 2) / 2;
		expect(Math.abs(mergePos.x + DEFAULT_NODE_WIDTH / 2 - parentCenterAvg)).toBeLessThan(10);
	});

	test('autoLayoutDag orders diamond DAG into strict top-down layers', () => {
		const nodes = [makeNode('n1'), makeNode('n2'), makeNode('n3'), makeNode('n4')];
		const edges = [
			makeEdge('e1', 'n1', 'n2'),
			makeEdge('e2', 'n1', 'n3'),
			makeEdge('e3', 'n2', 'n4'),
			makeEdge('e4', 'n3', 'n4')
		];
		const pos = autoLayoutDag(nodes, edges);
		expect(pos.n1.y).toBeLessThan(pos.n2.y);
		expect(pos.n2.y).toBe(pos.n3.y);
		expect(pos.n2.y).toBeLessThan(pos.n4.y);
		expect(Math.abs(pos.n2.x - pos.n3.x)).toBeGreaterThan(400);
	});

	test('findIntermediateCycleNodes detects nodes strictly between merge candidates', () => {
		const chainEdges = [makeEdge('e1', 'n1', 'n2'), makeEdge('e2', 'n2', 'n3')];
		expect(findIntermediateCycleNodes(chainEdges, ['n1', 'n3'])).toEqual(['n2']);
		expect(findIntermediateCycleNodes(chainEdges, ['n1', 'n2', 'n3'])).toEqual([]);
		expect(findIntermediateCycleNodes(chainEdges, ['n1', 'n2'])).toEqual([]);

		const diamondEdges = [
			makeEdge('e1', 'n1', 'n2'),
			makeEdge('e2', 'n1', 'n3'),
			makeEdge('e3', 'n2', 'n4'),
			makeEdge('e4', 'n3', 'n4')
		];
		expect(findIntermediateCycleNodes(diamondEdges, ['n2', 'n3'])).toEqual([]);
		expect(findIntermediateCycleNodes(diamondEdges, ['n1', 'n4']).sort()).toEqual(['n2', 'n3']);
	});

	test('getContextLineage returns ancestor nodes and upward edges across diamond merges', () => {
		const nodes = [makeNode('n1'), makeNode('n2'), makeNode('n3'), makeNode('n4'), makeNode('n5')];
		const edges = [
			makeEdge('e1', 'n1', 'n2'),
			makeEdge('e2', 'n1', 'n3'),
			makeEdge('e3', 'n2', 'n4'),
			makeEdge('e4', 'n3', 'n4'),
			makeEdge('e5', 'n4', 'n5')
		];
		const lineage = getContextLineage(nodes, edges, ['n4'], 4);
		expect([...lineage.ancestorNodeIds].sort()).toEqual(['n1', 'n2', 'n3']);
		expect([...lineage.edgeIds].sort()).toEqual(['e1', 'e2', 'e3', 'e4']);
		expect(lineage.ancestorNodeIds.has('n4')).toBe(false);
		expect(lineage.ancestorNodeIds.has('n5')).toBe(false);
	});

	test('findNeighborNodeId navigates parents, children, siblings, and roots', () => {
		const nodes = [
			makeNode('r1', 0, 0),
			makeNode('r2', 800, 0),
			makeNode('c1', 0, 400),
			makeNode('c2', 700, 400),
			makeNode('g1', 680, 800)
		];
		const edges = [
			makeEdge('e1', 'r1', 'c1'),
			makeEdge('e2', 'r1', 'c2'),
			makeEdge('e3', 'c2', 'g1')
		];
		expect(findNeighborNodeId(nodes, edges, 'r1', 'right')).toBe('r2');
		expect(findNeighborNodeId(nodes, edges, 'r2', 'left')).toBe('r1');
		expect(findNeighborNodeId(nodes, edges, 'r1', 'down')).toBe('c1');
		expect(findNeighborNodeId(nodes, edges, 'c1', 'right')).toBe('c2');
		expect(findNeighborNodeId(nodes, edges, 'c2', 'left')).toBe('c1');
		expect(findNeighborNodeId(nodes, edges, 'c2', 'up')).toBe('r1');
		expect(findNeighborNodeId(nodes, edges, 'c2', 'down')).toBe('g1');
		expect(findNeighborNodeId(nodes, edges, 'g1', 'up')).toBe('c2');
	});

	test('searchGraphNodes ranks title matches above body matches and creates snippets', () => {
		const nodes = [
			{
				...makeNode('n1', 0, 0, '일반 노트'),
				responseText: '여기서 Transformer 구조를 잠깐 언급합니다.',
				updatedAt: '2026-01-01T00:00:00.000Z'
			},
			{
				...makeNode('n2', 0, 0, 'Transformer 아키텍처'),
				responseText: '어텐션 기반 모델',
				updatedAt: '2026-01-02T00:00:00.000Z'
			}
		];
		const emptyRes = searchGraphNodes(nodes, '');
		expect(emptyRes.map((r) => r.nodeId)).toEqual(['n2', 'n1']);

		const qRes = searchGraphNodes(nodes, 'transformer');
		expect(qRes.map((r) => r.nodeId)).toEqual(['n2', 'n1']);
		expect(qRes[1].snippet).toContain('Transformer');
	});
});
