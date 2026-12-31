import { parseStreamingMarkdown, serializeFrontmatter } from '$lib/markdown/frontmatter';
import {
	buildStandaloneChatRequest,
	checkStandaloneHealth,
	clearStandaloneApiKey,
	saveStandaloneApiKey,
	streamStandaloneChat
} from '$lib/standalone/client';
import type { GraphStore } from '$lib/state/graphStore.svelte';
import type { EffectiveSource, NodePosition, TextAnchor } from '$lib/types/graph';

const MODEL_STORAGE_KEY = 'nlchat:model';
const EFFORT_STORAGE_KEY = 'nlchat:effort';

export class StandaloneStore {
	available = $state(false);
	hasKey = $state(false);
	keyHint = $state<string | null>(null);
	editingKey = $state(false);
	savingKey = $state(false);

	models = $state<string[]>(['gpt-6.3-astra', 'gpt-6.2-sol']);
	defaultModel = $state('gpt-6.3-astra');
	efforts = $state<string[]>(['low', 'medium', 'high', 'xhigh', 'max']);
	defaultEffort = $state('medium');

	selectedModel = $state('gpt-6.3-astra');
	selectedEffort = $state('medium');
	draft = $state('');
	isSending = $state(false);
	canvasComposerPos = $state<NodePosition | null>(null);

	private basePath = '';
	private nodeControllers = new Map<string, AbortController>();

	openCanvasComposerAt(pos: NodePosition): void {
		this.canvasComposerPos = { x: Math.round(pos.x), y: Math.round(pos.y) };
	}

	closeCanvasComposer(): void {
		this.canvasComposerPos = null;
	}

	async init(basePath = ''): Promise<void> {
		this.basePath = basePath;
		const health = await checkStandaloneHealth(basePath);
		this.available = health.standalone;
		if (!health.standalone) return;

		this.hasKey = health.hasKey;
		this.keyHint = health.keyHint;
		this.models = health.models.length > 0 ? health.models : ['gpt-6.3-astra', 'gpt-6.2-sol'];
		this.defaultModel = health.defaultModel || this.models[0];
		this.efforts =
			health.efforts.length > 0 ? health.efforts : ['low', 'medium', 'high', 'xhigh', 'max'];
		this.defaultEffort = health.defaultEffort || 'medium';

		let savedModel: string | null = null;
		let savedEffort: string | null = null;
		try {
			savedModel = localStorage.getItem(MODEL_STORAGE_KEY);
			savedEffort = localStorage.getItem(EFFORT_STORAGE_KEY);
		} catch {
			// Ignore storage access errors
		}

		this.selectedModel =
			savedModel && this.models.includes(savedModel) ? savedModel : this.defaultModel;
		this.selectedEffort =
			savedEffort && this.efforts.includes(savedEffort) ? savedEffort : this.defaultEffort;
	}

	async saveApiKey(rawKey: string, store: GraphStore): Promise<boolean> {
		if (this.savingKey) return false;
		const trimmed = rawKey.trim();
		if (!trimmed) return false;

		this.savingKey = true;
		try {
			const res = await saveStandaloneApiKey(trimmed, this.basePath);
			this.hasKey = res.hasKey;
			this.keyHint = res.keyHint;
			this.editingKey = false;
			store.showToast('API 키가 쿠키에 저장되었습니다.', 'success');
			return true;
		} catch (err) {
			const msg = err instanceof Error ? err.message : 'API 키 저장에 실패했습니다.';
			store.showToast(msg, 'error');
			return false;
		} finally {
			this.savingKey = false;
		}
	}

	async clearApiKey(store: GraphStore): Promise<void> {
		if (this.savingKey) return;
		this.savingKey = true;
		try {
			await clearStandaloneApiKey(this.basePath);
			this.hasKey = false;
			this.keyHint = null;
			this.editingKey = false;
			store.showToast('저장된 API 키를 삭제했습니다.', 'info');
		} catch (err) {
			const msg = err instanceof Error ? err.message : 'API 키 삭제에 실패했습니다.';
			store.showToast(msg, 'error');
		} finally {
			this.savingKey = false;
		}
	}

	setModel(model: string): void {
		if (!this.models.includes(model)) return;
		this.selectedModel = model;
		try {
			localStorage.setItem(MODEL_STORAGE_KEY, model);
		} catch {
			// Ignore storage access errors
		}
	}

	setEffort(effort: string): void {
		if (!this.efforts.includes(effort)) return;
		this.selectedEffort = effort;
		try {
			localStorage.setItem(EFFORT_STORAGE_KEY, effort);
		} catch {
			// Ignore storage access errors
		}
	}

	cancelNodeGeneration(nodeId: string, store: GraphStore): void {
		const controller = this.nodeControllers.get(nodeId);
		if (controller) {
			controller.abort();
			return;
		}
		store.removePlaceholderNode(nodeId, true);
	}

	private async runStreamingNode(
		store: GraphStore,
		opts: {
			prompt: string;
			title: string;
			displayQuery: string;
			snapshotSources: EffectiveSource[];
			wikiTarget?: string;
			allowGraphActions: boolean;
			restoreDraftOnError?: string;
			position?: NodePosition;
		}
	): Promise<{ ok: boolean; nodeId?: string }> {
		const created = store.createStreamingNode({
			title: opts.title,
			userPrompt: opts.displayQuery,
			effectiveSources: opts.snapshotSources.length > 0 ? opts.snapshotSources : undefined,
			wikiTarget: opts.wikiTarget,
			selectAfter: true,
			position: opts.position
		});
		if (!created.ok || !created.node) {
			store.showToast(created.error ?? '노드를 만들지 못했습니다.', 'error');
			return { ok: false };
		}

		const placeholderId = created.node.id;
		const controller = new AbortController();
		this.nodeControllers.set(placeholderId, controller);

		let rawBuffer = '';
		let flushTimer: ReturnType<typeof setTimeout> | null = null;

		const applyParsedToNode = () => {
			const parsed = parseStreamingMarkdown(rawBuffer);
			store.updateStreamingNode(placeholderId, {
				title: parsed.frontmatter.title,
				summary: parsed.frontmatter.summary,
				userPrompt: parsed.frontmatter.query,
				markdown: parsed.frontmatterComplete ? parsed.body : ''
			});
		};

		const scheduleFlush = () => {
			if (flushTimer) return;
			flushTimer = setTimeout(() => {
				flushTimer = null;
				applyParsedToNode();
			}, 65);
		};

		const clearFlush = () => {
			if (flushTimer) {
				clearTimeout(flushTimer);
				flushTimer = null;
			}
		};

		const buildCleanMarkdown = (parsed: ReturnType<typeof parseStreamingMarkdown>): string => {
			const fm = parsed.frontmatter;
			return serializeFrontmatter(
				{
					title: fm.title || opts.wikiTarget || opts.title,
					summary: fm.summary,
					query: fm.query || opts.displayQuery
				},
				parsed.body.trim()
			);
		};

		try {
			const requestPayload = buildStandaloneChatRequest(
				store,
				opts.prompt,
				this.selectedModel,
				this.selectedEffort,
				opts.snapshotSources
			);

			await streamStandaloneChat(
				requestPayload,
				{
					onDelta: (chunk) => {
						rawBuffer += chunk;
						scheduleFlush();
					}
				},
				controller.signal,
				this.basePath
			);

			clearFlush();
			const finalParsed = parseStreamingMarkdown(rawBuffer);
			if (!finalParsed.body.trim()) {
				throw new Error('모델 응답 본문이 비어 있습니다.');
			}

			const cleanFullMd = buildCleanMarkdown(finalParsed);
			const action = finalParsed.frontmatter.action;
			const existingIds = new Set(
				store.activeGraph.nodes.filter((n) => n.id !== placeholderId).map((n) => n.id)
			);

			if (opts.allowGraphActions && action === 'merge_nodes') {
				const candidates =
					finalParsed.frontmatter.sourceNodeIds && finalParsed.frontmatter.sourceNodeIds.length > 0
						? finalParsed.frontmatter.sourceNodeIds
						: opts.snapshotSources.map((s) => s.nodeId);
				const validUnique = [...new Set(candidates.filter((id) => existingIds.has(id)))];
				if (validUnique.length >= 2) {
					store.removePlaceholderNode(placeholderId, true);
					const merged = store.mergeNodesFromTool({
						markdown: cleanFullMd,
						sourceNodeIds: validUnique,
						clearSelectionAfter: false
					});
					if (merged.ok && merged.node) {
						store.selectWholeNode(merged.node.id, false);
						return { ok: true, nodeId: merged.node.id };
					}
					store.showToast(merged.error ?? '노드 병합에 실패했습니다.', 'error');
					return { ok: false };
				}
			}

			if (
				opts.allowGraphActions &&
				action === 'update_node' &&
				finalParsed.frontmatter.targetNodeId &&
				existingIds.has(finalParsed.frontmatter.targetNodeId)
			) {
				const targetId = finalParsed.frontmatter.targetNodeId;
				store.removePlaceholderNode(placeholderId, true);
				const upd = store.updateNode({ nodeId: targetId, markdown: cleanFullMd });
				if (upd.ok && upd.node) {
					store.selectWholeNode(upd.node.id, false);
					store.focusNode(upd.node.id, { fitReading: true, animate: true });
					return { ok: true, nodeId: upd.node.id };
				}
				store.showToast(upd.error ?? '노드 수정에 실패했습니다.', 'error');
				return { ok: false };
			}

			const finalized = store.finalizeStreamingNode(placeholderId, cleanFullMd);
			if (!finalized.ok) {
				store.removePlaceholderNode(placeholderId, true);
				store.showToast(finalized.error ?? '응답 반영에 실패했습니다.', 'error');
				return { ok: false };
			}
			return { ok: true, nodeId: placeholderId };
		} catch (err) {
			clearFlush();
			const partial = parseStreamingMarkdown(rawBuffer);
			const isAbort = err instanceof Error && err.name === 'AbortError';

			if (partial.body.trim().length > 0 && isAbort) {
				store.finalizeStreamingNode(placeholderId, buildCleanMarkdown(partial));
				return { ok: true, nodeId: placeholderId };
			}

			store.removePlaceholderNode(placeholderId, true);
			if (opts.restoreDraftOnError !== undefined) {
				this.draft = opts.restoreDraftOnError;
			}
			const errCode = (err as Error & { code?: string })?.code;
			if (errCode === 'MISSING_API_KEY') {
				this.hasKey = false;
				this.keyHint = null;
				this.editingKey = true;
			}
			if (!isAbort) {
				const msg = err instanceof Error ? err.message : '응답을 받지 못했습니다.';
				store.showToast(msg, 'error');
			}
			return { ok: false };
		} finally {
			clearFlush();
			if (this.nodeControllers.get(placeholderId) === controller) {
				this.nodeControllers.delete(placeholderId);
			}
		}
	}

	async submitPrompt(
		store: GraphStore,
		rawMessage: string,
		position?: NodePosition
	): Promise<boolean> {
		if (this.isSending) return false;
		const message = rawMessage.trim();
		if (!message) return false;

		const snapshotSources = store.getEffectiveSources();
		const targetPos =
			snapshotSources.length === 0 ? (position ?? this.canvasComposerPos ?? undefined) : undefined;
		this.canvasComposerPos = null;
		const shortTitle = message.length > 38 ? message.slice(0, 38) + '…' : message;
		this.draft = '';
		this.isSending = true;
		try {
			const res = await this.runStreamingNode(store, {
				prompt: message,
				title: shortTitle,
				displayQuery: message,
				snapshotSources,
				allowGraphActions: true,
				restoreDraftOnError: message,
				position: targetPos
			});
			return res.ok;
		} finally {
			this.isSending = false;
		}
	}

	async submit(store: GraphStore): Promise<boolean> {
		return this.submitPrompt(store, this.draft);
	}

	async openWikiLink(
		store: GraphStore,
		opts: {
			fromNodeId: string;
			target: string;
			label: string;
			anchor: TextAnchor;
			paragraphContext?: string;
		}
	): Promise<{ ok: boolean; nodeId?: string }> {
		const target = opts.target.trim();
		if (!target) return { ok: false };

		const existing = store.findNodeByWikiTarget(target);
		if (existing) {
			store.linkExistingNodeFromWiki(opts.fromNodeId, existing.id, opts.anchor);
			store.selectWholeNode(existing.id, false);
			return { ok: true, nodeId: existing.id };
		}

		if (!this.available) {
			store.selectElementAnchor(opts.fromNodeId, opts.anchor, false);
			store.showToast(`[[${target}]] 선택됨 — ChatGPT에서 질문하면 노드가 생성됩니다.`, 'info');
			return { ok: false };
		}

		if (!this.hasKey) {
			store.selectWholeNode(opts.fromNodeId, false);
			this.editingKey = true;
			store.showToast('OpenAI API 키를 먼저 입력해 주세요.', 'info');
			return { ok: false };
		}

		const contextLine = opts.paragraphContext
			? `\n\n원본 문맥:\n${opts.paragraphContext}`
			: '';
		const prompt = `사용자가 위키 링크 [[${target}]]${opts.label && opts.label !== target ? ` (표시 텍스트: ${opts.label})` : ''}를 클릭했습니다. "${target}" 개념을 핵심 위주로 명확하고 읽기 좋게 설명하는 확장 Markdown 노드를 작성하세요. YAML frontmatter의 title은 "${target}"로 맞추고, 더 파고들만한 하위 개념이 있다면 [[위키 링크]]로 자연스럽게 연결하세요.${contextLine}`;

		return this.runStreamingNode(store, {
			prompt,
			title: target,
			displayQuery: `${target}에 대해 설명해줘`,
			wikiTarget: target,
			snapshotSources: [
				{
					nodeId: opts.fromNodeId,
					wholeNode: false,
					anchors: [opts.anchor]
				}
			],
			allowGraphActions: false
		});
	}
}

export const standaloneStore = new StandaloneStore();
