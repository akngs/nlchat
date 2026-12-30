export type AnchorSection = 'prompt' | 'response';

export interface TextAnchor {
	id: string;
	quote: string;
	prefix?: string;
	suffix?: string;
	startOffset?: number;
	endOffset?: number;
	section: AnchorSection;
	elementIndex?: number;
	elementTag?: string;
	/** Sanitized outerHTML captured when clicking an <svg> element */
	elementHtml?: string;
}

export interface NodePosition {
	x: number;
	y: number;
}

export interface NodeSize {
	width: number;
	height: number;
}

export interface AnchorRect {
	left: number;
	right: number;
	top: number;
	bottom: number;
	midY: number;
}

export interface DagNode {
	id: string;
	title: string;
	summary: string;
	userPrompt: string;
	/** Extended Markdown body (without YAML frontmatter) */
	markdown?: string;
	/** Compiled fallback HTML (also used for legacy OPFS nodes) */
	responseHtml: string;
	responseText: string;
	createdAt: string;
	updatedAt: string;
	position: NodePosition;
	width: number;
	collapsed?: boolean;
	/** True while content is being generated just-in-time (e.g., from a clicked [[wiki link]]) */
	loading?: boolean;
	/** True while SSE response tokens are actively streaming into this node */
	streaming?: boolean;
	/** Canonical [[wiki link]] target name associated with this node */
	wikiTarget?: string;
}

export interface DagEdge {
	id: string;
	fromNodeId: string;
	toNodeId: string;
	/** 0 anchors = whole parent node referenced; 1+ = specific text excerpts from parent */
	anchors: TextAnchor[];
	createdAt: string;
}

export interface Viewport {
	x: number;
	y: number;
	zoom: number;
}

export interface GraphDocument {
	version: 1;
	id: string;
	name: string;
	createdAt: string;
	updatedAt: string;
	nextNodeSeq: number;
	nodes: DagNode[];
	edges: DagEdge[];
	viewport: Viewport;
}

export interface GraphMeta {
	id: string;
	name: string;
	createdAt: string;
	updatedAt: string;
	nodeCount: number;
}

export interface GraphIndex {
	version: 1;
	activeGraphId: string | null;
	graphs: GraphMeta[];
}

export type StagedSelectionItem =
	| {
			id: string;
			kind: 'node';
			nodeId: string;
			createdAt: string;
	  }
	| {
			id: string;
			kind: 'text';
			nodeId: string;
			anchor: TextAnchor;
			createdAt: string;
	  };

export interface SelectionRect {
	top: number;
	left: number;
	width: number;
	height: number;
}

export interface LiveTextSelection {
	nodeId: string;
	anchor: TextAnchor;
	rect: SelectionRect;
}

export interface EffectiveSource {
	nodeId: string;
	wholeNode: boolean;
	anchors: TextAnchor[];
}

export interface ToolLogEntry {
	id: string;
	timestamp: string;
	toolName: string;
	args: unknown;
	result: unknown;
	ok: boolean;
	durationMs: number;
}

export interface CreateNodeSourceInput {
	nodeId: string;
	wholeNode?: boolean;
	quotes?: string[];
	section?: AnchorSection;
}

export interface CreateNodeInput {
	markdown: string;
	useSelectedContext?: boolean;
	sources?: CreateNodeSourceInput[];
	effectiveSources?: EffectiveSource[];
	clearSelectionAfter?: boolean;
	position?: NodePosition;
}

export interface UpdateNodeInput {
	nodeId: string;
	markdown?: string;
	appendMarkdown?: string;
}

export interface MergeNodesInput {
	sourceNodeIds?: string[];
	markdown: string;
	clearSelectionAfter?: boolean;
}

export type StorageBackend = 'opfs' | 'localStorage';
export type WebMcpStatus = 'checking' | 'document' | 'navigator' | 'unsupported';
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';
