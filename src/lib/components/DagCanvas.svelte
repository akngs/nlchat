<script lang="ts">
	import ChatComposer from '$lib/components/ChatComposer.svelte';
	import EdgeLayer from '$lib/components/EdgeLayer.svelte';
	import NodeCard from '$lib/components/NodeCard.svelte';
	import SelectionPopover from '$lib/components/SelectionPopover.svelte';
	import { DEFAULT_NODE_HEIGHT, DEFAULT_NODE_WIDTH } from '$lib/dag/dag';
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { standaloneStore } from '$lib/state/standaloneStore.svelte';

	let stageEl: HTMLElement | null = $state(null);
	let panning = $state(false);
	let panStart = { clientX: 0, clientY: 0, vpX: 0, vpY: 0, moved: false };

	$effect(() => {
		const el = stageEl;
		if (!el) return;
		const update = () => graphStore.setViewportContainerSize(el.clientWidth, el.clientHeight);
		update();
		const ro = new ResizeObserver(update);
		ro.observe(el);
		return () => ro.disconnect();
	});

	function handlePointerDown(e: PointerEvent) {
		if (e.button !== 0 && e.button !== 1) return;
		if (
			(e.target as HTMLElement | null)?.closest(
				'.node-card, .node-composer-anchor, button, .selection-popover'
			)
		)
			return;
		graphStore.cancelViewportAnimation();
		panning = true;
		panStart = {
			clientX: e.clientX,
			clientY: e.clientY,
			vpX: graphStore.activeGraph.viewport.x,
			vpY: graphStore.activeGraph.viewport.y,
			moved: false
		};
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function handlePointerMove(e: PointerEvent) {
		if (!panning) return;
		const dx = e.clientX - panStart.clientX;
		const dy = e.clientY - panStart.clientY;
		if (Math.abs(dx) > 3 || Math.abs(dy) > 3) panStart.moved = true;
		graphStore.setViewport(
			{
				x: panStart.vpX + dx,
				y: panStart.vpY + dy,
				zoom: graphStore.activeGraph.viewport.zoom
			},
			false
		);
	}

	function handlePointerUp(e: PointerEvent) {
		if (!panning) return;
		panning = false;
		try {
			(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
		} catch {
			// ignore
		}
		if (panStart.moved) {
			graphStore.setViewport(graphStore.activeGraph.viewport, true);
		} else {
			standaloneStore.closeCanvasComposer();
			graphStore.clearSelection();
			window.getSelection()?.removeAllRanges();
		}
	}

	function handleCanvasDblClick(e: MouseEvent) {
		if (!standaloneStore.available) return;
		if (
			(e.target as HTMLElement | null)?.closest(
				'.node-card, .node-composer-anchor, button, .selection-popover, input, textarea'
			)
		) {
			return;
		}
		const rect = stageEl?.getBoundingClientRect();
		if (!rect) return;
		const vp = graphStore.activeGraph.viewport;
		const worldX = (e.clientX - rect.left - vp.x) / vp.zoom;
		const worldY = (e.clientY - rect.top - vp.y) / vp.zoom;
		graphStore.clearSelection();
		window.getSelection()?.removeAllRanges();
		standaloneStore.openCanvasComposerAt({
			x: Math.round(worldX - DEFAULT_NODE_WIDTH / 2),
			y: Math.round(worldY - 24)
		});
		requestAnimationFrame(() => {
			window.dispatchEvent(new CustomEvent('nlchat:focus-composer'));
		});
	}

	function handleWheel(e: WheelEvent) {
		const target = e.target as HTMLElement | null;
		const inScrollableBody = target?.closest('.node-body.scrollable, .composer-input');

		if (e.ctrlKey || e.metaKey) {
			e.preventDefault();
			graphStore.cancelViewportAnimation();
			const rect = stageEl?.getBoundingClientRect();
			if (!rect) return;
			const vp = graphStore.activeGraph.viewport;
			const factor = Math.exp(-e.deltaY * 0.0022);
			const nextZoom = Math.min(2, Math.max(0.25, vp.zoom * factor));
			const cursorX = e.clientX - rect.left;
			const cursorY = e.clientY - rect.top;
			const worldX = (cursorX - vp.x) / vp.zoom;
			const worldY = (cursorY - vp.y) / vp.zoom;
			graphStore.setViewport({
				x: cursorX - worldX * nextZoom,
				y: cursorY - worldY * nextZoom,
				zoom: nextZoom
			});
			return;
		}

		if (inScrollableBody) {
			const el = inScrollableBody as HTMLElement;
			const canScrollY = el.scrollHeight > el.clientHeight + 2;
			if (canScrollY) return;
		}

		e.preventDefault();
		graphStore.cancelViewportAnimation();
		const vp = graphStore.activeGraph.viewport;
		graphStore.setViewport({
			x: vp.x - e.deltaX,
			y: vp.y - e.deltaY,
			zoom: vp.zoom
		});
	}

	const bgStyle = $derived.by(() => {
		const vp = graphStore.activeGraph.viewport;
		const step = Math.max(14, 24 * vp.zoom);
		const ox = ((vp.x % step) + step) % step;
		const oy = ((vp.y % step) + step) % step;
		return `background-size: ${step}px ${step}px; background-position: ${ox}px ${oy}px;`;
	});

	const worldStyle = $derived.by(() => {
		const vp = graphStore.activeGraph.viewport;
		return `transform: translate(${vp.x}px, ${vp.y}px) scale(${vp.zoom});`;
	});

	const attachedNode = $derived.by(() => {
		if (!standaloneStore.available) return null;
		const id = graphStore.activeComposerNodeId;
		if (!id) return null;
		return graphStore.activeGraph.nodes.find((n) => n.id === id) ?? null;
	});

	const attachedStyle = $derived.by(() => {
		const node = attachedNode;
		if (!node) return '';
		const size = graphStore.nodeSizes[node.id];
		const width = size?.width ?? Math.max(node.width || 0, DEFAULT_NODE_WIDTH);
		const height = size?.height ?? (node.collapsed ? 78 : DEFAULT_NODE_HEIGHT);
		return `left: ${node.position.x}px; top: ${node.position.y + height + 12}px; width: ${width}px;`;
	});

	const canvasComposerStyle = $derived.by(() => {
		const pos = standaloneStore.canvasComposerPos;
		if (!pos) return '';
		return `left: ${pos.x}px; top: ${pos.y}px; width: ${DEFAULT_NODE_WIDTH}px;`;
	});
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<main
	bind:this={stageEl}
	class={['canvas-stage', panning && 'panning']}
	style={bgStyle}
	onpointerdown={handlePointerDown}
	onpointermove={handlePointerMove}
	onpointerup={handlePointerUp}
	onpointercancel={handlePointerUp}
	ondblclick={handleCanvasDblClick}
	onwheel={handleWheel}
>
	<div class="world" style={worldStyle}>
		<EdgeLayer />
		{#each graphStore.activeGraph.nodes as node (node.id)}
			<NodeCard {node} />
		{/each}
		{#if attachedNode}
			<div
				class="node-composer-anchor"
				style={attachedStyle}
				onpointerdown={(e) => e.stopPropagation()}
			>
				<ChatComposer placement="attached" />
			</div>
		{:else if standaloneStore.available && standaloneStore.canvasComposerPos}
			<div
				class="node-composer-anchor"
				style={canvasComposerStyle}
				onpointerdown={(e) => e.stopPropagation()}
			>
				<ChatComposer placement="attached" showChips={false} />
			</div>
		{/if}
	</div>

	<SelectionPopover />
</main>

<style>
	.canvas-stage {
		position: fixed;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		overflow: hidden;
		background-color: var(--bg-canvas);
		background-image: radial-gradient(var(--bg-dot) 1.1px, transparent 1.1px);
		cursor: grab;
		touch-action: none;
	}

	.canvas-stage.panning {
		cursor: grabbing;
	}

	.world {
		position: absolute;
		top: 0;
		left: 0;
		transform-origin: 0 0;
		will-change: transform;
	}

	.node-composer-anchor {
		position: absolute;
		z-index: 25;
	}
</style>
