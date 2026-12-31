<script lang="ts">
	import { searchGraphNodes } from '$lib/dag/dag';
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { standaloneStore } from '$lib/state/standaloneStore.svelte';

	interface Props {
		open: boolean;
		onClose: () => void;
	}

	let { open, onClose }: Props = $props();

	let query = $state('');
	let activeIdx = $state(0);
	let inputEl = $state<HTMLInputElement | null>(null);

	const results = $derived(searchGraphNodes(graphStore.activeGraph.nodes, query, 20));

	$effect(() => {
		if (open) {
			query = '';
			activeIdx = 0;
			requestAnimationFrame(() => {
				inputEl?.focus();
				inputEl?.select();
			});
		}
	});

	$effect(() => {
		if (activeIdx >= results.length) {
			activeIdx = Math.max(0, results.length - 1);
		}
	});

	function selectNode(nodeId: string) {
		standaloneStore.closeCanvasComposer();
		graphStore.selectWholeNode(nodeId, false);
		graphStore.focusNode(nodeId, { fitReading: true, animate: true });
		onClose();
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (e.isComposing || e.keyCode === 229) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			onClose();
		} else if (e.key === 'ArrowDown') {
			e.preventDefault();
			if (results.length > 0) activeIdx = (activeIdx + 1) % results.length;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			if (results.length > 0) activeIdx = (activeIdx - 1 + results.length) % results.length;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const target = results[activeIdx];
			if (target) selectNode(target.nodeId);
		}
	}
</script>

{#if open}
	<button class="search-backdrop" aria-label="검색 닫기" onclick={onClose}></button>
	<div class="search-panel" role="dialog" aria-label="노드 검색" tabindex="-1">
		<div class="search-input-row">
			<svg
				class="search-icon"
				width="15"
				height="15"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				stroke-width="2"
				stroke-linecap="round"
				stroke-linejoin="round"
			>
				<circle cx="11" cy="11" r="8" />
				<path d="m21 21-4.3-4.3" />
			</svg>
			<input
				bind:this={inputEl}
				bind:value={query}
				type="text"
				class="search-input"
				placeholder="제목, 본문, 위키 링크, ID 검색…"
				aria-label="노드 검색어"
				onkeydown={handleKeyDown}
			/>
			<button type="button" class="search-close" onclick={onClose} aria-label="닫기">×</button>
		</div>

		{#if results.length > 0}
			<ul class="search-list" role="listbox">
				{#each results as item, i (item.nodeId)}
					<li role="option" aria-selected={i === activeIdx}>
						<button
							type="button"
							class={['search-item', i === activeIdx && 'is-active']}
							onmouseenter={() => (activeIdx = i)}
							onclick={() => selectNode(item.nodeId)}
						>
							<div class="item-head">
								<span class="item-id">{item.nodeId}</span>
								<span class="item-title">{item.title}</span>
							</div>
							{#if item.snippet}
								<div class="item-snippet">{item.snippet}</div>
							{/if}
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<div class="search-empty">일치하는 노드가 없습니다.</div>
		{/if}
	</div>
{/if}

<style>
	.search-backdrop {
		position: fixed;
		inset: 0;
		background: transparent;
		border: none;
		z-index: 69;
		cursor: default;
	}

	.search-panel {
		position: fixed;
		top: 14px;
		left: 50%;
		transform: translateX(-50%);
		width: min(460px, calc(100vw - 28px));
		background: var(--bg-surface);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-lg);
		overflow: hidden;
		z-index: 70;
	}

	.search-input-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 10px 12px;
		border-bottom: 1px solid var(--border-subtle);
	}

	.search-icon {
		color: var(--text-muted);
		flex-shrink: 0;
	}

	.search-input {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		outline: none;
		font-size: 13.5px;
		color: var(--text-primary);
	}

	.search-input::placeholder {
		color: var(--text-muted);
	}

	.search-close {
		border: none;
		background: transparent;
		color: var(--text-muted);
		font-size: 16px;
		line-height: 1;
		padding: 2px 5px;
		border-radius: var(--radius-sm);
	}

	.search-close:hover {
		background: var(--bg-surface-muted);
		color: var(--text-primary);
	}

	.search-list {
		list-style: none;
		margin: 0;
		padding: 6px;
		max-height: 340px;
		overflow-y: auto;
	}

	.search-item {
		width: 100%;
		text-align: left;
		border: none;
		background: transparent;
		padding: 8px 10px;
		border-radius: var(--radius-sm);
		display: flex;
		flex-direction: column;
		gap: 2px;
	}

	.search-item.is-active {
		background: var(--accent-soft);
	}

	.item-head {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
	}

	.item-id {
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 700;
		padding: 1px 5px;
		border-radius: 4px;
		background: var(--accent-soft);
		color: var(--accent);
		flex-shrink: 0;
	}

	.item-title {
		font-size: 13px;
		font-weight: 600;
		color: var(--text-primary);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.item-snippet {
		font-size: 12px;
		color: var(--text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.search-empty {
		padding: 18px 14px;
		text-align: center;
		font-size: 12.5px;
		color: var(--text-muted);
	}
</style>
