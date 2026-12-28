<script lang="ts">
	import { DEFAULT_NODE_WIDTH } from '$lib/dag/dag';
	import {
		applyHighlightsToElement,
		buildAnchorFromElement,
		captureSelectionInNode,
		findSelectableElement,
		indexSelectableElements,
		type HighlightSpec
	} from '$lib/html/anchors';
	import { renderMathInContainer } from '$lib/html/math';
	import { renderMarkdownIntoElement } from '$lib/markdown/render';
	import { sanitizeResponseHtml } from '$lib/html/sanitize';
	import { graphStore } from '$lib/state/graphStore.svelte';
	import type { AnchorRect, AnchorSection, DagNode } from '$lib/types/graph';

	interface Props {
		node: DagNode;
	}

	let { node }: Props = $props();

	let cardEl: HTMLElement | null = $state(null);
	let bodyEl: HTMLElement | null = $state(null);
	let hoveredEl: Element | null = null;
	let measureRaf: number | null = null;
	let dragging = $state(false);
	let dragMoved = false;
	let suppressHeaderClick = false;
	let dragOffset = { startX: 0, startY: 0, origX: 0, origY: 0 };

	const isWholeSelected = $derived(graphStore.isNodeWholeSelected(node.id));
	const hasStagedText = $derived(graphStore.hasNodeStagedText(node.id));
	const isActive = $derived(isWholeSelected || hasStagedText);
	const isFocused = $derived(graphStore.focusedNodeId === node.id);

	const incomingEdges = $derived(
		graphStore.activeGraph.edges.filter((e) => e.toNodeId === node.id)
	);
	const outgoingEdges = $derived(
		graphStore.activeGraph.edges.filter((e) => e.fromNodeId === node.id)
	);

	const isEdgeHighlighted = $derived.by(() => {
		const hid = graphStore.hoveredEdgeId;
		if (!hid) return false;
		return (
			incomingEdges.some((e) => e.id === hid) || outgoingEdges.some((e) => e.id === hid)
		);
	});

	function buildHighlights(section: AnchorSection): HighlightSpec[] {
		const list: HighlightSpec[] = [];
		const hoveredEdgeId = graphStore.hoveredEdgeId;
		const hoveredAnchorId = graphStore.hoveredAnchorId;

		for (const edge of outgoingEdges) {
			for (const anc of edge.anchors) {
				if (anc.section !== section) continue;
				const isActive =
					(hoveredAnchorId && hoveredAnchorId === anc.id) ||
					(!hoveredAnchorId && hoveredEdgeId === edge.id);
				list.push({
					id: anc.id,
					anchor: anc,
					kind: isActive ? 'active' : 'edge',
					edgeId: edge.id,
					targetNodeId: edge.toNodeId
				});
			}
		}

		for (const item of graphStore.stagedItems) {
			if (item.kind === 'text' && item.nodeId === node.id && item.anchor.section === section) {
				list.push({
					id: item.anchor.id,
					anchor: item.anchor,
					kind: 'staged'
				});
			}
		}

		return list;
	}

	const sanitizedResponse = $derived(sanitizeResponseHtml(node.responseHtml));
	const promptHighlights = $derived(buildHighlights('prompt'));
	const responseHighlights = $derived(buildHighlights('response'));

	function measureAnchors() {
		const card = cardEl;
		if (!card || node.collapsed || outgoingEdges.length === 0) {
			graphStore.reportAnchorPositions(node.id, {});
			return;
		}
		const anchors = outgoingEdges.flatMap((e) => e.anchors);
		if (anchors.length === 0) {
			graphStore.reportAnchorPositions(node.id, {});
			return;
		}

		const cardRect = card.getBoundingClientRect();
		const scale = card.offsetWidth > 0 ? cardRect.width / card.offsetWidth : 1;
		if (scale <= 0) return;

		const body = bodyEl;
		const bodyRect = body ? body.getBoundingClientRect() : null;
		const bodyTopRel = bodyRect ? (bodyRect.top - cardRect.top) / scale : 0;
		const bodyBottomRel = bodyRect ? (bodyRect.bottom - cardRect.top) / scale : card.offsetHeight;

		const taggedEls = Array.from(card.querySelectorAll('[data-anchor-ids]'));
		const rects: Record<string, AnchorRect> = {};

		for (const anc of anchors) {
			let el: Element | null = null;
			if (typeof anc.elementIndex === 'number') {
				el = card.querySelector(`[data-nl-el="${anc.elementIndex}"]`);
			}
			if (!el) {
				el =
					taggedEls.find((candidate) => {
						const ids = (candidate.getAttribute('data-anchor-ids') ?? '').split(/\s+/);
						return ids.includes(anc.id);
					}) ?? null;
			}
			if (!el) continue;

			const r = el.getBoundingClientRect();
			const left = (r.left - cardRect.left) / scale;
			const right = (r.right - cardRect.left) / scale;
			const top = (r.top - cardRect.top) / scale;
			const bottom = (r.bottom - cardRect.top) / scale;
			let midY = (top + bottom) / 2;

			if (body && body.contains(el)) {
				const minY = bodyTopRel + 10;
				const maxY = Math.max(minY, bodyBottomRel - 10);
				midY = Math.min(maxY, Math.max(minY, midY));
			}

			rects[anc.id] = {
				left: Math.round(left * 10) / 10,
				right: Math.round(right * 10) / 10,
				top: Math.round(top * 10) / 10,
				bottom: Math.round(bottom * 10) / 10,
				midY: Math.round(midY * 10) / 10
			};
		}

		graphStore.reportAnchorPositions(node.id, rects);
	}

	function scheduleMeasureAnchors() {
		if (measureRaf !== null) return;
		measureRaf = requestAnimationFrame(() => {
			measureRaf = null;
			measureAnchors();
		});
	}

	// Observe card size for exact SVG edge routing
	$effect(() => {
		const el = cardEl;
		if (!el) return;
		const report = () => {
			graphStore.reportNodeSize(node.id, el.offsetWidth, el.offsetHeight);
			scheduleMeasureAnchors();
		};
		report();
		const ro = new ResizeObserver(report);
		ro.observe(el);
		return () => {
			ro.disconnect();
			if (measureRaf !== null) {
				cancelAnimationFrame(measureRaf);
				measureRaf = null;
			}
		};
	});

	function escapeHtml(text: string): string {
		return text
			.replace(/&/g, '&amp;')
			.replace(/</g, '&lt;')
			.replace(/>/g, '&gt;')
			.replace(/"/g, '&quot;');
	}

	function handleHeaderPointerDown(e: PointerEvent) {
		e.stopPropagation();
		if ((e.target as HTMLElement).closest('button')) return;
		dragging = true;
		dragMoved = false;
		graphStore.beginNodeMove();
		dragOffset = {
			startX: e.clientX,
			startY: e.clientY,
			origX: node.position.x,
			origY: node.position.y
		};
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
	}

	function handleHeaderPointerMove(e: PointerEvent) {
		if (!dragging) return;
		if (!dragMoved && Math.hypot(e.clientX - dragOffset.startX, e.clientY - dragOffset.startY) <= 2) {
			return;
		}
		dragMoved = true;
		const zoom = graphStore.activeGraph.viewport.zoom;
		const dx = (e.clientX - dragOffset.startX) / zoom;
		const dy = (e.clientY - dragOffset.startY) / zoom;
		graphStore.moveNode(node.id, dragOffset.origX + dx, dragOffset.origY + dy);
	}

	function handleHeaderPointerUp(e: PointerEvent) {
		if (!dragging) return;
		dragging = false;
		suppressHeaderClick = dragMoved;
		graphStore.commitNodeMove(dragMoved);
		dragMoved = false;
		try {
			(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
		} catch {
			// ignore
		}
	}

	function handleHeaderClick(e: MouseEvent) {
		if ((e.target as HTMLElement).closest('button')) return;
		if (suppressHeaderClick) {
			suppressHeaderClick = false;
			return;
		}
		e.stopPropagation();
		graphStore.selectWholeNode(node.id, e.shiftKey);
	}

	function handleHeaderDblClick(e: MouseEvent) {
		if ((e.target as HTMLElement).closest('button')) return;
		e.stopPropagation();
		graphStore.focusNode(node.id, { fitReading: true, animate: true });
	}

	function handleSelectionEnd(e: Event, section: AnchorSection) {
		const container = e.currentTarget as HTMLElement;
		const sel = window.getSelection();
		if (!sel || sel.isCollapsed) return;
		const captured = captureSelectionInNode(sel, container, node.id, section);
		if (captured) {
			graphStore.setLiveSelection(captured);
		}
	}

	function handleBodyMouseMove(e: MouseEvent) {
		if (!isActive && !(e.shiftKey && graphStore.hasAnyTextSelection)) {
			if (hoveredEl) {
				hoveredEl.classList.remove('nl-el-hover');
				hoveredEl = null;
			}
			return;
		}
		const container = e.currentTarget as HTMLElement;
		const next = findSelectableElement(e.target, container);
		if (next === hoveredEl) return;
		if (hoveredEl) hoveredEl.classList.remove('nl-el-hover');
		hoveredEl = next;
		if (hoveredEl) hoveredEl.classList.add('nl-el-hover');
	}

	function handleBodyMouseLeave() {
		if (hoveredEl) {
			hoveredEl.classList.remove('nl-el-hover');
			hoveredEl = null;
		}
	}

	function handleBodyMouseDown(e: MouseEvent) {
		if (!e.shiftKey) return;
		const container = e.currentTarget as HTMLElement;
		if (findSelectableElement(e.target, container)) {
			// Prevent native browser Shift+Click text range selection
			e.preventDefault();
		}
	}

	function handleBodyClick(e: MouseEvent) {
		const sel = window.getSelection();
		if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;

		const container = e.currentTarget as HTMLElement;
		const target = e.target as HTMLElement;

		// Inactive card: first click activates & selects whole card (Shift+Click toggles multi-card selection).
		// Exception: Shift+Click when text/elements are already staged allows cross-card element selection.
		if (!isActive) {
			if (e.shiftKey && graphStore.hasAnyTextSelection) {
				const selectable = findSelectableElement(target, container);
				if (selectable) {
					e.stopPropagation();
					const anchor = buildAnchorFromElement(selectable, container, 'response');
					graphStore.selectElementAnchor(node.id, anchor, true);
					return;
				}
			}
			e.stopPropagation();
			graphStore.selectWholeNode(node.id, e.shiftKey);
			return;
		}

		// Active card: preserve clicking inline edge <mark> to jump to child node (unless Shift is held)
		const mark = target.closest('mark.nl-mark');
		if (mark && !e.shiftKey) {
			const targetId = mark.getAttribute('data-target-node-id');
			if (targetId) {
				e.stopPropagation();
				graphStore.focusNode(targetId);
				return;
			}
		}

		const selectable = findSelectableElement(target, container);
		if (!selectable) {
			e.stopPropagation();
			graphStore.selectWholeNode(node.id, e.shiftKey);
			return;
		}
		e.stopPropagation();
		const anchor = buildAnchorFromElement(selectable, container, 'response');
		graphStore.selectElementAnchor(node.id, anchor, e.shiftKey);
	}

	function handlePromptClick(e: MouseEvent) {
		const sel = window.getSelection();
		if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) return;
		e.stopPropagation();
		graphStore.selectWholeNode(node.id, e.shiftKey);
	}

	function handleMarkOver(e: MouseEvent) {
		const el = (e.target as HTMLElement).closest('mark.nl-mark, [data-edge-id]');
		if (!el) return;
		const edgeId = el.getAttribute('data-edge-id');
		if (edgeId) graphStore.setHoveredEdge(edgeId);
	}

	function handleMarkOut(e: MouseEvent) {
		const el = (e.target as HTMLElement).closest('mark.nl-mark, [data-edge-id]');
		if (!el) return;
		const edgeId = el.getAttribute('data-edge-id');
		if (edgeId && graphStore.hoveredEdgeId === edgeId) {
			graphStore.setHoveredEdge(null);
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<article
	bind:this={cardEl}
	class={[
		'node-card',
		isWholeSelected && 'selected-whole',
		hasStagedText && !isWholeSelected && 'selected-text',
		isEdgeHighlighted && 'edge-linked',
		isFocused && 'focused',
		dragging && 'dragging'
	]}
	style="left: {node.position.x}px; top: {node.position.y}px; width: {Math.max(node.width || 0, DEFAULT_NODE_WIDTH)}px;"
	data-node-id={node.id}
	onpointerdown={(e) => e.stopPropagation()}
	onmousedown={(e) => {
		if (e.shiftKey) e.preventDefault();
	}}
>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<!-- svelte-ignore a11y_click_events_have_key_events -->
	<header
		class="node-header"
		onpointerdown={handleHeaderPointerDown}
		onpointermove={handleHeaderPointerMove}
		onpointerup={handleHeaderPointerUp}
		onpointercancel={handleHeaderPointerUp}
		onclick={handleHeaderClick}
		ondblclick={handleHeaderDblClick}
	>
		<div class="header-title-row">
			<span class="node-id-badge">{node.id}</span>
			<h3 class="node-title" title={node.title}>{node.title}</h3>
		</div>

		<div class="header-actions">
			<button
				class="icon-btn"
				onclick={(e) => {
					e.stopPropagation();
					graphStore.toggleCollapseNode(node.id);
				}}
				title={node.collapsed ? '펼치기' : '접기'}
			>
				{node.collapsed ? '▸' : '▾'}
			</button>

			<button
				class="icon-btn del-btn"
				onclick={(e) => {
					e.stopPropagation();
					graphStore.deleteNode(node.id);
				}}
				title="노드 삭제"
			>
				×
			</button>
		</div>
	</header>

	{#if incomingEdges.length > 0}
		<div class="lineage-strip">
			{#each incomingEdges as edge (edge.id)}
				{#if edge.anchors.length === 0}
					<button
						class="lineage-pill"
						onmouseenter={() => graphStore.setHoveredEdge(edge.id)}
						onmouseleave={() => graphStore.setHoveredEdge(null)}
						onclick={(e) => {
							e.stopPropagation();
							graphStore.focusNode(edge.fromNodeId);
						}}
					>
						<span class="pill-arrow">←</span>
						<strong>{edge.fromNodeId}</strong>
						<span class="pill-meta">전체 노드</span>
					</button>
				{:else}
					{#each edge.anchors as anc (anc.id)}
						<button
							class="lineage-pill lineage-quote"
							onmouseenter={() => graphStore.setHoveredEdge(edge.id, anc.id)}
							onmouseleave={() => graphStore.setHoveredEdge(null)}
							onclick={(e) => {
								e.stopPropagation();
								graphStore.focusNode(edge.fromNodeId);
							}}
							title={anc.quote}
						>
							<span class="pill-arrow">←</span>
							<strong>{edge.fromNodeId}</strong>
							<span class="pill-quote">"{anc.quote.slice(0, 38)}{anc.quote.length > 38 ? '…' : ''}"</span>
						</button>
					{/each}
				{/if}
			{/each}
		</div>
	{/if}

	{#if node.collapsed}
		{#if node.summary}
			<div class="node-summary" title={node.summary}>{node.summary}</div>
		{/if}
	{:else}
		{#if node.userPrompt}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<!-- svelte-ignore a11y_click_events_have_key_events -->
			<div
				class="node-prompt"
				data-node-id={node.id}
				data-node-section="prompt"
				onpointerdown={(e) => e.stopPropagation()}
				onmouseup={(e) => handleSelectionEnd(e, 'prompt')}
				onkeyup={(e) => handleSelectionEnd(e, 'prompt')}
				onclick={handlePromptClick}
			>
				<span class="prompt-label">Q</span>
				<span
					class="prompt-text"
					{@attach (el: HTMLElement) => {
						el.innerHTML = escapeHtml(node.userPrompt);
						applyHighlightsToElement(el, promptHighlights);
						scheduleMeasureAnchors();
					}}
				></span>
			</div>
		{/if}

		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<!-- svelte-ignore a11y_click_events_have_key_events -->
		<!-- svelte-ignore a11y_mouse_events_have_key_events -->
		<div
			bind:this={bodyEl}
			class={['node-body', 'nl-html-content', isActive && 'scrollable']}
			data-node-id={node.id}
			data-node-section="response"
			onpointerdown={(e) => e.stopPropagation()}
			onmousedown={handleBodyMouseDown}
			onmouseup={(e) => handleSelectionEnd(e, 'response')}
			onkeyup={(e) => handleSelectionEnd(e, 'response')}
			onmousemove={handleBodyMouseMove}
			onmouseleave={handleBodyMouseLeave}
			onscroll={scheduleMeasureAnchors}
			onclick={handleBodyClick}
			onmouseover={handleMarkOver}
			onmouseout={handleMarkOut}
			{@attach (el: HTMLElement) => {
				hoveredEl = null;
				if (node.markdown !== undefined) {
					renderMarkdownIntoElement(el, node.markdown);
				} else {
					el.innerHTML = sanitizedResponse;
					renderMathInContainer(el);
				}
				indexSelectableElements(el);
				applyHighlightsToElement(el, responseHighlights);
				scheduleMeasureAnchors();
			}}
		></div>
	{/if}
</article>

<style>
	.node-card {
		position: absolute;
		background: var(--bg-surface);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-md);
		z-index: 2;
		transition:
			border-color 140ms ease,
			box-shadow 140ms ease;
		overflow: hidden;
	}

	.node-card.dragging {
		box-shadow: var(--shadow-lg);
		z-index: 20;
	}

	.node-card.selected-text {
		border-color: #60a5fa;
		box-shadow:
			0 0 0 2px rgba(59, 130, 246, 0.22),
			var(--shadow-md);
	}

	.node-card.selected-whole {
		border-color: var(--accent);
		box-shadow:
			0 0 0 3px rgba(59, 91, 219, 0.25),
			var(--shadow-md);
	}

	.node-card.edge-linked {
		border-color: var(--accent-border);
		box-shadow:
			0 0 0 2px rgba(59, 91, 219, 0.16),
			var(--shadow-md);
	}

	.node-card.focused {
		animation: focus-ring 1.6s ease;
	}

	@keyframes focus-ring {
		0% {
			box-shadow:
				0 0 0 6px rgba(59, 91, 219, 0.42),
				var(--shadow-lg);
		}
		100% {
			box-shadow: var(--shadow-md);
		}
	}

	.node-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 10px 12px;
		background: var(--bg-surface-muted);
		border-bottom: 1px solid var(--border-subtle);
		cursor: grab;
		user-select: none;
	}

	.node-card.dragging .node-header {
		cursor: grabbing;
	}

	.header-title-row {
		display: flex;
		align-items: center;
		gap: 7px;
		min-width: 0;
		flex: 1;
	}

	.node-id-badge {
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 700;
		padding: 2px 6px;
		border-radius: 5px;
		background: var(--accent-soft);
		color: var(--accent);
		flex-shrink: 0;
	}

	.node-title {
		margin: 0;
		font-size: 13px;
		font-weight: 650;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.header-actions {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}

	.icon-btn {
		width: 24px;
		height: 24px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--text-muted);
		font-size: 13px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}

	.icon-btn:hover {
		background: #e9edf3;
		color: var(--text-primary);
	}

	.del-btn:hover {
		background: var(--danger-soft);
		color: var(--danger);
	}

	.lineage-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
		padding: 8px 12px 0;
	}

	.lineage-pill {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		max-width: 100%;
		padding: 2px 8px;
		border-radius: var(--radius-pill);
		border: 1px solid var(--border-subtle);
		background: var(--bg-surface-muted);
		font-size: 11px;
		color: var(--text-secondary);
		transition: all 120ms ease;
	}

	.lineage-pill.lineage-quote {
		background: #fefce8;
		border-color: #fde047;
		color: #713f12;
	}

	.lineage-pill:hover {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent);
	}

	.pill-quote {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		max-width: 220px;
	}

	.node-summary {
		padding: 8px 14px 10px;
		font-size: 12.5px;
		color: var(--text-secondary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pill-meta {
		color: var(--text-muted);
	}

	.node-prompt {
		display: flex;
		align-items: flex-start;
		gap: 7px;
		margin: 10px 12px 0;
		padding: 8px 10px;
		border-radius: var(--radius-sm);
		background: var(--accent-soft);
		color: #1e2a55;
		font-size: 12.5px;
		font-weight: 500;
		user-select: text;
		cursor: text;
	}

	.prompt-label {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 800;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--accent);
		color: #fff;
		flex-shrink: 0;
		margin-top: 1px;
	}

	.prompt-text {
		line-height: 1.45;
		word-break: break-word;
	}

	.node-body {
		padding: 12px 14px 14px;
		max-height: 520px;
		overflow-y: hidden;
		user-select: text;
		cursor: text;
	}

	.node-body.scrollable {
		overflow-y: auto;
		overscroll-behavior: contain;
	}
</style>
