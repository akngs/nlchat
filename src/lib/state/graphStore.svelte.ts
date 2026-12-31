import {
	autoLayoutDag,
	computeNewNodePosition,
	createEmptyGraph,
	createStarterGraph,
	DEFAULT_NODE_HEIGHT,
	DEFAULT_NODE_WIDTH,
	findIntermediateCycleNodes,
	getContextLineage,
	makeId,
	wouldCreateCycle
} from '$lib/dag/dag';
import { extractInlineLinkAnchors, findAnchorOffsetsInText } from '$lib/html/anchors';
import { parseFrontmatter } from '$lib/markdown/frontmatter';
import {
	compileExtendedMarkdown,
	markdownToPlainText,
	stripInlineLinkMarkupFromMarkdown
} from '$lib/markdown/render';
import { opfsStorage } from '$lib/storage/opfs';
import type {
	AnchorRect,
	CreateNodeInput,
	DagEdge,
	DagNode,
	EffectiveSource,
	GraphDocument,
	GraphMeta,
	LiveTextSelection,
	MergeNodesInput,
	NodePosition,
	NodeSize,
	SaveStatus,
	StagedSelectionItem,
	StorageBackend,
	TextAnchor,
	ToolLogEntry,
	UpdateNodeInput,
	Viewport,
	WebMcpStatus
} from '$lib/types/graph';

export interface ToastItem {
	id: string;
	message: string;
	kind: 'info' | 'success' | 'error';
}

export interface GraphHistorySnapshot {
	nodes: DagNode[];
	edges: DagEdge[];
	nextNodeSeq: number;
}

const MAX_HISTORY_SIZE = 50;

export interface CreateNodeResult {
	ok: boolean;
	error?: string;
	node?: DagNode;
	edges?: DagEdge[];
	parentIds?: string[];
}

export interface MergeNodesResult {
	ok: boolean;
	error?: string;
	node?: DagNode;
	mergedNodeIds?: string[];
	incomingCount?: number;
	outgoingCount?: number;
	remappedTargetIds?: string[];
}

export class GraphStore {
	storageBackend = $state<StorageBackend>('opfs');
	storageEstimate = $state<{ usage?: number; quota?: number } | null>(null);
	isLoaded = $state(false);
	saveStatus = $state<SaveStatus>('idle');

	graphs = $state<GraphMeta[]>([]);
	activeGraph = $state<GraphDocument>(createEmptyGraph('NLChat Workspace'));

	stagedItems = $state<StagedSelectionItem[]>([]);
	liveSelection = $state<LiveTextSelection | null>(null);

	hoveredEdgeId = $state<string | null>(null);
	hoveredAnchorId = $state<string | null>(null);
	focusedNodeId = $state<string | null>(null);

	nodeSizes = $state<Record<string, NodeSize>>({});
	anchorPositions = $state<Record<string, AnchorRect>>({});
	undoStack = $state<GraphHistorySnapshot[]>([]);
	redoStack = $state<GraphHistorySnapshot[]>([]);
	toolLogs = $state<ToolLogEntry[]>([]);
	webMcpStatus = $state<WebMcpStatus>('checking');
	registeredToolNames = $state<string[]>([]);
	drawerOpen = $state(false);
	toasts = $state<ToastItem[]>([]);

	private saveTimer: ReturnType<typeof setTimeout> | null = null;
	private focusTimer: ReturnType<typeof setTimeout> | null = null;
	private animRaf: number | null = null;
	private pendingFocusNodeId: string | null = null;
	private pendingDragSnapshot: GraphHistorySnapshot | null = null;
	private viewportSize: { width: number; height: number } = { width: 1200, height: 800 };

	get canUndo(): boolean {
		return this.undoStack.length > 0;
	}

	get canRedo(): boolean {
		return this.redoStack.length > 0;
	}

	private captureSnapshot(): GraphHistorySnapshot {
		return {
			nodes: JSON.parse(JSON.stringify(this.activeGraph.nodes)) as DagNode[],
			edges: JSON.parse(JSON.stringify(this.activeGraph.edges)) as DagEdge[],
			nextNodeSeq: this.activeGraph.nextNodeSeq
		};
	}

	private clearHistory(): void {
		this.undoStack = [];
		this.redoStack = [];
		this.pendingDragSnapshot = null;
	}

	private pushHistorySnapshot(snapshot?: GraphHistorySnapshot): void {
		const snap = snapshot ?? this.captureSnapshot();
		const next = [...this.undoStack, snap];
		this.undoStack = next.length > MAX_HISTORY_SIZE ? next.slice(next.length - MAX_HISTORY_SIZE) : next;
		this.redoStack = [];
	}

	private restoreSnapshot(snap: GraphHistorySnapshot): void {
		const nodes = JSON.parse(JSON.stringify(snap.nodes)) as DagNode[];
		const edges = JSON.parse(JSON.stringify(snap.edges)) as DagEdge[];
		const validIds = new Set(nodes.map((n) => n.id));

		this.activeGraph.nodes = nodes;
		this.activeGraph.edges = edges;
		this.activeGraph.nextNodeSeq = snap.nextNodeSeq;
		this.activeGraph.updatedAt = new Date().toISOString();

		this.stagedItems = this.stagedItems.filter((i) => validIds.has(i.nodeId));
		if (this.liveSelection && !validIds.has(this.liveSelection.nodeId)) {
			this.liveSelection = null;
		}
		const nextAnchorPos: Record<string, AnchorRect> = {};
		for (const [key, val] of Object.entries(this.anchorPositions)) {
			const ownerId = key.split(':')[0];
			if (validIds.has(ownerId)) nextAnchorPos[key] = val;
		}
		this.anchorPositions = nextAnchorPos;
		const nextSizes: Record<string, NodeSize> = {};
		for (const [id, sz] of Object.entries(this.nodeSizes)) {
			if (validIds.has(id)) nextSizes[id] = sz;
		}
		this.nodeSizes = nextSizes;
		this.hoveredEdgeId = null;
		this.hoveredAnchorId = null;

		void this.persistImmediate();
	}

	beginNodeMove(): void {
		this.pendingDragSnapshot = this.captureSnapshot();
	}

	commitNodeMove(moved: boolean): void {
		if (moved && this.pendingDragSnapshot) {
			this.pushHistorySnapshot(this.pendingDragSnapshot);
			void this.persistImmediate();
		}
		this.pendingDragSnapshot = null;
	}

	undo(): boolean {
		if (this.undoStack.length === 0) return false;
		const target = this.undoStack[this.undoStack.length - 1];
		this.undoStack = this.undoStack.slice(0, -1);
		this.redoStack = [...this.redoStack, this.captureSnapshot()];
		this.restoreSnapshot(target);
		return true;
	}

	redo(): boolean {
		if (this.redoStack.length === 0) return false;
		const target = this.redoStack[this.redoStack.length - 1];
		this.redoStack = this.redoStack.slice(0, -1);
		const nextUndo = [...this.undoStack, this.captureSnapshot()];
		this.undoStack =
			nextUndo.length > MAX_HISTORY_SIZE
				? nextUndo.slice(nextUndo.length - MAX_HISTORY_SIZE)
				: nextUndo;
		this.restoreSnapshot(target);
		return true;
	}

	cancelViewportAnimation(): void {
		if (this.animRaf !== null) {
			cancelAnimationFrame(this.animRaf);
			this.animRaf = null;
		}
	}

	private animateViewportTo(target: Viewport, durationMs = 480): void {
		const goal: Viewport = {
			x: Math.round(target.x),
			y: Math.round(target.y),
			zoom: Math.min(2, Math.max(0.25, Math.round(target.zoom * 1000) / 1000))
		};
		this.cancelViewportAnimation();

		const start = { ...this.activeGraph.viewport };
		const dx = goal.x - start.x;
		const dy = goal.y - start.y;
		const dz = goal.zoom - start.zoom;

		if (
			typeof requestAnimationFrame !== 'function' ||
			durationMs <= 0 ||
			(Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(dz) < 0.002)
		) {
			this.activeGraph.viewport = goal;
			this.scheduleSave(400);
			return;
		}

		const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
		const step = (now: number) => {
			const elapsed = now - startTime;
			const t = Math.min(1, Math.max(0, elapsed / durationMs));
			const ease = 1 - Math.pow(1 - t, 3); // easeOutCubic

			if (t >= 1) {
				this.animRaf = null;
				this.activeGraph.viewport = goal;
				this.scheduleSave(300);
				return;
			}

			this.activeGraph.viewport = {
				x: start.x + dx * ease,
				y: start.y + dy * ease,
				zoom: start.zoom + dz * ease
			};
			this.animRaf = requestAnimationFrame(step);
		};

		this.animRaf = requestAnimationFrame(step);
	}

	setViewportContainerSize(width: number, height: number): void {
		if (width > 0 && height > 0) {
			this.viewportSize = { width, height };
		}
	}

	showToast(message: string, kind: ToastItem['kind'] = 'info', durationMs = 2800): void {
		const id = makeId('toast');
		this.toasts = [...this.toasts.slice(-3), { id, message, kind }];
		setTimeout(() => {
			this.toasts = this.toasts.filter((t) => t.id !== id);
		}, durationMs);
	}

	logToolCall(
		toolName: string,
		args: unknown,
		result: unknown,
		ok: boolean,
		durationMs: number
	): void {
		const entry: ToolLogEntry = {
			id: makeId('log'),
			timestamp: new Date().toISOString(),
			toolName,
			args,
			result,
			ok,
			durationMs: Math.round(durationMs * 10) / 10
		};
		this.toolLogs = [entry, ...this.toolLogs].slice(0, 80);
	}

	clearToolLogs(): void {
		this.toolLogs = [];
	}

	private async persistImmediate(): Promise<void> {
		if (this.saveTimer) {
			clearTimeout(this.saveTimer);
			this.saveTimer = null;
		}
		if (!this.isLoaded) return;
		this.saveStatus = 'saving';
		try {
			const updated = await opfsStorage.saveGraph(this.activeGraph);
			this.graphs = updated;
			this.saveStatus = 'saved';
			const est = await opfsStorage.getStorageEstimate();
			if (est) this.storageEstimate = est;
		} catch (err) {
			console.error('[NLChat] Save failed:', err);
			this.saveStatus = 'error';
			this.showToast('저장에 실패했습니다.', 'error');
		}
	}

	private scheduleSave(delayMs = 350): void {
		if (!this.isLoaded) return;
		if (this.saveTimer) clearTimeout(this.saveTimer);
		this.saveStatus = 'saving';
		this.saveTimer = setTimeout(() => {
			this.saveTimer = null;
			void this.persistImmediate();
		}, delayMs);
	}

	private normalizeLoadedGraph(doc: GraphDocument): GraphDocument {
		const needsClean = doc.nodes.some((n) => n.loading || n.streaming);
		if (!needsClean) return doc;
		return {
			...doc,
			nodes: doc.nodes.map((n) =>
				n.loading || n.streaming ? { ...n, loading: undefined, streaming: undefined } : n
			)
		};
	}

	async initFromStorage(): Promise<void> {
		const { backend, index } = await opfsStorage.init();
		this.storageBackend = backend;

		let loaded: GraphDocument | null = null;
		if (index.activeGraphId) {
			loaded = await opfsStorage.loadGraph(index.activeGraphId);
		}
		if (!loaded && index.graphs.length > 0) {
			loaded = await opfsStorage.loadGraph(index.graphs[0].id);
		}

		if (loaded) {
			this.activeGraph = this.normalizeLoadedGraph(loaded);
			this.graphs = index.graphs;
			this.isLoaded = true;
		} else {
			const starter = createStarterGraph('NLChat Workspace');
			this.activeGraph = starter;
			this.isLoaded = true;
			await opfsStorage.setActiveGraphId(starter.id);
			await this.persistImmediate();
		}

		const est = await opfsStorage.getStorageEstimate();
		if (est) this.storageEstimate = est;
	}

	async switchGraph(id: string): Promise<void> {
		if (id === this.activeGraph.id) return;
		const loaded = await opfsStorage.loadGraph(id);
		if (!loaded) {
			this.showToast('그래프를 불러오지 못했습니다.', 'error');
			return;
		}
		this.activeGraph = this.normalizeLoadedGraph(loaded);
		this.nodeSizes = {};
		this.anchorPositions = {};
		this.clearHistory();
		this.clearSelection();
		this.hoveredEdgeId = null;
		this.hoveredAnchorId = null;
		this.focusedNodeId = null;
		await opfsStorage.setActiveGraphId(id);
		this.showToast(`"${loaded.name}" 열림`, 'info');
	}

	async createGraph(name: string, withStarter = false): Promise<void> {
		const trimmed = name.trim() || (withStarter ? 'Demo Workspace' : 'Untitled Graph');
		const doc = withStarter ? createStarterGraph(trimmed) : createEmptyGraph(trimmed);
		this.activeGraph = doc;
		this.nodeSizes = {};
		this.anchorPositions = {};
		this.clearHistory();
		this.clearSelection();
		await opfsStorage.setActiveGraphId(doc.id);
		await this.persistImmediate();
		this.showToast(`새 그래프 "${trimmed}" 생성`, 'success');
	}

	async renameGraph(id: string, newName: string): Promise<void> {
		const trimmed = newName.trim();
		if (!trimmed) return;
		if (this.activeGraph.id === id) {
			this.activeGraph.name = trimmed;
			this.activeGraph.updatedAt = new Date().toISOString();
			await this.persistImmediate();
			return;
		}
		const loaded = await opfsStorage.loadGraph(id);
		if (!loaded) return;
		loaded.name = trimmed;
		loaded.updatedAt = new Date().toISOString();
		this.graphs = await opfsStorage.saveGraph(loaded);
	}

	async deleteGraph(id: string): Promise<void> {
		const idx = await opfsStorage.deleteGraph(id);
		this.graphs = idx.graphs;
		if (this.activeGraph.id === id) {
			let next: GraphDocument | null = null;
			if (idx.activeGraphId) {
				next = await opfsStorage.loadGraph(idx.activeGraphId);
			}
			if (!next) {
				next = createStarterGraph('NLChat Workspace');
				this.activeGraph = next;
				this.clearHistory();
				await opfsStorage.setActiveGraphId(next.id);
				await this.persistImmediate();
			} else {
				this.activeGraph = next;
				this.nodeSizes = {};
				this.anchorPositions = {};
				this.clearHistory();
				this.clearSelection();
			}
		}
		this.showToast('그래프가 삭제되었습니다.', 'info');
	}

	async importGraphDoc(doc: GraphDocument): Promise<void> {
		this.activeGraph = this.normalizeLoadedGraph(doc);
		this.nodeSizes = {};
		this.anchorPositions = {};
		this.clearHistory();
		this.clearSelection();
		await opfsStorage.setActiveGraphId(doc.id);
		await this.persistImmediate();
		this.showToast(`"${doc.name}" 가져오기 완료`, 'success');
	}

	// -------- Node measurements --------
	reportNodeSize(nodeId: string, width: number, height: number): void {
		const cur = this.nodeSizes[nodeId];
		if (cur && Math.abs(cur.width - width) < 1 && Math.abs(cur.height - height) < 1) return;
		this.nodeSizes = { ...this.nodeSizes, [nodeId]: { width, height } };
		if (this.pendingFocusNodeId === nodeId) {
			this.pendingFocusNodeId = null;
			this.focusNode(nodeId, { fitReading: true, animate: true });
		}
	}

	reportAnchorPositions(nodeId: string, rects: Record<string, AnchorRect>): void {
		const prefix = `${nodeId}:`;
		let changed = false;

		for (const key of Object.keys(this.anchorPositions)) {
			if (key.startsWith(prefix) && !(key.slice(prefix.length) in rects)) {
				changed = true;
				break;
			}
		}

		if (!changed) {
			for (const [ancId, r] of Object.entries(rects)) {
				const cur = this.anchorPositions[`${prefix}${ancId}`];
				if (
					!cur ||
					Math.abs(cur.left - r.left) > 0.5 ||
					Math.abs(cur.right - r.right) > 0.5 ||
					Math.abs(cur.top - r.top) > 0.5 ||
					Math.abs(cur.bottom - r.bottom) > 0.5 ||
					Math.abs(cur.midY - r.midY) > 0.5
				) {
					changed = true;
					break;
				}
			}
		}

		if (!changed) return;
		const next: Record<string, AnchorRect> = {};
		for (const [key, val] of Object.entries(this.anchorPositions)) {
			if (!key.startsWith(prefix)) next[key] = val;
		}
		for (const [ancId, r] of Object.entries(rects)) {
			next[`${prefix}${ancId}`] = r;
		}
		this.anchorPositions = next;
	}

	// -------- Selection / Context Basket --------
	get hasAnyTextSelection(): boolean {
		return this.stagedItems.some((i) => i.kind === 'text');
	}

	get activeComposerNodeId(): string | null {
		if (
			this.liveSelection &&
			this.activeGraph.nodes.some((n) => n.id === this.liveSelection!.nodeId)
		) {
			return this.liveSelection.nodeId;
		}
		for (let i = this.stagedItems.length - 1; i >= 0; i--) {
			const nodeId = this.stagedItems[i].nodeId;
			if (this.activeGraph.nodes.some((n) => n.id === nodeId)) {
				return nodeId;
			}
		}
		return null;
	}

	get contextLineage(): { ancestorNodeIds: Set<string>; edgeIds: Set<string> } {
		const startIds: string[] = [];
		for (const item of this.stagedItems) {
			startIds.push(item.nodeId);
		}
		if (this.liveSelection) {
			startIds.push(this.liveSelection.nodeId);
		}
		if (startIds.length === 0) {
			return { ancestorNodeIds: new Set(), edgeIds: new Set() };
		}
		return getContextLineage(this.activeGraph.nodes, this.activeGraph.edges, startIds, 4);
	}

	selectWholeNode(nodeId: string, multi: boolean): void {
		this.liveSelection = null;
		const existing = this.stagedItems.find((i) => i.kind === 'node' && i.nodeId === nodeId);
		if (multi) {
			if (existing) {
				this.stagedItems = this.stagedItems.filter((i) => i.id !== existing.id);
			} else {
				this.stagedItems = [
					...this.stagedItems,
					{ id: makeId('sel'), kind: 'node', nodeId, createdAt: new Date().toISOString() }
				];
			}
			return;
		}
		this.stagedItems = [
			{ id: makeId('sel'), kind: 'node', nodeId, createdAt: new Date().toISOString() }
		];
	}

	setLiveSelection(sel: LiveTextSelection | null): void {
		this.liveSelection = sel;
	}

	private isSameAnchor(a: TextAnchor, b: TextAnchor): boolean {
		if (a.section !== b.section) return false;
		if (a.elementIndex !== undefined && b.elementIndex !== undefined) {
			return a.elementIndex === b.elementIndex;
		}
		if (a.quote !== b.quote) return false;
		if (a.startOffset !== undefined && b.startOffset !== undefined) {
			return a.startOffset === b.startOffset && a.endOffset === b.endOffset;
		}
		return true;
	}

	/**
	 * Selects or toggles a clicked HTML/SVG/math element anchor.
	 * `multi` (Shift + Click) toggles inside the existing basket; normal click replaces or toggles off if sole item.
	 */
	selectElementAnchor(nodeId: string, anchor: TextAnchor, multi: boolean): void {
		this.liveSelection = null;
		const existing = this.stagedItems.find(
			(item) =>
				item.kind === 'text' && item.nodeId === nodeId && this.isSameAnchor(item.anchor, anchor)
		);
		if (multi) {
			if (existing) {
				this.stagedItems = this.stagedItems.filter((i) => i.id !== existing.id);
			} else {
				this.stagedItems = [
					...this.stagedItems,
					{ id: makeId('sel'), kind: 'text', nodeId, anchor, createdAt: new Date().toISOString() }
				];
			}
			return;
		}

		if (existing && this.stagedItems.length === 1) {
			this.stagedItems = [];
			return;
		}
		this.stagedItems = [
			{ id: makeId('sel'), kind: 'text', nodeId, anchor, createdAt: new Date().toISOString() }
		];
	}

	pinLiveSelection(replace = false): boolean {
		if (!this.liveSelection) return false;
		const { nodeId, anchor } = this.liveSelection;
		if (replace) {
			this.stagedItems = [
				{ id: makeId('sel'), kind: 'text', nodeId, anchor, createdAt: new Date().toISOString() }
			];
			this.liveSelection = null;
			return true;
		}

		const exists = this.stagedItems.some(
			(item) => item.kind === 'text' && item.nodeId === nodeId && this.isSameAnchor(item.anchor, anchor)
		);
		if (!exists) {
			this.stagedItems = [
				...this.stagedItems,
				{ id: makeId('sel'), kind: 'text', nodeId, anchor, createdAt: new Date().toISOString() }
			];
		}
		this.liveSelection = null;
		return true;
	}

	toggleNodeSelection(nodeId: string): void {
		const existing = this.stagedItems.find((i) => i.kind === 'node' && i.nodeId === nodeId);
		if (existing) {
			this.stagedItems = this.stagedItems.filter((i) => i.id !== existing.id);
		} else {
			this.stagedItems = [
				...this.stagedItems,
				{ id: makeId('sel'), kind: 'node', nodeId, createdAt: new Date().toISOString() }
			];
		}
	}

	isNodeWholeSelected(nodeId: string): boolean {
		return this.stagedItems.some((i) => i.kind === 'node' && i.nodeId === nodeId);
	}

	hasNodeStagedText(nodeId: string): boolean {
		return (
			this.stagedItems.some((i) => i.kind === 'text' && i.nodeId === nodeId) ||
			this.liveSelection?.nodeId === nodeId
		);
	}

	removeStagedItem(id: string): void {
		this.stagedItems = this.stagedItems.filter((i) => i.id !== id);
	}

	clearSelection(): void {
		this.stagedItems = [];
		this.liveSelection = null;
	}

	/**
	 * Combines pinned staged items and any unpinned live selection, grouped by nodeId.
	 */
	getEffectiveSources(): EffectiveSource[] {
		const map = new Map<string, EffectiveSource>();
		const ensure = (nodeId: string): EffectiveSource => {
			let entry = map.get(nodeId);
			if (!entry) {
				entry = { nodeId, wholeNode: false, anchors: [] };
				map.set(nodeId, entry);
			}
			return entry;
		};

		for (const item of this.stagedItems) {
			if (!this.activeGraph.nodes.some((n) => n.id === item.nodeId)) continue;
			const entry = ensure(item.nodeId);
			if (item.kind === 'node') {
				entry.wholeNode = true;
			} else {
				if (!entry.anchors.some((a) => this.isSameAnchor(a, item.anchor))) {
					entry.anchors.push(item.anchor);
				}
			}
		}

		if (
			this.liveSelection &&
			this.activeGraph.nodes.some((n) => n.id === this.liveSelection!.nodeId)
		) {
			const entry = ensure(this.liveSelection.nodeId);
			if (!entry.anchors.some((a) => this.isSameAnchor(a, this.liveSelection!.anchor))) {
				entry.anchors.push(this.liveSelection.anchor);
			}
		}

		return [...map.values()];
	}

	// -------- Hover & Focus --------
	setHoveredEdge(edgeId: string | null, anchorId: string | null = null): void {
		this.hoveredEdgeId = edgeId;
		this.hoveredAnchorId = anchorId;
	}

	focusNode(
		nodeId: string,
		options?: {
			fitReading?: boolean;
			animate?: boolean;
			customSize?: { width: number; height: number };
		}
	): boolean {
		const node = this.activeGraph.nodes.find((n) => n.id === nodeId);
		if (!node) return false;

		const size = this.nodeSizes[nodeId] ?? {
			width: Math.max(node.width || 0, DEFAULT_NODE_WIDTH),
			height: node.collapsed ? 78 : DEFAULT_NODE_HEIGHT
		};
		const vw = options?.customSize?.width ?? this.viewportSize.width;
		const vh = options?.customSize?.height ?? this.viewportSize.height;
		const availW = Math.max(320, vw - (this.drawerOpen ? Math.min(390, vw * 0.45) : 0));
		const availH = vh;

		let zoom = this.activeGraph.viewport.zoom;
		let x: number;
		let y: number;

		if (options?.fitReading) {
			const maxFitZoom = Math.min((availW - 80) / size.width, (availH - 180) / size.height);
			zoom =
				maxFitZoom >= 0.85
					? Math.min(1.08, Math.max(0.95, Math.min(1.05, maxFitZoom)))
					: Math.max(0.55, maxFitZoom);
			zoom = Math.round(zoom * 1000) / 1000;

			x = (availW - size.width * zoom) / 2 - node.position.x * zoom;
			const renderedH = size.height * zoom;
			const topScreenY =
				renderedH <= availH - 190 ? Math.max(48, (availH - renderedH - 96) * 0.36) : 48;
			y = topScreenY - node.position.y * zoom;
		} else {
			const centerX = node.position.x + size.width / 2;
			const centerY = node.position.y + size.height / 2;
			x = availW / 2 - centerX * zoom;
			y = availH / 2 - centerY * zoom;
		}

		const shouldAnimate = options?.animate ?? true;
		if (shouldAnimate) {
			this.animateViewportTo({ x, y, zoom }, options?.fitReading ? 480 : 400);
		} else {
			this.cancelViewportAnimation();
			this.activeGraph.viewport = {
				x: Math.round(x),
				y: Math.round(y),
				zoom
			};
			this.scheduleSave(400);
		}

		this.focusedNodeId = nodeId;
		if (this.focusTimer) clearTimeout(this.focusTimer);
		this.focusTimer = setTimeout(() => {
			if (this.focusedNodeId === nodeId) this.focusedNodeId = null;
		}, 1800);
		return true;
	}

	// -------- Markdown payload helper --------
	private resolveMarkdownPayload(rawMarkdown: string, fallbackTitle: string) {
		const { frontmatter, body } = parseFrontmatter(rawMarkdown ?? '');
		const trimmedBody = body.trim();
		const { sanitizedHtml } = compileExtendedMarkdown(trimmedBody);
		const { cleanHtml, anchorsByTargetId } = extractInlineLinkAnchors(sanitizedHtml);
		const cleanMarkdown = stripInlineLinkMarkupFromMarkdown(trimmedBody).trim();
		const responseText = markdownToPlainText(cleanMarkdown);

		const headingMatch = cleanMarkdown.match(/^#{1,6}\s+(.+)$/m);
		const title =
			frontmatter.title?.trim() || headingMatch?.[1]?.trim() || fallbackTitle;
		const summary =
			frontmatter.summary?.trim() ||
			responseText.slice(0, 120).trim();
		const userPrompt = frontmatter.query?.trim() || '';

		return {
			title,
			summary,
			userPrompt,
			markdown: cleanMarkdown,
			responseHtml: cleanHtml,
			responseText,
			anchorsByTargetId
		};
	}

	// -------- Graph Mutations --------
	createNodeFromTool(input: CreateNodeInput): CreateNodeResult {
		const rawMarkdown = input.markdown ?? '';
		if (!rawMarkdown.trim()) {
			return { ok: false, error: 'markdown 내용이 비어 있습니다.' };
		}
		const payload = this.resolveMarkdownPayload(rawMarkdown, '새 대화 노드');
		if (!payload.markdown && !payload.responseHtml.trim()) {
			return { ok: false, error: 'markdown 본문이 비어 있습니다.' };
		}

		// Resolve parent sources
		const resolvedSources: EffectiveSource[] = [];
		const nodeMap = new Map(this.activeGraph.nodes.map((n) => [n.id, n]));

		if (input.effectiveSources && input.effectiveSources.length > 0) {
			for (const src of input.effectiveSources) {
				if (!nodeMap.has(src.nodeId)) continue;
				resolvedSources.push({
					nodeId: src.nodeId,
					wholeNode: src.wholeNode,
					anchors: src.anchors.map((a) => ({ ...a }))
				});
			}
		} else if (input.sources && input.sources.length > 0) {
			const grouped = new Map<string, EffectiveSource>();
			for (const src of input.sources) {
				const parent = nodeMap.get(src.nodeId);
				if (!parent) {
					return { ok: false, error: `부모 노드 "${src.nodeId}"를 찾을 수 없습니다.` };
				}
				let entry = grouped.get(src.nodeId);
				if (!entry) {
					entry = { nodeId: src.nodeId, wholeNode: false, anchors: [] };
					grouped.set(src.nodeId, entry);
				}
				if (src.wholeNode || !src.quotes || src.quotes.length === 0) {
					entry.wholeNode = true;
				}
				if (src.quotes && src.quotes.length > 0) {
					const section = src.section ?? 'response';
					const haystack = section === 'prompt' ? parent.userPrompt : parent.responseText;
					for (const rawQuote of src.quotes) {
						const quote = rawQuote.trim();
						if (!quote) continue;
						const found = findAnchorOffsetsInText(haystack, quote);
						entry.anchors.push({
							id: makeId('anc'),
							quote,
							startOffset: found?.start,
							endOffset: found?.end,
							prefix: found ? haystack.slice(Math.max(0, found.start - 32), found.start) || undefined : undefined,
							suffix: found ? haystack.slice(found.end, Math.min(haystack.length, found.end + 32)) || undefined : undefined,
							section
						});
					}
				}
			}
			resolvedSources.push(...grouped.values());
		} else if (input.useSelectedContext !== false) {
			resolvedSources.push(...this.getEffectiveSources());
		}

		// Allocate short sequential node ID (n1, n2, ...)
		let seq = this.activeGraph.nextNodeSeq;
		let newId = `n${seq}`;
		while (nodeMap.has(newId)) {
			seq++;
			newId = `n${seq}`;
		}
		this.activeGraph.nextNodeSeq = seq + 1;

		// Cycle check (always false for fresh ID, but explicit)
		for (const src of resolvedSources) {
			if (wouldCreateCycle(this.activeGraph.edges, src.nodeId, newId)) {
				return { ok: false, error: `순환 참조가 발생합니다: ${src.nodeId} -> ${newId}` };
			}
		}

		const parentIds = resolvedSources.map((s) => s.nodeId);
		const position =
			input.position ??
			computeNewNodePosition(
				this.activeGraph.nodes,
				this.activeGraph.edges,
				parentIds,
				this.nodeSizes
			);

		const now = new Date().toISOString();
		const newNode: DagNode = {
			id: newId,
			title: payload.title,
			summary: payload.summary,
			userPrompt: payload.userPrompt,
			markdown: payload.markdown,
			responseHtml: payload.responseHtml,
			responseText: payload.responseText,
			createdAt: now,
			updatedAt: now,
			position,
			width: DEFAULT_NODE_WIDTH
		};

		const newEdges: DagEdge[] = resolvedSources.map((src) => ({
			id: makeId('e'),
			fromNodeId: src.nodeId,
			toNodeId: newId,
			anchors: src.anchors.map((a) => ({ ...a, id: a.id || makeId('anc') })),
			createdAt: now
		}));

		this.pushHistorySnapshot();
		this.activeGraph.nodes = [...this.activeGraph.nodes, newNode];
		this.activeGraph.edges = [...this.activeGraph.edges, ...newEdges];
		this.activeGraph.updatedAt = now;

		const usedUiSelection =
			(input.effectiveSources && input.effectiveSources.length > 0) ||
			!input.sources ||
			input.sources.length === 0;
		if (input.clearSelectionAfter !== false && usedUiSelection) {
			this.clearSelection();
		}

		this.pendingFocusNodeId = newId;
		this.focusNode(newId, { fitReading: true, animate: true });
		void this.persistImmediate();

		return { ok: true, node: newNode, edges: newEdges, parentIds };
	}

	updateNode(input: UpdateNodeInput): { ok: boolean; error?: string; node?: DagNode } {
		const idx = this.activeGraph.nodes.findIndex((n) => n.id === input.nodeId);
		if (idx === -1) {
			return { ok: false, error: `노드 "${input.nodeId}"를 찾을 수 없습니다.` };
		}
		const current = this.activeGraph.nodes[idx];

		let updated: DagNode;
		if (typeof input.markdown === 'string') {
			const payload = this.resolveMarkdownPayload(input.markdown, current.title);
			updated = {
				...current,
				title: payload.title,
				summary: payload.summary || current.summary,
				userPrompt: payload.userPrompt || current.userPrompt,
				markdown: payload.markdown,
				responseHtml: payload.responseHtml,
				responseText: payload.responseText,
				updatedAt: new Date().toISOString()
			};
		} else if (typeof input.appendMarkdown === 'string') {
			const { frontmatter, body } = parseFrontmatter(input.appendMarkdown);
			const baseBody = current.markdown ?? '';
			const combined = baseBody ? `${baseBody}\n\n${body.trim()}` : body.trim();
			const payload = this.resolveMarkdownPayload(combined, current.title);
			updated = {
				...current,
				title: frontmatter.title?.trim() || current.title,
				summary: frontmatter.summary?.trim() || current.summary || payload.summary,
				userPrompt: frontmatter.query?.trim() || current.userPrompt,
				markdown: payload.markdown,
				responseHtml: payload.responseHtml,
				responseText: payload.responseText,
				updatedAt: new Date().toISOString()
			};
		} else {
			return { ok: false, error: 'markdown 또는 appendMarkdown 중 하나가 필요합니다.' };
		}

		this.pushHistorySnapshot();
		const nextNodes = [...this.activeGraph.nodes];
		nextNodes[idx] = updated;
		this.activeGraph.nodes = nextNodes;
		this.activeGraph.updatedAt = updated.updatedAt;
		void this.persistImmediate();

		return { ok: true, node: updated };
	}

	mergeNodesFromTool(input: MergeNodesInput): MergeNodesResult {
		const rawIds =
			input.sourceNodeIds && input.sourceNodeIds.length > 0
				? input.sourceNodeIds
				: this.getEffectiveSources().map((s) => s.nodeId);
		const sourceNodeIds = [...new Set(rawIds.map((id) => id.trim()).filter(Boolean))];

		if (sourceNodeIds.length < 2) {
			return { ok: false, error: '병합하려면 최소 2개의 서로 다른 노드가 필요합니다.' };
		}

		const nodeMap = new Map(this.activeGraph.nodes.map((n) => [n.id, n]));
		const sourceNodes: DagNode[] = [];
		for (const id of sourceNodeIds) {
			const node = nodeMap.get(id);
			if (!node) {
				return { ok: false, error: `노드 "${id}"를 찾을 수 없습니다.` };
			}
			sourceNodes.push(node);
		}

		const blockers = findIntermediateCycleNodes(this.activeGraph.edges, sourceNodeIds);
		if (blockers.length > 0) {
			return {
				ok: false,
				error: `중간 노드(${blockers.join(', ')})가 사이에 있어 순환이 발생합니다. 중간 노드도 함께 선택해 병합하세요.`
			};
		}

		if (!(input.markdown ?? '').trim()) {
			return { ok: false, error: 'markdown 내용이 비어 있습니다.' };
		}
		const payload = this.resolveMarkdownPayload(input.markdown, '병합된 노드');
		const { cleanHtml, anchorsByTargetId } = {
			cleanHtml: payload.responseHtml,
			anchorsByTargetId: payload.anchorsByTargetId
		};
		const responseText = payload.responseText;
		const title = payload.title;
		const userPrompt = payload.userPrompt;

		// Allocate new node ID
		let seq = this.activeGraph.nextNodeSeq;
		let newId = `n${seq}`;
		while (nodeMap.has(newId)) {
			seq++;
			newId = `n${seq}`;
		}
		this.activeGraph.nextNodeSeq = seq + 1;

		// Position at average X and average Y of merged source nodes
		const avgX = Math.round(
			sourceNodes.reduce((sum, n) => sum + n.position.x, 0) / sourceNodes.length
		);
		const avgY = Math.round(
			sourceNodes.reduce((sum, n) => sum + n.position.y, 0) / sourceNodes.length
		);

		const now = new Date().toISOString();
		const newNode: DagNode = {
			id: newId,
			title,
			summary: payload.summary,
			userPrompt,
			markdown: payload.markdown,
			responseHtml: cleanHtml,
			responseText,
			createdAt: now,
			updatedAt: now,
			position: { x: avgX, y: avgY },
			width: Math.max(DEFAULT_NODE_WIDTH, ...sourceNodes.map((n) => n.width || DEFAULT_NODE_WIDTH))
		};

		const sourceSet = new Set(sourceNodeIds);
		const keptEdges: DagEdge[] = [];
		const incomingByFrom = new Map<string, TextAnchor[]>();
		const outgoingOldByTo = new Map<string, TextAnchor[]>();

		for (const edge of this.activeGraph.edges) {
			const fromIn = sourceSet.has(edge.fromNodeId);
			const toIn = sourceSet.has(edge.toNodeId);
			if (!fromIn && !toIn) {
				keptEdges.push(edge);
			} else if (fromIn && toIn) {
				// Drop internal edges between merged nodes to avoid self-loops
				continue;
			} else if (!fromIn && toIn) {
				let list = incomingByFrom.get(edge.fromNodeId);
				if (!list) {
					list = [];
					incomingByFrom.set(edge.fromNodeId, list);
				}
				for (const anc of edge.anchors) {
					if (!list.some((existing) => this.isSameAnchor(existing, anc))) {
						list.push({ ...anc });
					}
				}
			} else {
				let list = outgoingOldByTo.get(edge.toNodeId);
				if (!list) {
					list = [];
					outgoingOldByTo.set(edge.toNodeId, list);
				}
				for (const anc of edge.anchors) {
					if (!list.some((existing) => this.isSameAnchor(existing, anc))) {
						list.push({ ...anc });
					}
				}
			}
		}

		const incomingEdges: DagEdge[] = [];
		for (const [fromNodeId, anchors] of incomingByFrom.entries()) {
			incomingEdges.push({
				id: makeId('e'),
				fromNodeId,
				toNodeId: newId,
				anchors,
				createdAt: now
			});
		}

		const outgoingEdges: DagEdge[] = [];
		const remappedTargetIds: string[] = [];
		for (const [toNodeId, oldAnchors] of outgoingOldByTo.entries()) {
			const inlineAnchors = anchorsByTargetId[toNodeId];
			if (inlineAnchors && inlineAnchors.length > 0) {
				outgoingEdges.push({
					id: makeId('e'),
					fromNodeId: newId,
					toNodeId,
					anchors: inlineAnchors,
					createdAt: now
				});
				remappedTargetIds.push(toNodeId);
				continue;
			}

			// Fallback: verbatim match of original anchor quotes in the merged responseText
			const matched: TextAnchor[] = [];
			for (const oldAnc of oldAnchors) {
				const q = oldAnc.quote.trim();
				if (!q || oldAnc.elementTag === 'svg') continue;
				const found = findAnchorOffsetsInText(responseText, q);
				if (found) {
					matched.push({
						id: makeId('anc'),
						quote: q,
						startOffset: found.start,
						endOffset: found.end,
						prefix: responseText.slice(Math.max(0, found.start - 32), found.start) || undefined,
						suffix:
							responseText.slice(found.end, Math.min(responseText.length, found.end + 32)) ||
							undefined,
						section: 'response'
					});
				}
			}
			outgoingEdges.push({
				id: makeId('e'),
				fromNodeId: newId,
				toNodeId,
				anchors: matched,
				createdAt: now
			});
			if (matched.length > 0) remappedTargetIds.push(toNodeId);
		}

		// Replace nodes and edges
		this.pushHistorySnapshot();
		this.activeGraph.nodes = [
			...this.activeGraph.nodes.filter((n) => !sourceSet.has(n.id)),
			newNode
		];
		this.activeGraph.edges = [...keptEdges, ...incomingEdges, ...outgoingEdges];
		this.activeGraph.updatedAt = now;

		const nextSizes = { ...this.nodeSizes };
		for (const id of sourceSet) delete nextSizes[id];
		this.nodeSizes = nextSizes;
		const nextAnchorPos: Record<string, AnchorRect> = {};
		for (const [key, val] of Object.entries(this.anchorPositions)) {
			const ownerId = key.split(':')[0];
			if (!sourceSet.has(ownerId)) nextAnchorPos[key] = val;
		}
		this.anchorPositions = nextAnchorPos;

		if (input.clearSelectionAfter !== false) {
			this.clearSelection();
		} else {
			this.stagedItems = this.stagedItems.filter((i) => !sourceSet.has(i.nodeId));
			if (this.liveSelection && sourceSet.has(this.liveSelection.nodeId)) {
				this.liveSelection = null;
			}
		}

		this.pendingFocusNodeId = newId;
		this.focusNode(newId, { fitReading: true, animate: true });
		void this.persistImmediate();

		return {
			ok: true,
			node: newNode,
			mergedNodeIds: sourceNodeIds,
			incomingCount: incomingEdges.length,
			outgoingCount: outgoingEdges.length,
			remappedTargetIds
		};
	}

	deleteNode(nodeId: string): boolean {
		const exists = this.activeGraph.nodes.some((n) => n.id === nodeId);
		if (!exists) return false;
		this.pushHistorySnapshot();
		this.activeGraph.nodes = this.activeGraph.nodes.filter((n) => n.id !== nodeId);
		this.activeGraph.edges = this.activeGraph.edges.filter(
			(e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId
		);
		this.stagedItems = this.stagedItems.filter((i) => i.nodeId !== nodeId);
		if (this.liveSelection?.nodeId === nodeId) this.liveSelection = null;
		const nextSizes = { ...this.nodeSizes };
		delete nextSizes[nodeId];
		this.nodeSizes = nextSizes;
		const ancPrefix = `${nodeId}:`;
		const nextAnchorPos: Record<string, AnchorRect> = {};
		for (const [key, val] of Object.entries(this.anchorPositions)) {
			if (!key.startsWith(ancPrefix)) nextAnchorPos[key] = val;
		}
		this.anchorPositions = nextAnchorPos;
		this.activeGraph.updatedAt = new Date().toISOString();
		void this.persistImmediate();
		return true;
	}

	// -------- Wiki link / placeholder node lifecycle --------
	findNodeByWikiTarget(target: string): DagNode | null {
		const key = target.trim().toLowerCase();
		if (!key) return null;
		return (
			this.activeGraph.nodes.find((n) => (n.wikiTarget ?? '').trim().toLowerCase() === key) ??
			this.activeGraph.nodes.find((n) => n.title.trim().toLowerCase() === key) ??
			null
		);
	}

	linkExistingNodeFromWiki(
		fromNodeId: string,
		targetNodeId: string,
		anchor: TextAnchor
	): { ok: boolean; linked: boolean } {
		const target = this.activeGraph.nodes.find((n) => n.id === targetNodeId);
		if (!target) return { ok: false, linked: false };

		const alreadyLinked = this.activeGraph.edges.some(
			(e) => e.fromNodeId === fromNodeId && e.toNodeId === targetNodeId
		);
		if (
			alreadyLinked ||
			fromNodeId === targetNodeId ||
			wouldCreateCycle(this.activeGraph.edges, fromNodeId, targetNodeId)
		) {
			this.focusNode(targetNodeId, { fitReading: true, animate: true });
			return { ok: true, linked: false };
		}

		const now = new Date().toISOString();
		const newEdge: DagEdge = {
			id: makeId('e'),
			fromNodeId,
			toNodeId: targetNodeId,
			anchors: [{ ...anchor, id: anchor.id || makeId('anc') }],
			createdAt: now
		};
		this.pushHistorySnapshot();
		this.activeGraph.edges = [...this.activeGraph.edges, newEdge];
		this.activeGraph.updatedAt = now;
		this.focusNode(targetNodeId, { fitReading: true, animate: true });
		void this.persistImmediate();
		return { ok: true, linked: true };
	}

	createWikiPlaceholderNode(input: {
		fromNodeId: string;
		target: string;
		label: string;
		anchor: TextAnchor;
	}): { ok: boolean; node?: DagNode; edge?: DagEdge; error?: string } {
		const parent = this.activeGraph.nodes.find((n) => n.id === input.fromNodeId);
		if (!parent) {
			return { ok: false, error: `부모 노드 "${input.fromNodeId}"를 찾을 수 없습니다.` };
		}

		const nodeMap = new Map(this.activeGraph.nodes.map((n) => [n.id, n]));
		let seq = this.activeGraph.nextNodeSeq;
		let newId = `n${seq}`;
		while (nodeMap.has(newId)) {
			seq++;
			newId = `n${seq}`;
		}
		this.activeGraph.nextNodeSeq = seq + 1;

		const position = computeNewNodePosition(
			this.activeGraph.nodes,
			this.activeGraph.edges,
			[input.fromNodeId],
			this.nodeSizes
		);
		const now = new Date().toISOString();
		const newNode: DagNode = {
			id: newId,
			title: input.target,
			wikiTarget: input.target,
			summary: '',
			userPrompt: `${input.target}에 대해 설명해줘`,
			markdown: '',
			responseHtml: '',
			responseText: '',
			createdAt: now,
			updatedAt: now,
			position,
			width: DEFAULT_NODE_WIDTH,
			loading: true
		};
		const newEdge: DagEdge = {
			id: makeId('e'),
			fromNodeId: input.fromNodeId,
			toNodeId: newId,
			anchors: [{ ...input.anchor, id: input.anchor.id || makeId('anc') }],
			createdAt: now
		};

		this.pushHistorySnapshot();
		this.activeGraph.nodes = [...this.activeGraph.nodes, newNode];
		this.activeGraph.edges = [...this.activeGraph.edges, newEdge];
		this.activeGraph.updatedAt = now;
		this.pendingFocusNodeId = newId;
		this.focusNode(newId, { fitReading: true, animate: true });
		void this.persistImmediate();
		return { ok: true, node: newNode, edge: newEdge };
	}

	fillPlaceholderNode(
		nodeId: string,
		rawMarkdown: string
	): { ok: boolean; node?: DagNode; error?: string } {
		const idx = this.activeGraph.nodes.findIndex((n) => n.id === nodeId);
		if (idx === -1) {
			return { ok: false, error: `노드 "${nodeId}"를 찾을 수 없습니다.` };
		}
		const current = this.activeGraph.nodes[idx];
		const payload = this.resolveMarkdownPayload(rawMarkdown, current.wikiTarget || current.title);
		const updated: DagNode = {
			...current,
			title: payload.title,
			summary: payload.summary,
			userPrompt: payload.userPrompt || current.userPrompt,
			markdown: payload.markdown,
			responseHtml: payload.responseHtml,
			responseText: payload.responseText,
			loading: undefined,
			updatedAt: new Date().toISOString()
		};
		const nextNodes = [...this.activeGraph.nodes];
		nextNodes[idx] = updated;
		this.activeGraph.nodes = nextNodes;
		this.activeGraph.updatedAt = updated.updatedAt;
		this.pendingFocusNodeId = nodeId;
		this.focusNode(nodeId, { fitReading: true, animate: true });
		void this.persistImmediate();
		return { ok: true, node: updated };
	}

	createStreamingNode(input: {
		title: string;
		userPrompt: string;
		effectiveSources?: EffectiveSource[];
		wikiTarget?: string;
		selectAfter?: boolean;
		position?: NodePosition;
	}): { ok: boolean; node?: DagNode; edges?: DagEdge[]; error?: string } {
		const nodeMap = new Map(this.activeGraph.nodes.map((n) => [n.id, n]));
		const resolvedSources: EffectiveSource[] = [];
		if (input.effectiveSources && input.effectiveSources.length > 0) {
			for (const src of input.effectiveSources) {
				if (!nodeMap.has(src.nodeId)) continue;
				resolvedSources.push({
					nodeId: src.nodeId,
					wholeNode: src.wholeNode,
					anchors: src.anchors.map((a) => ({ ...a }))
				});
			}
		}

		let seq = this.activeGraph.nextNodeSeq;
		let newId = `n${seq}`;
		while (nodeMap.has(newId)) {
			seq++;
			newId = `n${seq}`;
		}
		this.activeGraph.nextNodeSeq = seq + 1;

		const parentIds = resolvedSources.map((s) => s.nodeId);
		const position =
			input.position ??
			computeNewNodePosition(
				this.activeGraph.nodes,
				this.activeGraph.edges,
				parentIds,
				this.nodeSizes
			);
		const now = new Date().toISOString();
		const newNode: DagNode = {
			id: newId,
			title: input.title,
			summary: '',
			userPrompt: input.userPrompt,
			markdown: '',
			responseHtml: '',
			responseText: '',
			createdAt: now,
			updatedAt: now,
			position,
			width: DEFAULT_NODE_WIDTH,
			loading: true,
			streaming: true,
			...(input.wikiTarget ? { wikiTarget: input.wikiTarget } : {})
		};
		const newEdges: DagEdge[] = resolvedSources.map((src) => ({
			id: makeId('e'),
			fromNodeId: src.nodeId,
			toNodeId: newId,
			anchors: src.anchors.map((a) => ({ ...a, id: a.id || makeId('anc') })),
			createdAt: now
		}));

		this.pushHistorySnapshot();
		this.activeGraph.nodes = [...this.activeGraph.nodes, newNode];
		this.activeGraph.edges = [...this.activeGraph.edges, ...newEdges];
		this.activeGraph.updatedAt = now;

		if (input.selectAfter !== false) {
			this.selectWholeNode(newId, false);
		}
		this.pendingFocusNodeId = newId;
		this.focusNode(newId, { fitReading: true, animate: true });
		void this.persistImmediate();
		return { ok: true, node: newNode, edges: newEdges };
	}

	updateStreamingNode(
		nodeId: string,
		patch: { title?: string; summary?: string; userPrompt?: string; markdown?: string }
	): void {
		const node = this.activeGraph.nodes.find((n) => n.id === nodeId);
		if (!node) return;
		if (patch.title) node.title = patch.title;
		if (patch.summary !== undefined) node.summary = patch.summary;
		if (patch.userPrompt) node.userPrompt = patch.userPrompt;
		if (patch.markdown !== undefined) {
			node.markdown = patch.markdown;
			node.loading = patch.markdown.trim().length === 0;
		}
		node.streaming = true;
		node.updatedAt = new Date().toISOString();
	}

	finalizeStreamingNode(
		nodeId: string,
		rawMarkdown: string
	): { ok: boolean; node?: DagNode; error?: string } {
		const idx = this.activeGraph.nodes.findIndex((n) => n.id === nodeId);
		if (idx === -1) {
			return { ok: false, error: `노드 "${nodeId}"를 찾을 수 없습니다.` };
		}
		const current = this.activeGraph.nodes[idx];
		const payload = this.resolveMarkdownPayload(rawMarkdown, current.wikiTarget || current.title);
		const updated: DagNode = {
			...current,
			title: payload.title,
			summary: payload.summary,
			userPrompt: payload.userPrompt || current.userPrompt,
			markdown: payload.markdown,
			responseHtml: payload.responseHtml,
			responseText: payload.responseText,
			loading: undefined,
			streaming: undefined,
			updatedAt: new Date().toISOString()
		};
		const nextNodes = [...this.activeGraph.nodes];
		nextNodes[idx] = updated;
		this.activeGraph.nodes = nextNodes;
		this.activeGraph.updatedAt = updated.updatedAt;
		void this.persistImmediate();
		return { ok: true, node: updated };
	}

	removePlaceholderNode(nodeId: string, force = false): void {
		const node = this.activeGraph.nodes.find((n) => n.id === nodeId);
		if (!node || (!force && !node.loading && !node.streaming)) return;
		this.activeGraph.nodes = this.activeGraph.nodes.filter((n) => n.id !== nodeId);
		this.activeGraph.edges = this.activeGraph.edges.filter(
			(e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId
		);
		this.stagedItems = this.stagedItems.filter((i) => i.nodeId !== nodeId);
		if (this.liveSelection?.nodeId === nodeId) this.liveSelection = null;
		const nextSizes = { ...this.nodeSizes };
		delete nextSizes[nodeId];
		this.nodeSizes = nextSizes;
		const ancPrefix = `${nodeId}:`;
		const nextAnchorPos: Record<string, AnchorRect> = {};
		for (const [key, val] of Object.entries(this.anchorPositions)) {
			if (!key.startsWith(ancPrefix)) nextAnchorPos[key] = val;
		}
		this.anchorPositions = nextAnchorPos;
		this.activeGraph.updatedAt = new Date().toISOString();
		void this.persistImmediate();
	}

	moveNode(nodeId: string, x: number, y: number): void {
		const node = this.activeGraph.nodes.find((n) => n.id === nodeId);
		if (!node) return;
		node.position = { x: Math.round(x), y: Math.round(y) };
		this.activeGraph.updatedAt = new Date().toISOString();
		this.scheduleSave(300);
	}

	toggleCollapseNode(nodeId: string): void {
		const node = this.activeGraph.nodes.find((n) => n.id === nodeId);
		if (!node) return;
		this.pushHistorySnapshot();
		node.collapsed = !node.collapsed;
		this.activeGraph.updatedAt = new Date().toISOString();
		this.scheduleSave(250);
	}

	setViewport(viewport: Viewport, persist = true): void {
		this.cancelViewportAnimation();
		this.activeGraph.viewport = {
			x: Math.round(viewport.x),
			y: Math.round(viewport.y),
			zoom: Math.min(2, Math.max(0.25, Math.round(viewport.zoom * 1000) / 1000))
		};
		if (persist) this.scheduleSave(400);
	}

	runAutoLayout(): void {
		if (this.activeGraph.nodes.length === 0) return;
		this.pushHistorySnapshot();
		const positions = autoLayoutDag(
			this.activeGraph.nodes,
			this.activeGraph.edges,
			this.nodeSizes
		);
		for (const node of this.activeGraph.nodes) {
			if (positions[node.id]) {
				node.position = positions[node.id];
			}
		}
		this.activeGraph.updatedAt = new Date().toISOString();
		this.fitView();
		void this.persistImmediate();
	}

	fitView(): void {
		const nodes = this.activeGraph.nodes;
		if (nodes.length === 0) {
			this.setViewport({ x: 0, y: 0, zoom: 1 });
			return;
		}
		let minX = Infinity;
		let minY = Infinity;
		let maxX = -Infinity;
		let maxY = -Infinity;
		for (const n of nodes) {
			const s = this.nodeSizes[n.id] ?? {
				width: Math.max(n.width || 0, DEFAULT_NODE_WIDTH),
				height: n.collapsed ? 78 : DEFAULT_NODE_HEIGHT
			};
			minX = Math.min(minX, n.position.x);
			minY = Math.min(minY, n.position.y);
			maxX = Math.max(maxX, n.position.x + s.width);
			maxY = Math.max(maxY, n.position.y + s.height);
		}
		const pad = 80;
		const contentW = Math.max(200, maxX - minX);
		const contentH = Math.max(160, maxY - minY);
		const availW = Math.max(300, this.viewportSize.width - pad * 2);
		const availH = Math.max(240, this.viewportSize.height - 96 - pad);
		const zoom = Math.min(1.05, Math.max(0.25, Math.min(availW / contentW, availH / contentH)));
		const x = Math.round((this.viewportSize.width - contentW * zoom) / 2 - minX * zoom);
		const y = Math.round((this.viewportSize.height - contentH * zoom) / 2 - minY * zoom);
		this.animateViewportTo({ x, y, zoom }, 420);
	}
}

export const graphStore = new GraphStore();
