<script lang="ts">
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { standaloneStore } from '$lib/state/standaloneStore.svelte';

	const sel = $derived(graphStore.liveSelection);
	const canQuickAsk = $derived(
		standaloneStore.available && standaloneStore.hasKey && !standaloneStore.isSending
	);

	const stylePos = $derived.by(() => {
		if (!sel) return '';
		const estW = canQuickAsk ? 330 : 250;
		const x = Math.min(
			Math.max(12, sel.rect.left + sel.rect.width / 2 - estW / 2),
			window.innerWidth - estW - 12
		);
		const aboveTop = sel.rect.top - 46;
		const top = aboveTop < 12 ? sel.rect.top + sel.rect.height + 8 : aboveTop;
		return `left: ${Math.round(x)}px; top: ${Math.round(top)}px;`;
	});

	function runQuickAsk(prompt: string) {
		void standaloneStore.submitPrompt(graphStore, prompt);
		window.getSelection()?.removeAllRanges();
	}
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
		{#if canQuickAsk}
			<button
				class="pop-btn pop-primary"
				onclick={() => runQuickAsk('선택한 부분을 더 자세히 설명해줘')}
			>
				자세히
			</button>
			<button
				class="pop-btn"
				onclick={() => runQuickAsk('선택한 내용의 구체적인 예시를 들어줘')}
			>
				예시
			</button>
			<button
				class="pop-btn"
				onclick={() => runQuickAsk('선택한 주장의 반론이나 한계점을 짚어줘')}
			>
				반론
			</button>
			<span class="pop-sep" aria-hidden="true"></span>
			<button
				class="pop-btn"
				onclick={() => {
					graphStore.pinLiveSelection(false);
					window.getSelection()?.removeAllRanges();
				}}
			>
				+ Pin
			</button>
		{:else}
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
		{/if}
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
		gap: 3px;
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
		padding: 5px 9px;
		font-size: 12px;
		font-weight: 600;
		background: transparent;
		color: #e2e8f0;
		white-space: nowrap;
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

	.pop-sep {
		width: 1px;
		height: 16px;
		background: rgba(255, 255, 255, 0.2);
		margin: 0 2px;
	}

	.pop-dismiss {
		padding: 5px 8px;
		color: #94a3b8;
	}
</style>
