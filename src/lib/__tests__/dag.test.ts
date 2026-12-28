import { describe, expect, test } from 'bun:test';
import {
	autoLayoutDag,
	computeNewNodePosition,
	DEFAULT_NODE_WIDTH,
	findIntermediateCycleNodes,
	getAncestorSummaries,
	getChildIds,
	getParentIds,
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
});
