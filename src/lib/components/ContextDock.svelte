<script lang="ts">
	import ChatComposer from '$lib/components/ChatComposer.svelte';
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { standaloneStore } from '$lib/state/standaloneStore.svelte';

	const stagedCount = $derived(graphStore.stagedItems.length);
	const hasAnything = $derived(stagedCount > 0 || graphStore.liveSelection !== null);
</script>

{#if standaloneStore.available}
	{#if !graphStore.activeComposerNodeId && !standaloneStore.canvasComposerPos}
		<ChatComposer placement="floating" showChips={false} />
	{/if}
{:else if hasAnything}
	<aside class="context-dock" aria-label="컨텍스트 선택 바스켓">
		<div class="dock-chips">
			{#each graphStore.stagedItems as item (item.id)}
				<div class={['chip', item.kind === 'node' ? 'chip-node' : 'chip-text']}>
					<button
						class="chip-focus"
						onclick={() => graphStore.focusNode(item.nodeId)}
						title={item.kind === 'text' ? item.anchor.quote : `${item.nodeId} 전체 노드`}
					>
						<strong class="chip-id">{item.nodeId}</strong>
						{#if item.kind === 'node'}
							<span>전체 노드</span>
						{:else}
							<span class="chip-quote"
								>"{item.anchor.quote.slice(0, 32)}{item.anchor.quote.length > 32
									? '…'
									: ''}"</span
							>
						{/if}
					</button>
					<button
						class="chip-remove"
						onclick={() => graphStore.removeStagedItem(item.id)}
						aria-label="선택 제거"
					>
						×
					</button>
				</div>
			{/each}

			{#if graphStore.liveSelection}
				<div class="chip chip-live">
					<strong class="chip-id">{graphStore.liveSelection.nodeId}</strong>
					<span class="chip-quote"
						>"{graphStore.liveSelection.anchor.quote.slice(0, 28)}{graphStore.liveSelection
							.anchor.quote.length > 28
							? '…'
							: ''}"</span
					>
					<button class="chip-pin" onclick={() => graphStore.pinLiveSelection(false)}>Pin</button>
				</div>
			{/if}
		</div>

		<button
			class="clear-btn"
			onclick={() => {
				graphStore.clearSelection();
				window.getSelection()?.removeAllRanges();
			}}
		>
			Clear
		</button>
	</aside>
{/if}

<style>
	.context-dock {
		position: fixed;
		bottom: 16px;
		left: 50%;
		transform: translateX(-50%);
		max-width: min(920px, calc(100vw - 32px));
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 12px;
		background: var(--bg-elevated);
		backdrop-filter: blur(12px);
		border: 1px solid var(--accent-border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-lg);
		z-index: 35;
	}

	.dock-chips {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		flex: 1;
		min-width: 0;
		max-height: 72px;
		overflow-y: auto;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 3px 6px 3px 8px;
		border-radius: var(--radius-pill);
		font-size: 11.5px;
		border: 1px solid var(--border-subtle);
		background: var(--bg-surface);
	}

	.chip-node {
		background: var(--accent-soft);
		border-color: var(--accent-border);
		color: var(--accent);
	}

	.chip-text {
		background: #eff6ff;
		border-color: #93c5fd;
		color: #1e40af;
	}

	.chip-live {
		background: #fefce8;
		border: 1px dashed #eab308;
		color: #854d0e;
		padding-right: 4px;
	}

	.chip-focus {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		border: none;
		background: transparent;
		padding: 0;
		color: inherit;
		font-size: inherit;
	}

	.chip-id {
		font-family: var(--font-mono);
		font-size: 11px;
	}

	.chip-quote {
		max-width: 170px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.chip-remove {
		border: none;
		background: transparent;
		color: inherit;
		opacity: 0.65;
		padding: 0 3px;
		font-size: 13px;
		line-height: 1;
	}

	.chip-remove:hover {
		opacity: 1;
	}

	.chip-pin {
		border: none;
		background: #ca8a04;
		color: #fff;
		border-radius: var(--radius-pill);
		font-size: 10.5px;
		font-weight: 600;
		padding: 2px 7px;
	}

	.clear-btn {
		border: 1px solid var(--border-subtle);
		background: var(--bg-surface);
		color: var(--text-secondary);
		font-size: 11.5px;
		font-weight: 600;
		padding: 4px 8px;
		border-radius: var(--radius-sm);
		flex-shrink: 0;
	}

	.clear-btn:hover {
		color: var(--danger);
		border-color: var(--danger-border);
		background: var(--danger-soft);
	}
</style>
