<script lang="ts">
	import { graphStore } from '$lib/state/graphStore.svelte';
	import type { WebMcpToolDefinition } from '$lib/webmcp/tools';

	interface Props {
		tools: WebMcpToolDefinition[];
	}

	let { tools }: Props = $props();

	let activeTab = $state<'sim' | 'tools' | 'logs'>('sim');
	let inspectedJson = $state('');

	let simMarkdown = $state(`---
title: 비선형 DAG 설계 비교
summary: 선형 채팅과 NLChat DAG의 분기·병합·표현력 차이를 표로 정리합니다.
query: 선형 채팅과 NLChat DAG의 차이는 무엇인가요?
---

선택한 컨텍스트를 기준으로 핵심 차이를 정리했습니다.

| 항목 | 선형 채팅 | NLChat DAG |
| --- | --- | --- |
| 분기 | 이전 맥락이 섞임 | 요소/발췌별 독립 노드 |
| 병합 | 어려움 | 다중 노드·텍스트 통합 |
| 표현 | 일반 텍스트 | 확장 Markdown · Mermaid · MathJax · SVG |`);

	const PRESETS = [
		{
			label: '표 + 요약',
			markdown: `---
title: 비교 분석 표
summary: OPFS와 WebMCP의 장점 및 주의점을 비교합니다.
query: OPFS와 WebMCP의 특징을 표로 비교해 줘.
---

| 방식 | 장점 | 주의점 |
| --- | --- | --- |
| **OPFS** | 대용량, 빠름, 영구 저장 | 동일 오리진 범위 |
| **WebMCP** | ChatGPT 앱 직접 연동 | 브라우저 지원 필요 |`
		},
		{
			label: 'Mermaid (Pele)',
			markdown: `---
title: 아키텍처 Mermaid 다이어그램
summary: ChatGPT, WebMCP, Pele/MathJax, OPFS의 데이터 흐름입니다.
query: 전체 데이터 흐름을 Mermaid 다이어그램으로 그려줘.
---

\`\`\`mermaid
flowchart LR
  A[ChatGPT] <--> B[WebMCP]
  B --> C[Markdown / Pele / MathJax]
  C --> D[(OPFS)]
\`\`\`

다이어그램이나 개별 노드를 클릭해 분기할 수 있습니다.`
		},
		{
			label: 'MathJax 수식',
			markdown: `---
title: MathJax 수식 렌더링
summary: 인라인/블록 TeX 수식이 SVG로 렌더링됩니다.
query: 주의(Attention) 수식과 가우시안 적분을 보여줘.
---

인라인 수식 $E = mc^2$ 또는 $a_i + b_j$ 와 블록 수식을 모두 지원합니다.

$$\\mathrm{Attention}(Q,K,V) = \\mathrm{softmax}\\!\\left(\\frac{QK^{\\top}}{\\sqrt{d_k}}\\right)V$$

- 가우시안 적분: $\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}$`
		},
		{
			label: '인라인 SVG',
			markdown: `---
title: 임베딩 SVG 예시
summary: Markdown 안에 SVG 코드 블록을 그대로 임베딩합니다.
query: 간단한 흐름도를 SVG로 그려줘.
---

\`\`\`svg
<svg viewBox="0 0 380 110" width="380" height="110" xmlns="http://www.w3.org/2000/svg">
  <rect width="380" height="110" rx="10" fill="#f8fafc" stroke="#e2e8f0"/>
  <rect x="20" y="34" width="90" height="42" rx="8" fill="#eef2ff" stroke="#3b5bdb" stroke-width="1.5"/>
  <text x="65" y="59" text-anchor="middle" font-size="11.5" font-weight="600" fill="#1e3a8a">Node A</text>
  <path d="M112 55 L148 55" stroke="#64748b" stroke-width="1.8"/>
  <polygon points="148,51 156,55 148,59" fill="#64748b"/>
  <rect x="160" y="34" width="90" height="42" rx="8" fill="#ecfdf3" stroke="#16a34a" stroke-width="1.5"/>
  <text x="205" y="59" text-anchor="middle" font-size="11.5" font-weight="600" fill="#14532d">Node B</text>
</svg>
\`\`\``
		}
	];

	async function runInspectContext() {
		const tool = tools.find((t) => t.name === 'get_selected_context');
		if (!tool) return;
		const res = await tool.execute({});
		try {
			inspectedJson = JSON.stringify(JSON.parse(res), null, 2);
		} catch {
			inspectedJson = res;
		}
	}

	async function runCreateNode() {
		const tool = tools.find((t) => t.name === 'create_node');
		if (!tool) return;
		const res = await tool.execute({
			markdown: simMarkdown,
			useSelectedContext: true,
			clearSelectionAfter: true
		});
		try {
			const parsed = JSON.parse(res);
			inspectedJson = JSON.stringify(parsed, null, 2);
			if (parsed.ok) {
				graphStore.showToast(`노드 ${parsed.nodeId} 생성 완료`, 'success');
			} else {
				graphStore.showToast(parsed.error || '생성 실패', 'error');
			}
		} catch {
			inspectedJson = res;
		}
	}
</script>

<aside class="drawer" aria-label="WebMCP 인스펙터 및 시뮬레이터">
	<div class="drawer-header">
		<div class="drawer-title">
			<strong>WebMCP 패널</strong>
			<span class="badge">{tools.length} tools</span>
		</div>
		<button class="close-btn" onclick={() => (graphStore.drawerOpen = false)} aria-label="닫기">
			×
		</button>
	</div>

	<div class="tabs">
		<button class={['tab', activeTab === 'sim' && 'active']} onclick={() => (activeTab = 'sim')}>
			Simulator
		</button>
		<button class={['tab', activeTab === 'tools' && 'active']} onclick={() => (activeTab = 'tools')}>
			Tools ({tools.length})
		</button>
		<button class={['tab', activeTab === 'logs' && 'active']} onclick={() => (activeTab = 'logs')}>
			Logs ({graphStore.toolLogs.length})
		</button>
	</div>

	<div class="drawer-body">
		{#if activeTab === 'sim'}
			<button class="secondary-btn full" onclick={runInspectContext}>
				get_selected_context 호출
			</button>

			<div class="presets">
				{#each PRESETS as p (p.label)}
					<button
						class="preset-chip"
						onclick={() => {
							simMarkdown = p.markdown;
						}}
					>
						{p.label}
					</button>
				{/each}
			</div>

			<label class="field">
				<span>Markdown (frontmatter + body)</span>
				<textarea rows="14" bind:value={simMarkdown}></textarea>
			</label>

			<button class="primary-btn full" onclick={runCreateNode}>
				create_node 호출 (현재 선택에 연결)
			</button>

			{#if inspectedJson}
				<div class="output-wrap">
					<div class="output-label">응답 JSON</div>
					<pre class="output-pre">{inspectedJson}</pre>
				</div>
			{/if}
		{:else if activeTab === 'tools'}
			<div class="tool-list">
				{#each tools as tool (tool.name)}
					<div class="tool-card">
						<div class="tool-card-head">
							<code class="tool-name">{tool.name}</code>
							<span class={['ro-badge', tool.annotations?.readOnlyHint && 'ro']}>
								{tool.annotations?.readOnlyHint ? 'readOnly' : 'write'}
							</span>
						</div>
						<p class="tool-desc">{tool.description}</p>
						<details>
							<summary>inputSchema</summary>
							<pre class="schema-pre">{JSON.stringify(tool.inputSchema, null, 2)}</pre>
						</details>
					</div>
				{/each}
			</div>
		{:else}
			{#if graphStore.toolLogs.length > 0}
				<div class="logs-head">
					<button class="link-btn" onclick={() => graphStore.clearToolLogs()}>비우기</button>
				</div>
			{/if}
			{#if graphStore.toolLogs.length === 0}
				<p class="empty-log">아직 호출 기록이 없습니다.</p>
			{:else}
				<div class="log-list">
					{#each graphStore.toolLogs as entry (entry.id)}
						<div class={['log-card', !entry.ok && 'log-err']}>
							<div class="log-top">
								<code>{entry.toolName}</code>
								<span class="log-time">{entry.durationMs}ms</span>
							</div>
							<details>
								<summary>args / result</summary>
								<pre class="schema-pre">args: {JSON.stringify(entry.args, null, 2)}

result: {JSON.stringify(entry.result, null, 2)}</pre>
							</details>
						</div>
					{/each}
				</div>
			{/if}
		{/if}
	</div>
</aside>

<style>
	.drawer {
		position: fixed;
		top: 0;
		right: 0;
		bottom: 0;
		width: min(390px, 100vw);
		display: flex;
		flex-direction: column;
		background: var(--bg-surface);
		border-left: 1px solid var(--border-subtle);
		box-shadow: var(--shadow-lg);
		z-index: 45;
	}

	.drawer-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 14px;
		border-bottom: 1px solid var(--border-subtle);
	}

	.drawer-title {
		display: flex;
		align-items: center;
		gap: 8px;
		font-size: 14px;
	}

	.badge {
		font-size: 11px;
		font-weight: 600;
		padding: 1px 7px;
		border-radius: var(--radius-pill);
		background: var(--accent-soft);
		color: var(--accent);
	}

	.close-btn {
		width: 28px;
		height: 28px;
		border: none;
		border-radius: var(--radius-sm);
		background: transparent;
		font-size: 18px;
		color: var(--text-muted);
	}

	.close-btn:hover {
		background: var(--bg-surface-muted);
		color: var(--text-primary);
	}

	.tabs {
		display: flex;
		border-bottom: 1px solid var(--border-subtle);
		padding: 0 10px;
		gap: 4px;
	}

	.tab {
		padding: 9px 10px;
		border: none;
		background: transparent;
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-muted);
		border-bottom: 2px solid transparent;
	}

	.tab.active {
		color: var(--accent);
		border-bottom-color: var(--accent);
	}

	.drawer-body {
		flex: 1;
		overflow-y: auto;
		padding: 14px;
		display: flex;
		flex-direction: column;
		gap: 10px;
	}

	.presets {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.preset-chip {
		font-size: 11px;
		font-weight: 600;
		padding: 4px 8px;
		border-radius: var(--radius-pill);
		border: 1px solid var(--border-subtle);
		background: var(--bg-surface-muted);
		color: var(--text-secondary);
	}

	.preset-chip:hover {
		border-color: var(--accent);
		color: var(--accent);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		font-size: 12px;
		font-weight: 600;
		color: var(--text-secondary);
	}

	.field textarea {
		padding: 7px 9px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		font-weight: 400;
		font-size: 12.5px;
		outline: none;
		resize: vertical;
	}

	.field textarea {
		font-family: var(--font-mono);
		font-size: 11.5px;
		line-height: 1.45;
	}

	.field textarea:focus {
		border-color: var(--accent);
	}

	.full {
		width: 100%;
	}

	.primary-btn {
		padding: 9px 12px;
		border-radius: var(--radius-sm);
		border: none;
		background: var(--accent);
		color: #fff;
		font-weight: 600;
		font-size: 12.5px;
	}

	.primary-btn:hover {
		background: var(--accent-hover);
	}

	.secondary-btn {
		padding: 8px 12px;
		border-radius: var(--radius-sm);
		border: 1px solid var(--border-strong);
		background: var(--bg-surface);
		color: var(--text-primary);
		font-weight: 600;
		font-size: 12.5px;
	}

	.secondary-btn:hover {
		background: var(--bg-surface-muted);
	}

	.output-wrap {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.output-label {
		font-size: 11px;
		font-weight: 600;
		color: var(--text-muted);
	}

	.output-pre,
	.schema-pre {
		margin: 0;
		padding: 8px 10px;
		background: #0f172a;
		color: #e2e8f0;
		border-radius: var(--radius-sm);
		font-family: var(--font-mono);
		font-size: 11px;
		overflow-x: auto;
		max-height: 240px;
		white-space: pre-wrap;
		word-break: break-word;
	}

	.tool-list,
	.log-list {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.tool-card,
	.log-card {
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-md);
		padding: 9px 11px;
		background: var(--bg-surface-muted);
		display: flex;
		flex-direction: column;
		gap: 5px;
	}

	.log-card.log-err {
		border-color: var(--danger-border);
		background: var(--danger-soft);
	}

	.tool-card-head,
	.log-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.tool-name {
		font-family: var(--font-mono);
		font-size: 12px;
		font-weight: 700;
		color: var(--accent);
	}

	.ro-badge {
		font-size: 10px;
		font-weight: 700;
		padding: 1px 6px;
		border-radius: var(--radius-pill);
		background: var(--amber-soft);
		color: var(--amber);
	}

	.ro-badge.ro {
		background: var(--green-soft);
		color: var(--green);
	}

	.tool-desc {
		margin: 0;
		font-size: 12px;
		color: var(--text-secondary);
	}

	.tool-card summary,
	.log-card summary {
		font-size: 11px;
		font-weight: 600;
		color: var(--text-muted);
		cursor: pointer;
	}

	.logs-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
	}

	.link-btn {
		border: none;
		background: transparent;
		color: var(--accent);
		font-size: 12px;
		font-weight: 600;
	}

	.log-time {
		font-size: 11px;
		color: var(--text-muted);
		font-family: var(--font-mono);
	}

	.empty-log {
		margin: 24px 0;
		text-align: center;
		color: var(--text-muted);
		font-size: 12.5px;
	}
</style>
