<script lang="ts">
	import { graphStore } from '$lib/state/graphStore.svelte';

	const sel = $derived(graphStore.liveSelection);

	const stylePos = $derived.by(() => {
		if (!sel) return '';
		const x = Math.min(Math.max(12, sel.rect.left + sel.rect.width / 2 - 125), window.innerWidth - 262);
		const aboveTop = sel.rect.top - 46;
		const top = aboveTop < 12 ? sel.rect.top + sel.rect.height + 8 : aboveTop;
		return `left: ${Math.round(x)}px; top: ${Math.round(top)}px;`;
	});
</script>

{#if sel}
	<div
		class="selection-popover"
		style={stylePos}
		onpointerdown={(e) => e.stopPropagation()}
		role="toolbar"
		aria-label="텍스트 선택 액션"
		tabindex="-1"
	>
		<button
			class="pop-btn pop-primary"
			onclick={() => {
				graphStore.pinLiveSelection(false);
				window.getSelection()?.removeAllRanges();
			}}
		>
			+ Pin Text
		</button>
		<button
			class="pop-btn"
			onclick={() => {
				graphStore.pinLiveSelection(true);
				window.getSelection()?.removeAllRanges();
			}}
		>
			Only This
		</button>
		<button
			class="pop-btn pop-dismiss"
			onclick={() => {
				graphStore.setLiveSelection(null);
				window.getSelection()?.removeAllRanges();
			}}
			aria-label="닫기"
		>
			×
		</button>
	</div>
{/if}

<style>
	.selection-popover {
		position: fixed;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px;
		background: #0f172a;
		color: #f8fafc;
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-lg);
		z-index: 60;
	}

	.pop-btn {
		border: none;
		border-radius: var(--radius-sm);
		padding: 5px 10px;
		font-size: 12px;
		font-weight: 600;
		background: transparent;
		color: #e2e8f0;
		transition: background 120ms ease;
	}

	.pop-btn:hover {
		background: rgba(255, 255, 255, 0.14);
		color: #ffffff;
	}

	.pop-primary {
		background: var(--accent);
		color: #ffffff;
	}

	.pop-primary:hover {
		background: var(--accent-hover);
	}

	.pop-dismiss {
		padding: 5px 8px;
		color: #94a3b8;
	}
</style>
