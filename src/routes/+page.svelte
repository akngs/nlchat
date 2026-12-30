<script lang="ts">
	import { base } from '$app/paths';
	import ContextDock from '$lib/components/ContextDock.svelte';
	import DagCanvas from '$lib/components/DagCanvas.svelte';
	import TopBar from '$lib/components/TopBar.svelte';
	import WebMcpDrawer from '$lib/components/WebMcpDrawer.svelte';
	import { captureSelectionInNode } from '$lib/html/anchors';
	import { checkStandaloneHealth } from '$lib/standalone/client';
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { registerWebMcpTools } from '$lib/webmcp/register';
	import { createWebMcpTools } from '$lib/webmcp/tools';
	import type { AnchorSection } from '$lib/types/graph';
	import { onMount } from 'svelte';

	const tools = createWebMcpTools(graphStore);

	let standaloneAvailable = $state(false);
	let standaloneModels = $state<string[]>([]);
	let standaloneDefaultModel = $state('gpt-5.4-mini');

	onMount(() => {
		let cleanupWebMcp: (() => void) | null = null;
		let disposed = false;

		void (async () => {
			await graphStore.initFromStorage();
			if (disposed) return;

			const [res, health] = await Promise.all([
				registerWebMcpTools(tools),
				checkStandaloneHealth(base)
			]);
			if (disposed) {
				res.cleanup();
				return;
			}
			graphStore.webMcpStatus = res.status;
			graphStore.registeredToolNames = res.registered;
			cleanupWebMcp = res.cleanup;

			standaloneAvailable = health.standalone;
			standaloneModels = health.models;
			standaloneDefaultModel = health.defaultModel;
		})();

		const handleSelectionChange = () => {
			// Crucial: never wipe liveSelection while window is unfocused (user switched to ChatGPT)
			if (!document.hasFocus()) return;
			const sel = window.getSelection();
			if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
			const range = sel.getRangeAt(0);
			const anchorNode = range.commonAncestorContainer;
			const el =
				anchorNode.nodeType === 1
					? (anchorNode as HTMLElement)
					: anchorNode.parentElement;
			const container = el?.closest('[data-node-section]') as HTMLElement | null;
			if (!container) return;
			const nodeId = container.getAttribute('data-node-id');
			const section = container.getAttribute('data-node-section') as AnchorSection | null;
			if (!nodeId || (section !== 'prompt' && section !== 'response')) return;
			const captured = captureSelectionInNode(sel, container, nodeId, section);
			if (captured) graphStore.setLiveSelection(captured);
		};

		const handleKeyDown = (e: KeyboardEvent) => {
			const target = e.target as HTMLElement | null;
			if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
			if (e.key === 'Escape') {
				graphStore.clearSelection();
				window.getSelection()?.removeAllRanges();
				return;
			}
			if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
			const key = e.key.toLowerCase();
			if (key === 'z') {
				e.preventDefault();
				if (e.shiftKey) graphStore.redo();
				else graphStore.undo();
			} else if (key === 'y') {
				e.preventDefault();
				graphStore.redo();
			}
		};

		document.addEventListener('selectionchange', handleSelectionChange);
		window.addEventListener('keydown', handleKeyDown);

		return () => {
			disposed = true;
			document.removeEventListener('selectionchange', handleSelectionChange);
			window.removeEventListener('keydown', handleKeyDown);
			cleanupWebMcp?.();
		};
	});
</script>

<TopBar />
<DagCanvas />
<ContextDock
	standalone={standaloneAvailable}
	models={standaloneModels}
	defaultModel={standaloneDefaultModel}
	basePath={base}
/>

{#if graphStore.drawerOpen}
	<WebMcpDrawer {tools} />
{/if}

{#if graphStore.toasts.length > 0}
	<div class="toast-stack" aria-live="polite">
		{#each graphStore.toasts as toast (toast.id)}
			<div class="toast toast-{toast.kind}">{toast.message}</div>
		{/each}
	</div>
{/if}

<style>
	.toast-stack {
		position: fixed;
		top: 14px;
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		z-index: 80;
		pointer-events: none;
	}

	.toast {
		padding: 7px 14px;
		border-radius: var(--radius-pill);
		font-size: 12.5px;
		font-weight: 600;
		box-shadow: var(--shadow-md);
		background: #0f172a;
		color: #f8fafc;
	}

	.toast-success {
		background: #15803d;
	}

	.toast-error {
		background: #b91c1c;
	}
</style>
