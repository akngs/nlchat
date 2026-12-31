<script lang="ts">
	import { graphStore } from '$lib/state/graphStore.svelte';
	import { exportGraphJson, parseImportedGraph } from '$lib/storage/opfs';

	interface Props {
		onOpenSearch?: () => void;
	}

	let { onOpenSearch }: Props = $props();

	let menuOpen = $state(false);
	let editingName = $state(false);
	let draftName = $state('');
	let fileInput: HTMLInputElement | null = null;

	function startRename() {
		draftName = graphStore.activeGraph.name;
		editingName = true;
	}

	async function commitRename() {
		if (editingName) {
			editingName = false;
			if (draftName.trim()) {
				await graphStore.renameGraph(graphStore.activeGraph.id, draftName);
			}
		}
	}

	function handleExport() {
		const json = exportGraphJson(graphStore.activeGraph);
		const blob = new Blob([json], { type: 'application/json' });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${graphStore.activeGraph.name.replace(/[^a-zA-Z0-9가-힣_-]+/g, '_') || 'nlchat'}.json`;
		a.click();
		URL.revokeObjectURL(url);
		menuOpen = false;
		graphStore.showToast('JSON 내보내기 완료', 'success');
	}

	async function handleImportFile(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		try {
			const text = await file.text();
			const existingIds = graphStore.graphs.map((g) => g.id);
			const doc = parseImportedGraph(text, existingIds);
			await graphStore.importGraphDoc(doc);
			menuOpen = false;
		} catch (err) {
			const msg = err instanceof Error ? err.message : 'JSON 파싱 실패';
			graphStore.showToast(msg, 'error');
		} finally {
			input.value = '';
		}
	}

	function zoomBy(factor: number) {
		const vp = graphStore.activeGraph.viewport;
		graphStore.setViewport({ ...vp, zoom: vp.zoom * factor });
	}

	function resetZoom() {
		const vp = graphStore.activeGraph.viewport;
		graphStore.setViewport({ ...vp, zoom: 1 });
	}
</script>

<div class="corner-pill corner-left">
	<div class="workspace-wrap">
		{#if editingName}
			<input
				class="rename-input"
				bind:value={draftName}
				onblur={commitRename}
				onkeydown={(e) => {
					if (e.key === 'Enter') commitRename();
					if (e.key === 'Escape') editingName = false;
				}}
			/>
		{:else}
			<button
				class="workspace-btn"
				onclick={() => (menuOpen = !menuOpen)}
				ondblclick={startRename}
				title="워크스페이스"
			>
				<span class="workspace-name">{graphStore.activeGraph.name}</span>
				<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
					<path d="M6 9l6 6 6-6" />
				</svg>
			</button>
		{/if}

		{#if menuOpen}
			<button
				class="menu-backdrop"
				aria-label="메뉴 닫기"
				onclick={() => (menuOpen = false)}
			></button>
			<div class="workspace-menu">
				<div class="menu-list">
					{#each graphStore.graphs as g (g.id)}
						<div class={['menu-row', g.id === graphStore.activeGraph.id && 'active']}>
							<button
								class="menu-item-btn"
								onclick={async () => {
									await graphStore.switchGraph(g.id);
									menuOpen = false;
								}}
							>
								<span class="item-name">{g.name}</span>
								<span class="item-meta">{g.nodeCount}</span>
							</button>
							{#if graphStore.graphs.length > 1}
								<button
									class="item-del"
									title="삭제"
									onclick={async () => {
										await graphStore.deleteGraph(g.id);
									}}
								>
									×
								</button>
							{/if}
						</div>
					{/each}
				</div>
				<div class="menu-sep"></div>
				<button
					class="menu-action"
					onclick={async () => {
						await graphStore.createGraph('새 대화 그래프', false);
						menuOpen = false;
					}}
				>
					+ 새 캔버스
				</button>
				<button
					class="menu-action"
					onclick={() => {
						menuOpen = false;
						startRename();
					}}
				>
					이름 변경
				</button>
				<div class="menu-sep"></div>
				<button class="menu-action" onclick={handleExport}>JSON 내보내기</button>
				<button class="menu-action" onclick={() => fileInput?.click()}>JSON 가져오기</button>
			</div>
		{/if}
		<input
			bind:this={fileInput}
			type="file"
			accept="application/json,.json"
			class="hidden-file"
			onchange={handleImportFile}
		/>
	</div>
</div>

<div class={['corner-pill', 'corner-right', graphStore.drawerOpen && 'drawer-open']}>
	{#if onOpenSearch}
		<button
			class="icon-tool-btn"
			onclick={onOpenSearch}
			title="검색 (⌘F)"
			aria-label="검색"
		>
			<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
				<circle cx="11" cy="11" r="8" />
				<path d="m21 21-4.3-4.3" />
			</svg>
		</button>
	{/if}
	<button
		class="icon-tool-btn"
		onclick={() => graphStore.undo()}
		disabled={!graphStore.canUndo}
		title="실행 취소 (⌘Z)"
		aria-label="실행 취소"
	>
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<path d="M9 14 4 9l5-5" />
			<path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
		</svg>
	</button>
	<button
		class="icon-tool-btn"
		onclick={() => graphStore.redo()}
		disabled={!graphStore.canRedo}
		title="다시 실행 (⇧⌘Z)"
		aria-label="다시 실행"
	>
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
			<path d="m15 14 5-5-5-5" />
			<path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
		</svg>
	</button>
	<button
		class="icon-tool-btn"
		onclick={() => graphStore.runAutoLayout()}
		title="자동 정렬"
		aria-label="자동 정렬"
	>
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
			<rect x="9" y="3" width="6" height="5" rx="1" />
			<rect x="3" y="16" width="6" height="5" rx="1" />
			<rect x="15" y="16" width="6" height="5" rx="1" />
			<path d="M12 8v4M6 16v-4h12v4" />
		</svg>
	</button>
	<button
		class="icon-tool-btn"
		onclick={() => graphStore.fitView()}
		title="전체 보기"
		aria-label="전체 보기"
	>
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
			<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
		</svg>
	</button>
	<div class="zoom-group">
		<button class="zoom-btn" onclick={() => zoomBy(0.88)} aria-label="축소">−</button>
		<button class="zoom-val" onclick={resetZoom} title="100%로 초기화">
			{Math.round(graphStore.activeGraph.viewport.zoom * 100)}%
		</button>
		<button class="zoom-btn" onclick={() => zoomBy(1.14)} aria-label="확대">+</button>
	</div>
	<button
		class={['icon-tool-btn', graphStore.drawerOpen && 'active']}
		onclick={() => (graphStore.drawerOpen = !graphStore.drawerOpen)}
		title="WebMCP"
		aria-label="WebMCP"
	>
		<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
			<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
		</svg>
	</button>
</div>

<style>
	.corner-pill {
		position: fixed;
		top: 12px;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 4px;
		background: var(--bg-elevated);
		backdrop-filter: blur(12px);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-sm);
		z-index: 40;
		transition: right 180ms ease;
	}

	.corner-left {
		left: 12px;
	}

	.corner-right {
		right: 12px;
	}

	.corner-right.drawer-open {
		right: calc(min(390px, 100vw) + 12px);
	}

	.workspace-wrap {
		position: relative;
	}

	.workspace-btn {
		display: flex;
		align-items: center;
		gap: 6px;
		height: 28px;
		padding: 0 9px;
		border-radius: var(--radius-sm);
		border: none;
		background: transparent;
		font-weight: 600;
		font-size: 13px;
		color: var(--text-primary);
		transition: background 120ms ease;
	}

	.workspace-btn:hover {
		background: var(--bg-surface-muted);
	}

	.workspace-name {
		max-width: 220px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.rename-input {
		width: 190px;
		height: 28px;
		padding: 0 8px;
		border: 1px solid var(--accent);
		border-radius: var(--radius-sm);
		outline: none;
		font-weight: 600;
		font-size: 13px;
	}

	.menu-backdrop {
		position: fixed;
		inset: 0;
		background: transparent;
		border: none;
		z-index: 41;
		cursor: default;
	}

	.workspace-menu {
		position: absolute;
		top: calc(100% + 8px);
		left: -4px;
		width: 240px;
		padding: 6px;
		background: var(--bg-surface);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-lg);
		z-index: 42;
	}

	.menu-list {
		max-height: 220px;
		overflow-y: auto;
	}

	.menu-row {
		display: flex;
		align-items: center;
		border-radius: var(--radius-sm);
	}

	.menu-row.active {
		background: var(--accent-soft);
	}

	.menu-row:hover {
		background: var(--bg-surface-muted);
	}

	.menu-row.active:hover {
		background: var(--accent-soft);
	}

	.menu-item-btn {
		flex: 1;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 8px;
		border: none;
		background: transparent;
		text-align: left;
		min-width: 0;
	}

	.item-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-weight: 500;
	}

	.item-meta {
		font-size: 11px;
		color: var(--text-muted);
		flex-shrink: 0;
	}

	.item-del {
		border: none;
		background: transparent;
		color: var(--text-muted);
		padding: 4px 8px;
		font-size: 15px;
		line-height: 1;
	}

	.item-del:hover {
		color: var(--danger);
	}

	.menu-sep {
		height: 1px;
		background: var(--border-subtle);
		margin: 5px 0;
	}

	.menu-action {
		width: 100%;
		text-align: left;
		border: none;
		background: transparent;
		padding: 6px 8px;
		border-radius: var(--radius-sm);
		font-size: 13px;
		color: var(--text-secondary);
	}

	.menu-action:hover {
		background: var(--bg-surface-muted);
		color: var(--text-primary);
	}

	.hidden-file {
		display: none;
	}

	.icon-tool-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		padding: 0;
		border-radius: var(--radius-sm);
		border: none;
		background: transparent;
		color: var(--text-secondary);
		transition: all 120ms ease;
	}

	.icon-tool-btn:hover:not(:disabled) {
		color: var(--text-primary);
		background: var(--bg-surface-muted);
	}

	.icon-tool-btn:disabled {
		opacity: 0.32;
		cursor: default;
	}

	.icon-tool-btn.active {
		color: var(--accent);
		background: var(--accent-soft);
	}

	.zoom-group {
		display: inline-flex;
		align-items: center;
		height: 28px;
		border-left: 1px solid var(--border-subtle);
		border-right: 1px solid var(--border-subtle);
		padding: 0 2px;
	}

	.zoom-btn {
		width: 24px;
		height: 100%;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		font-size: 14px;
		color: var(--text-secondary);
	}

	.zoom-btn:hover {
		background: var(--bg-surface-muted);
		color: var(--text-primary);
	}

	.zoom-val {
		min-width: 42px;
		height: 100%;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		font-size: 11.5px;
		font-variant-numeric: tabular-nums;
		color: var(--text-secondary);
	}

	.zoom-val:hover {
		background: var(--bg-surface-muted);
		color: var(--text-primary);
	}
</style>
