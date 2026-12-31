<script lang="ts">
	import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from '$lib/dag/dag';
	import { graphStore } from '$lib/state/graphStore.svelte';

	type Side = 'top' | 'bottom' | 'left' | 'right';

	interface Port {
		side: Side;
		x: number;
		y: number;
		nx: number;
		ny: number;
	}

	interface Rect {
		x: number;
		y: number;
		w: number;
		h: number;
		right: number;
		bottom: number;
		cx: number;
		cy: number;
	}

	interface ComputedCurve {
		key: string;
		edgeId: string;
		anchorId: string | null;
		fromNodeId: string;
		toNodeId: string;
		d: string;
		x1: number;
		y1: number;
		hasAnchorDot: boolean;
		isActive: boolean;
		isLineage: boolean;
		isQuoted: boolean;
	}

	function clamp(val: number, min: number, max: number): number {
		if (min > max) return (min + max) / 2;
		return Math.min(max, Math.max(min, val));
	}

	function makeRect(x: number, y: number, w: number, h: number): Rect {
		return { x, y, w, h, right: x + w, bottom: y + h, cx: x + w / 2, cy: y + h / 2 };
	}

	function pickTargetPort(srcX: number, srcY: number, from: Rect, to: Rect, spreadOffset = 0): Port {
		const sideBySideRight = to.x >= from.right + 20;
		const sideBySideLeft = to.right <= from.x - 20;
		const verticalOverlap = from.y <= to.bottom + 60 && from.bottom >= to.y - 60;
		const horizGap = sideBySideRight ? to.x - from.right : sideBySideLeft ? from.x - to.right : 0;
		const vertGap =
			to.y > from.bottom ? to.y - from.bottom : from.y > to.bottom ? from.y - to.bottom : 0;

		if (sideBySideRight && (verticalOverlap || horizGap > vertGap * 1.15)) {
			const y = clamp(srcY + spreadOffset, to.y + 36, to.bottom - 36);
			return { side: 'left', x: to.x, y, nx: -1, ny: 0 };
		}
		if (sideBySideLeft && (verticalOverlap || horizGap > vertGap * 1.15)) {
			const y = clamp(srcY + spreadOffset, to.y + 36, to.bottom - 36);
			return { side: 'right', x: to.right, y, nx: 1, ny: 0 };
		}
		if (to.bottom <= srcY - 24) {
			const x = clamp(srcX + spreadOffset, to.x + 48, to.right - 48);
			return { side: 'bottom', x, y: to.bottom, nx: 0, ny: 1 };
		}
		const x = clamp(srcX + spreadOffset, to.x + 48, to.right - 48);
		return { side: 'top', x, y: to.y, nx: 0, ny: -1 };
	}

	function pickWholeSourcePort(from: Rect, to: Rect): Port {
		const sideBySideRight = to.x >= from.right + 20;
		const sideBySideLeft = to.right <= from.x - 20;
		const verticalOverlap = from.y <= to.bottom + 60 && from.bottom >= to.y - 60;
		const horizGap = sideBySideRight ? to.x - from.right : sideBySideLeft ? from.x - to.right : 0;
		const vertGap =
			to.y > from.bottom ? to.y - from.bottom : from.y > to.bottom ? from.y - to.bottom : 0;

		if (sideBySideRight && (verticalOverlap || horizGap > vertGap * 1.15)) {
			return {
				side: 'right',
				x: from.right,
				y: clamp(to.cy, from.y + 36, from.bottom - 36),
				nx: 1,
				ny: 0
			};
		}
		if (sideBySideLeft && (verticalOverlap || horizGap > vertGap * 1.15)) {
			return {
				side: 'left',
				x: from.x,
				y: clamp(to.cy, from.y + 36, from.bottom - 36),
				nx: -1,
				ny: 0
			};
		}
		if (to.bottom <= from.y - 24) {
			return {
				side: 'top',
				x: clamp(to.cx, from.x + 48, from.right - 48),
				y: from.y,
				nx: 0,
				ny: -1
			};
		}
		return {
			side: 'bottom',
			x: clamp(to.cx, from.x + 48, from.right - 48),
			y: from.bottom,
			nx: 0,
			ny: 1
		};
	}

	function buildCurvePath(p1: Port, p2: Port): string {
		// Pull endpoint back along target outward normal so the arrowhead tip lands right on the border
		const endX = p2.x + p2.nx * 2;
		const endY = p2.y + p2.ny * 2;
		const dist = Math.hypot(endX - p1.x, endY - p1.y);
		const h1 = Math.max(48, Math.min(160, dist * 0.42));
		const h2 = Math.max(48, Math.min(160, dist * 0.42));
		const cx1 = p1.x + p1.nx * h1;
		const cy1 = p1.y + p1.ny * h1;
		const cx2 = endX + p2.nx * h2;
		const cy2 = endY + p2.ny * h2;
		return `M ${p1.x} ${p1.y} C ${cx1} ${cy1}, ${cx2} ${cy2}, ${endX} ${endY}`;
	}

	const computedCurves = $derived.by((): ComputedCurve[] => {
		const nodeMap = new Map(graphStore.activeGraph.nodes.map((n) => [n.id, n]));
		const hoveredEdgeId = graphStore.hoveredEdgeId;
		const hoveredAnchorId = graphStore.hoveredAnchorId;
		const lineageEdges = graphStore.contextLineage.edgeIds;
		const items: ComputedCurve[] = [];

		for (const edge of graphStore.activeGraph.edges) {
			const fromNode = nodeMap.get(edge.fromNodeId);
			const toNode = nodeMap.get(edge.toNodeId);
			if (!fromNode || !toNode) continue;

			const fs = graphStore.nodeSizes[fromNode.id] ?? {
				width: Math.max(fromNode.width || 0, DEFAULT_NODE_WIDTH),
				height: fromNode.collapsed ? 78 : DEFAULT_NODE_HEIGHT
			};
			const ts = graphStore.nodeSizes[toNode.id] ?? {
				width: Math.max(toNode.width || 0, DEFAULT_NODE_WIDTH),
				height: toNode.collapsed ? 78 : DEFAULT_NODE_HEIGHT
			};

			const from = makeRect(fromNode.position.x, fromNode.position.y, fs.width, fs.height);
			const to = makeRect(toNode.position.x, toNode.position.y, ts.width, ts.height);

			if (!fromNode.collapsed && edge.anchors.length > 0) {
				const count = edge.anchors.length;
				for (let i = 0; i < count; i++) {
					const anc = edge.anchors[i];
					const pos = graphStore.anchorPositions[`${fromNode.id}:${anc.id}`];
					const isActive =
						hoveredEdgeId === edge.id &&
						(!hoveredAnchorId || hoveredAnchorId === anc.id);
					const spread = (i - (count - 1) / 2) * 16;

					if (pos) {
						const exitLeft = to.cx < from.cx;
						const p1: Port = {
							side: exitLeft ? 'left' : 'right',
							x: exitLeft ? from.x : from.right,
							y: from.y + pos.midY,
							nx: exitLeft ? -1 : 1,
							ny: 0
						};
						const p2 = pickTargetPort(p1.x, p1.y, from, to, spread);

						items.push({
							key: `${edge.id}:${anc.id}`,
							edgeId: edge.id,
							anchorId: anc.id,
							fromNodeId: edge.fromNodeId,
							toNodeId: edge.toNodeId,
							d: buildCurvePath(p1, p2),
							x1: p1.x,
							y1: p1.y,
							hasAnchorDot: true,
							isActive,
							isLineage: lineageEdges.has(edge.id),
							isQuoted: true
						});
					} else {
						const p1 = pickWholeSourcePort(from, to);
						const p2 = pickTargetPort(p1.x, p1.y, from, to, spread);
						items.push({
							key: `${edge.id}:${anc.id}`,
							edgeId: edge.id,
							anchorId: anc.id,
							fromNodeId: edge.fromNodeId,
							toNodeId: edge.toNodeId,
							d: buildCurvePath(p1, p2),
							x1: p1.x,
							y1: p1.y,
							hasAnchorDot: false,
							isActive,
							isLineage: lineageEdges.has(edge.id),
							isQuoted: true
						});
					}
				}
			} else {
				const p1 = pickWholeSourcePort(from, to);
				const p2 = pickTargetPort(p1.x, p1.y, from, to, 0);
				items.push({
					key: edge.id,
					edgeId: edge.id,
					anchorId: null,
					fromNodeId: edge.fromNodeId,
					toNodeId: edge.toNodeId,
					d: buildCurvePath(p1, p2),
					x1: p1.x,
					y1: p1.y,
					hasAnchorDot: false,
					isActive: hoveredEdgeId === edge.id,
					isLineage: lineageEdges.has(edge.id),
					isQuoted: false
				});
			}
		}

		return items;
	});
</script>

<svg class="edge-layer" aria-hidden="false">
	<defs>
		<marker
			id="nl-arrow-default"
			viewBox="0 0 10 10"
			markerWidth="10"
			markerHeight="10"
			markerUnits="userSpaceOnUse"
			refX="6.5"
			refY="5"
			orient="auto"
		>
			<path d="M 1 1.5 L 8.5 5 L 1 8.5 L 2.8 5 Z" fill="#94a3b8" />
		</marker>
		<marker
			id="nl-arrow-quoted"
			viewBox="0 0 10 10"
			markerWidth="10"
			markerHeight="10"
			markerUnits="userSpaceOnUse"
			refX="6.5"
			refY="5"
			orient="auto"
		>
			<path d="M 1 1.5 L 8.5 5 L 1 8.5 L 2.8 5 Z" fill="#d97706" />
		</marker>
		<marker
			id="nl-arrow-lineage"
			viewBox="0 0 10 10"
			markerWidth="10"
			markerHeight="10"
			markerUnits="userSpaceOnUse"
			refX="6.5"
			refY="5"
			orient="auto"
		>
			<path d="M 1 1.5 L 8.5 5 L 1 8.5 L 2.8 5 Z" fill="#6366f1" />
		</marker>
		<marker
			id="nl-arrow-active"
			viewBox="0 0 10 10"
			markerWidth="11"
			markerHeight="11"
			markerUnits="userSpaceOnUse"
			refX="6.5"
			refY="5"
			orient="auto"
		>
			<path d="M 1 1.5 L 8.5 5 L 1 8.5 L 2.8 5 Z" fill="#3b5bdb" />
		</marker>
	</defs>

	{#each computedCurves as item (item.key)}
		<g
			class={[
				'edge-group',
				item.isQuoted && 'edge-quoted',
				item.isLineage && 'edge-lineage',
				item.isActive && 'edge-active'
			]}
			role="button"
			tabindex="0"
			aria-label="{item.fromNodeId}에서 {item.toNodeId}로 연결"
			onmouseenter={() => graphStore.setHoveredEdge(item.edgeId, item.anchorId)}
			onmouseleave={() => {
				if (graphStore.hoveredEdgeId === item.edgeId) graphStore.setHoveredEdge(null);
			}}
			onclick={(e) => {
				e.stopPropagation();
				graphStore.focusNode(item.fromNodeId);
			}}
			onkeydown={(e) => {
				if (e.key === 'Enter') graphStore.focusNode(item.fromNodeId);
			}}
		>
			<path d={item.d} class="edge-hit" />
			<path
				d={item.d}
				class="edge-path"
				marker-end={item.isActive
					? 'url(#nl-arrow-active)'
					: item.isLineage
						? 'url(#nl-arrow-lineage)'
						: item.isQuoted
							? 'url(#nl-arrow-quoted)'
							: 'url(#nl-arrow-default)'}
			/>
		</g>
	{/each}
</svg>

<svg class="edge-dots-layer" aria-hidden="true">
	{#each computedCurves as item (item.key)}
		{#if item.hasAnchorDot}
			<circle
				cx={item.x1}
				cy={item.y1}
				r={item.isActive ? 5 : 4}
				class={['anchor-dot', item.isActive && 'active']}
			/>
		{/if}
	{/each}
</svg>

<style>
	.edge-layer,
	.edge-dots-layer {
		position: absolute;
		top: 0;
		left: 0;
		width: 1px;
		height: 1px;
		overflow: visible;
		pointer-events: none;
	}

	.edge-layer {
		z-index: 1;
	}

	.edge-dots-layer {
		z-index: 3;
	}

	.edge-group {
		cursor: pointer;
		outline: none;
	}

	.edge-hit {
		fill: none;
		stroke: transparent;
		stroke-width: 16;
		pointer-events: stroke;
	}

	.edge-path {
		fill: none;
		stroke: #94a3b8;
		stroke-width: 1.8;
		stroke-linecap: round;
		transition:
			stroke 120ms ease,
			stroke-width 120ms ease;
		pointer-events: none;
	}

	.edge-group.edge-quoted .edge-path {
		stroke: rgba(217, 119, 6, 0.78);
	}

	.edge-group.edge-lineage .edge-path {
		stroke: rgba(99, 102, 241, 0.72);
		stroke-width: 2.2;
	}

	.edge-group.edge-active .edge-path {
		stroke: var(--accent);
		stroke-width: 2.6;
	}

	.anchor-dot {
		fill: #eab308;
		stroke: #ffffff;
		stroke-width: 1.8;
		transition:
			fill 120ms ease,
			r 120ms ease;
	}

	.anchor-dot.active {
		fill: var(--accent);
	}
</style>
