<script lang="ts">
	import { getQuickActionsForSelection } from '$lib/standalone/quickActions';
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { standaloneStore } from '$lib/state/standaloneStore.svelte';
	import { onMount } from 'svelte';

	interface Props {
		placement?: 'attached' | 'floating';
		showChips?: boolean;
	}

	let { placement = 'floating', showChips = true }: Props = $props();

	let textareaEl = $state<HTMLTextAreaElement | null>(null);
	let keyInputEl = $state<HTMLInputElement | null>(null);
	let keyDraft = $state('');

	onMount(() => {
		const handleFocusRequest = () => {
			if (!standaloneStore.hasKey || standaloneStore.editingKey) {
				keyInputEl?.focus();
			} else {
				textareaEl?.focus();
			}
		};
		window.addEventListener('nlchat:focus-composer', handleFocusRequest);
		return () => window.removeEventListener('nlchat:focus-composer', handleFocusRequest);
	});

	const showKeyForm = $derived(!standaloneStore.hasKey || standaloneStore.editingKey);
	const hasAnything = $derived(
		graphStore.stagedItems.length > 0 || graphStore.liveSelection !== null
	);
	const selectedNodeCount = $derived(
		new Set([
			...graphStore.stagedItems.map((i) => i.nodeId),
			...(graphStore.liveSelection ? [graphStore.liveSelection.nodeId] : [])
		]).size
	);
	const quickActions = $derived.by(() => {
		// Touch reactive selection fields explicitly
		void graphStore.stagedItems;
		void graphStore.liveSelection;
		return getQuickActionsForSelection(graphStore.getEffectiveSources());
	});
	const placeholderText = $derived(
		selectedNodeCount >= 2
			? '선택한 항목으로 질문하거나 병합 요청…'
			: hasAnything
				? '선택한 내용에서 이어서 질문…'
				: '질문을 입력하세요…'
	);

	function resizeTextarea() {
		if (!textareaEl) return;
		textareaEl.style.height = 'auto';
		textareaEl.style.height = `${Math.min(130, textareaEl.scrollHeight)}px`;
	}

	$effect(() => {
		const _draft = standaloneStore.draft;
		if (textareaEl && !_draft) {
			textareaEl.style.height = 'auto';
		} else if (textareaEl) {
			resizeTextarea();
		}
	});

	function handleKeyDown(e: KeyboardEvent) {
		if (e.isComposing || e.keyCode === 229) return;
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			void submitMessage();
		} else if (e.key === 'Escape' && !standaloneStore.draft.trim()) {
			if (standaloneStore.canvasComposerPos) {
				standaloneStore.closeCanvasComposer();
			}
			textareaEl?.blur();
		}
	}

	async function submitMessage() {
		if (standaloneStore.isSending || !standaloneStore.draft.trim()) return;
		await standaloneStore.submit(graphStore);
		requestAnimationFrame(resizeTextarea);
	}

	async function submitApiKey() {
		if (standaloneStore.savingKey || !keyDraft.trim()) return;
		const ok = await standaloneStore.saveApiKey(keyDraft, graphStore);
		if (ok) {
			keyDraft = '';
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<aside
	class={['chat-composer', placement === 'attached' ? 'is-attached' : 'is-floating']}
	aria-label={placement === 'attached' ? '선택한 노트 아래 대화 입력' : '대화 입력'}
	onpointerdown={(e) => e.stopPropagation()}
	onmousedown={(e) => e.stopPropagation()}
>
	{#if showChips && hasAnything}
		<div class="dock-top">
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
						<button class="chip-pin" onclick={() => graphStore.pinLiveSelection(false)}
							>Pin</button
						>
					</div>
				{/if}
			</div>

			<div class="dock-top-actions">
				{#if standaloneStore.hasKey && !standaloneStore.editingKey && !standaloneStore.isSending}
					{#each quickActions as qa (qa.id)}
						<button
							type="button"
							class={qa.kind === 'merge' ? 'merge-btn' : 'quick-btn'}
							onclick={() => void standaloneStore.submitPrompt(graphStore, qa.prompt)}
							title={qa.prompt}
						>
							{qa.label}
						</button>
					{/each}
				{/if}
				<button
					class="clear-btn"
					onclick={() => {
						graphStore.clearSelection();
						window.getSelection()?.removeAllRanges();
					}}
				>
					Clear
				</button>
			</div>
		</div>
	{/if}

	{#if showKeyForm}
		<form
			class="key-row"
			onsubmit={(e) => {
				e.preventDefault();
				void submitApiKey();
			}}
		>
			<input
				bind:this={keyInputEl}
				type="password"
				bind:value={keyDraft}
				class="key-input"
				placeholder={standaloneStore.hasKey && standaloneStore.keyHint
					? `새 API 키 입력 (현재 ${standaloneStore.keyHint})`
					: 'OpenAI API Key 입력 (sk-…)'}
				autocomplete="off"
				spellcheck="false"
				disabled={standaloneStore.savingKey}
				aria-label="OpenAI API 키"
			/>
			<div class="key-actions">
				<button
					type="submit"
					class="key-save-btn"
					disabled={!keyDraft.trim() || standaloneStore.savingKey}
				>
					저장
				</button>
				{#if standaloneStore.hasKey}
					<button
						type="button"
						class="key-sub-btn key-del-btn"
						disabled={standaloneStore.savingKey}
						onclick={async () => {
							await standaloneStore.clearApiKey(graphStore);
							keyDraft = '';
						}}
					>
						삭제
					</button>
					<button
						type="button"
						class="key-sub-btn"
						disabled={standaloneStore.savingKey}
						onclick={() => {
							standaloneStore.editingKey = false;
							keyDraft = '';
						}}
					>
						취소
					</button>
				{/if}
			</div>
		</form>
	{:else}
		<form
			class="composer-row"
			onsubmit={(e) => {
				e.preventDefault();
				void submitMessage();
			}}
		>
			<textarea
				bind:this={textareaEl}
				bind:value={standaloneStore.draft}
				class="composer-input"
				rows="1"
				placeholder={placeholderText}
				disabled={standaloneStore.isSending}
				oninput={resizeTextarea}
				onkeydown={handleKeyDown}
				aria-label="질문 입력"
			></textarea>

			<div class="composer-controls">
				<button
					type="button"
					class="key-icon-btn"
					onclick={() => (standaloneStore.editingKey = true)}
					title={standaloneStore.keyHint
						? `API 키 변경 (${standaloneStore.keyHint})`
						: 'API 키 설정'}
					aria-label="API 키 설정"
				>
					<svg
						width="14"
						height="14"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
					>
						<circle cx="7.5" cy="15.5" r="4.5" />
						<path d="M10.7 12.3 21 2" />
						<path d="M17 6l3 3" />
						<path d="M14 9l2 2" />
					</svg>
				</button>

				<select
					class="meta-select"
					value={standaloneStore.selectedModel}
					onchange={(e) => standaloneStore.setModel((e.currentTarget as HTMLSelectElement).value)}
					disabled={standaloneStore.isSending}
					aria-label="모델 선택"
					title="모델 선택"
				>
					{#each standaloneStore.models as modelId (modelId)}
						<option value={modelId}>{modelId}</option>
					{/each}
				</select>

				<select
					class="meta-select effort-select"
					value={standaloneStore.selectedEffort}
					onchange={(e) => standaloneStore.setEffort((e.currentTarget as HTMLSelectElement).value)}
					disabled={standaloneStore.isSending}
					aria-label="추론 강도"
					title="Reasoning effort"
				>
					{#each standaloneStore.efforts as effortId (effortId)}
						<option value={effortId}>{effortId}</option>
					{/each}
				</select>

				{#if standaloneStore.isSending}
					<button
						type="button"
						class="send-btn is-sending"
						onclick={() => {
							const activeId = graphStore.activeComposerNodeId;
							if (activeId) standaloneStore.cancelNodeGeneration(activeId, graphStore);
						}}
						aria-label="응답 중지"
						title="중지"
					>
						<span class="spinner-ring" aria-hidden="true"></span>
						<span class="stop-square" aria-hidden="true"></span>
					</button>
				{:else}
					<button
						type="submit"
						class="send-btn"
						disabled={!standaloneStore.draft.trim()}
						aria-label="전송"
						title="전송 (Enter)"
					>
						↑
					</button>
				{/if}
			</div>
		</form>
	{/if}
</aside>

<style>
	.chat-composer {
		display: flex;
		flex-direction: column;
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-lg);
	}

	.chat-composer.is-floating {
		position: fixed;
		bottom: 16px;
		left: 50%;
		transform: translateX(-50%);
		width: min(680px, calc(100vw - 28px));
		background: var(--bg-elevated);
		backdrop-filter: blur(12px);
		border: 1px solid var(--border-subtle);
		z-index: 35;
	}

	.chat-composer.is-attached {
		width: 100%;
		background: var(--bg-surface);
		border: 1.5px solid var(--accent-border);
	}

	.chat-composer:focus-within {
		border-color: var(--accent);
	}

	.dock-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 7px 10px;
		border-bottom: 1px solid var(--border-subtle);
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
		max-width: 190px;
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

	.dock-top-actions {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		flex-shrink: 0;
	}

	.quick-btn {
		border: 1px solid var(--border-subtle);
		background: var(--bg-surface);
		color: var(--text-secondary);
		font-size: 11.5px;
		font-weight: 500;
		padding: 4px 8px;
		border-radius: var(--radius-sm);
		flex-shrink: 0;
		white-space: nowrap;
	}

	.quick-btn:hover {
		background: var(--accent-soft);
		border-color: var(--accent-border);
		color: var(--accent);
	}

	.merge-btn {
		border: 1px solid var(--accent-border);
		background: var(--accent-soft);
		color: var(--accent);
		font-size: 11.5px;
		font-weight: 600;
		padding: 4px 9px;
		border-radius: var(--radius-sm);
		flex-shrink: 0;
	}

	.merge-btn:hover {
		background: var(--accent);
		border-color: var(--accent);
		color: #fff;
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

	.key-row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 8px 10px 8px 14px;
	}

	.key-input {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		outline: none;
		font-family: var(--font-mono);
		font-size: 12.5px;
		color: var(--text-primary);
		padding: 6px 0;
	}

	.key-input::placeholder {
		font-family: var(--font-sans);
		color: var(--text-muted);
	}

	.key-actions {
		display: flex;
		align-items: center;
		gap: 5px;
		flex-shrink: 0;
	}

	.key-save-btn {
		border: none;
		background: var(--accent);
		color: #fff;
		font-size: 12px;
		font-weight: 600;
		padding: 6px 12px;
		border-radius: var(--radius-sm);
		transition: background 120ms ease, opacity 120ms ease;
	}

	.key-save-btn:hover:not(:disabled) {
		background: var(--accent-hover);
	}

	.key-save-btn:disabled {
		opacity: 0.4;
		cursor: default;
	}

	.key-sub-btn {
		border: 1px solid var(--border-subtle);
		background: var(--bg-surface);
		color: var(--text-secondary);
		font-size: 12px;
		font-weight: 500;
		padding: 5px 9px;
		border-radius: var(--radius-sm);
	}

	.key-sub-btn:hover:not(:disabled) {
		background: var(--bg-surface-muted);
		color: var(--text-primary);
	}

	.key-del-btn:hover:not(:disabled) {
		color: var(--danger);
		border-color: var(--danger-border);
		background: var(--danger-soft);
	}

	.composer-row {
		display: flex;
		align-items: flex-end;
		gap: 8px;
		padding: 8px 10px 8px 14px;
	}

	.composer-input {
		flex: 1;
		min-width: 0;
		border: none;
		background: transparent;
		resize: none;
		outline: none;
		font-size: 13.5px;
		line-height: 1.45;
		color: var(--text-primary);
		padding: 5px 0;
		max-height: 130px;
		overflow-y: auto;
	}

	.composer-input::placeholder {
		color: var(--text-muted);
	}

	.composer-input:disabled {
		opacity: 0.65;
	}

	.composer-controls {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
		padding-bottom: 1px;
	}

	.key-icon-btn {
		width: 26px;
		height: 26px;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		background: transparent;
		color: var(--text-muted);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
	}

	.key-icon-btn:hover {
		background: var(--bg-surface-muted);
		color: var(--text-secondary);
		border-color: var(--border-subtle);
	}

	.meta-select {
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-muted);
		font-size: 11.5px;
		font-weight: 500;
		padding: 4px 5px;
		border-radius: var(--radius-sm);
		cursor: pointer;
		outline: none;
	}

	.effort-select {
		font-family: var(--font-mono);
		font-size: 11px;
	}

	.meta-select:hover:not(:disabled),
	.meta-select:focus-visible {
		background: var(--bg-surface-muted);
		color: var(--text-secondary);
		border-color: var(--border-subtle);
	}

	.send-btn {
		position: relative;
		width: 30px;
		height: 30px;
		border-radius: 50%;
		border: none;
		background: var(--accent);
		color: #fff;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: 15px;
		font-weight: 700;
		line-height: 1;
		flex-shrink: 0;
		margin-left: 2px;
		transition:
			background 120ms ease,
			opacity 120ms ease;
	}

	.send-btn:hover:not(:disabled) {
		background: var(--accent-hover);
	}

	.send-btn:disabled {
		opacity: 0.35;
		cursor: default;
	}

	.send-btn.is-sending {
		background: #0f172a;
	}

	.spinner-ring {
		position: absolute;
		inset: -3px;
		border-radius: 50%;
		border: 2px solid transparent;
		border-top-color: var(--accent);
		animation: nl-spin 0.8s linear infinite;
	}

	.stop-square {
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background: #fff;
	}

	@keyframes nl-spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
