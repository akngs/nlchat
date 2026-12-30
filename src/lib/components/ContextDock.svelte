<script lang="ts">
	import {
		applyStandaloneAction,
		buildStandaloneChatRequest,
		sendStandaloneChat
	} from '$lib/standalone/client';
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { onMount } from 'svelte';

	interface Props {
		standalone?: boolean;
		models?: string[];
		defaultModel?: string;
		basePath?: string;
	}

	let {
		standalone = false,
		models = [],
		defaultModel = 'gpt-5.4-mini',
		basePath = ''
	}: Props = $props();

	const MODEL_STORAGE_KEY = 'nlchat:model';

	let draft = $state('');
	let selectedModel = $state('gpt-5.4-mini');
	let isSending = $state(false);
	let textareaEl = $state<HTMLTextAreaElement | null>(null);
	let abortController: AbortController | null = null;

	const stagedCount = $derived(graphStore.stagedItems.length);
	const hasAnything = $derived(stagedCount > 0 || graphStore.liveSelection !== null);
	const availableModels = $derived(models.length > 0 ? models : [defaultModel]);
	const selectedNodeCount = $derived(
		new Set([
			...graphStore.stagedItems.map((i) => i.nodeId),
			...(graphStore.liveSelection ? [graphStore.liveSelection.nodeId] : [])
		]).size
	);
	const placeholderText = $derived(
		selectedNodeCount >= 2
			? '선택한 항목으로 질문하거나 병합 요청…'
			: hasAnything
				? '선택한 내용에서 이어서 질문…'
				: '질문을 입력하세요…'
	);

	onMount(() => {
		let saved: string | null = null;
		try {
			saved = localStorage.getItem(MODEL_STORAGE_KEY);
		} catch {
			// Ignore storage access errors
		}
		if (saved && availableModels.includes(saved)) {
			selectedModel = saved;
		} else {
			selectedModel = defaultModel;
		}

		return () => {
			abortController?.abort();
		};
	});

	$effect(() => {
		if (!availableModels.includes(selectedModel)) {
			selectedModel = defaultModel;
		}
	});

	function handleModelChange(e: Event) {
		const value = (e.currentTarget as HTMLSelectElement).value;
		selectedModel = value;
		try {
			localStorage.setItem(MODEL_STORAGE_KEY, value);
		} catch {
			// Ignore storage access errors
		}
	}

	function resizeTextarea() {
		if (!textareaEl) return;
		textareaEl.style.height = 'auto';
		textareaEl.style.height = `${Math.min(130, textareaEl.scrollHeight)}px`;
	}

	function resetTextareaHeight() {
		if (!textareaEl) return;
		textareaEl.style.height = 'auto';
	}

	function handleKeyDown(e: KeyboardEvent) {
		if (e.isComposing || e.keyCode === 229) return;
		if (e.key === 'Enter' && !e.shiftKey) {
			e.preventDefault();
			void submitMessage();
		} else if (e.key === 'Escape' && !draft.trim()) {
			textareaEl?.blur();
		}
	}

	function cancelActiveRequest() {
		abortController?.abort();
	}

	async function submitMessage() {
		if (isSending) return;
		const message = draft.trim();
		if (!message) return;

		const snapshotSources = graphStore.getEffectiveSources();
		const requestPayload = buildStandaloneChatRequest(
			graphStore,
			message,
			selectedModel,
			snapshotSources
		);

		draft = '';
		resetTextareaHeight();
		isSending = true;
		const controller = new AbortController();
		abortController = controller;

		try {
			const result = await sendStandaloneChat(requestPayload, controller.signal, basePath);
			const applied = applyStandaloneAction(graphStore, result, snapshotSources);
			if (!applied.ok) {
				graphStore.showToast(applied.error ?? '노드 반영에 실패했습니다.', 'error');
			}
		} catch (err) {
			if (err instanceof Error && err.name === 'AbortError') {
				draft = message;
				requestAnimationFrame(resizeTextarea);
			} else {
				draft = message;
				requestAnimationFrame(resizeTextarea);
				const msg = err instanceof Error ? err.message : '응답을 받지 못했습니다.';
				graphStore.showToast(msg, 'error');
			}
		} finally {
			if (abortController === controller) {
				abortController = null;
			}
			isSending = false;
		}
	}
</script>

{#if standalone || hasAnything}
	<aside
		class={['context-dock', standalone && 'is-standalone']}
		aria-label={standalone ? '대화 입력 및 컨텍스트 선택' : '컨텍스트 선택 바스켓'}
	>
		{#if hasAnything}
			<div class={['dock-top', standalone && 'has-divider']}>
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
		{/if}

		{#if standalone}
			<form
				class="composer-row"
				onsubmit={(e) => {
					e.preventDefault();
					void submitMessage();
				}}
			>
				<textarea
					bind:this={textareaEl}
					bind:value={draft}
					class="composer-input"
					rows="1"
					placeholder={placeholderText}
					disabled={isSending}
					oninput={resizeTextarea}
					onkeydown={handleKeyDown}
					aria-label="질문 입력"
				></textarea>

				<div class="composer-controls">
					<select
						class="model-select"
						value={selectedModel}
						onchange={handleModelChange}
						disabled={isSending}
						aria-label="모델 선택"
					>
						{#each availableModels as modelId (modelId)}
							<option value={modelId}>{modelId}</option>
						{/each}
					</select>

					{#if isSending}
						<button
							type="button"
							class="send-btn is-sending"
							onclick={cancelActiveRequest}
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
							disabled={!draft.trim()}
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
{/if}

<style>
	.context-dock {
		position: fixed;
		bottom: 16px;
		left: 50%;
		transform: translateX(-50%);
		max-width: min(920px, calc(100vw - 32px));
		display: flex;
		flex-direction: column;
		background: var(--bg-elevated);
		backdrop-filter: blur(12px);
		border: 1px solid var(--accent-border);
		border-radius: var(--radius-lg);
		box-shadow: var(--shadow-lg);
		z-index: 35;
	}

	.context-dock.is-standalone {
		width: min(680px, calc(100vw - 28px));
		border-color: var(--border-subtle);
	}

	.context-dock.is-standalone:focus-within {
		border-color: var(--accent-border);
	}

	.dock-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		padding: 8px 12px;
	}

	.dock-top.has-divider {
		border-bottom: 1px solid var(--border-subtle);
		padding: 7px 10px;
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
		gap: 6px;
		flex-shrink: 0;
		padding-bottom: 1px;
	}

	.model-select {
		border: 1px solid transparent;
		background: transparent;
		color: var(--text-muted);
		font-size: 11.5px;
		font-weight: 500;
		padding: 4px 6px;
		border-radius: var(--radius-sm);
		cursor: pointer;
		outline: none;
	}

	.model-select:hover:not(:disabled),
	.model-select:focus-visible {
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
		transition: background 120ms ease, opacity 120ms ease;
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
