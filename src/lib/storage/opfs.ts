import { makeId } from '$lib/dag/dag';
import type { GraphDocument, GraphIndex, GraphMeta, StorageBackend } from '$lib/types/graph';

const OPFS_ROOT_DIR = 'nlchat';
const OPFS_GRAPHS_DIR = 'graphs';
const OPFS_INDEX_FILE = 'index.json';

const LS_INDEX_KEY = 'nlchat:index';
const LS_GRAPH_PREFIX = 'nlchat:graph:';

function emptyIndex(): GraphIndex {
	return { version: 1, activeGraphId: null, graphs: [] };
}

function toMeta(doc: GraphDocument): GraphMeta {
	return {
		id: doc.id,
		name: doc.name,
		createdAt: doc.createdAt,
		updatedAt: doc.updatedAt,
		nodeCount: doc.nodes.length
	};
}

class OpfsStorageImpl {
	private backend: StorageBackend = 'localStorage';
	private rootDir: FileSystemDirectoryHandle | null = null;
	private graphsDir: FileSystemDirectoryHandle | null = null;
	private writeQueues = new Map<string, Promise<void>>();
	private indexQueue: Promise<void> = Promise.resolve();
	private initialized = false;

	async init(): Promise<{ backend: StorageBackend; index: GraphIndex }> {
		if (this.initialized) {
			return { backend: this.backend, index: await this.readIndex() };
		}

		if (
			typeof navigator !== 'undefined' &&
			navigator.storage &&
			typeof navigator.storage.getDirectory === 'function'
		) {
			try {
				const opfsRoot = await navigator.storage.getDirectory();
				this.rootDir = await opfsRoot.getDirectoryHandle(OPFS_ROOT_DIR, { create: true });
				this.graphsDir = await this.rootDir.getDirectoryHandle(OPFS_GRAPHS_DIR, { create: true });
				this.backend = 'opfs';
				this.initialized = true;
				const index = await this.readIndex();
				return { backend: this.backend, index };
			} catch (err) {
				console.warn('[NLChat] OPFS unavailable, falling back to localStorage:', err);
			}
		}

		this.backend = 'localStorage';
		this.rootDir = null;
		this.graphsDir = null;
		this.initialized = true;
		const index = await this.readIndex();
		return { backend: this.backend, index };
	}

	getBackend(): StorageBackend {
		return this.backend;
	}

	private async readOpfsJson<T>(
		dir: FileSystemDirectoryHandle,
		filename: string
	): Promise<T | null> {
		try {
			const handle = await dir.getFileHandle(filename);
			const file = await handle.getFile();
			const text = await file.text();
			if (!text.trim()) return null;
			return JSON.parse(text) as T;
		} catch (err) {
			if (err && typeof err === 'object' && 'name' in err && err.name === 'NotFoundError') {
				return null;
			}
			console.warn(`[NLChat] Failed reading OPFS file ${filename}:`, err);
			return null;
		}
	}

	private async writeOpfsJson(
		dir: FileSystemDirectoryHandle,
		filename: string,
		data: unknown
	): Promise<void> {
		const handle = await dir.getFileHandle(filename, { create: true });
		const writable = await handle.createWritable();
		try {
			await writable.write(JSON.stringify(data));
			await writable.close();
		} catch (err) {
			try {
				await writable.abort();
			} catch {
				// ignore abort errors
			}
			throw err;
		}
	}

	private async readIndex(): Promise<GraphIndex> {
		if (this.backend === 'opfs' && this.rootDir) {
			const idx = await this.readOpfsJson<GraphIndex>(this.rootDir, OPFS_INDEX_FILE);
			if (idx && Array.isArray(idx.graphs)) return idx;
			return emptyIndex();
		}
		if (typeof localStorage === 'undefined') return emptyIndex();
		try {
			const raw = localStorage.getItem(LS_INDEX_KEY);
			if (!raw) return emptyIndex();
			const parsed = JSON.parse(raw) as GraphIndex;
			return parsed && Array.isArray(parsed.graphs) ? parsed : emptyIndex();
		} catch {
			return emptyIndex();
		}
	}

	private writeIndex(mutator: (index: GraphIndex) => GraphIndex): Promise<GraphIndex> {
		let result: GraphIndex = emptyIndex();
		const run = this.indexQueue.then(async () => {
			const current = await this.readIndex();
			result = mutator(current);
			if (this.backend === 'opfs' && this.rootDir) {
				await this.writeOpfsJson(this.rootDir, OPFS_INDEX_FILE, result);
			} else if (typeof localStorage !== 'undefined') {
				localStorage.setItem(LS_INDEX_KEY, JSON.stringify(result));
			}
		});
		this.indexQueue = run.catch(() => {});
		return run.then(() => result);
	}

	async listGraphs(): Promise<GraphMeta[]> {
		const index = await this.readIndex();
		return index.graphs;
	}

	async loadGraph(id: string): Promise<GraphDocument | null> {
		if (this.backend === 'opfs' && this.graphsDir) {
			return this.readOpfsJson<GraphDocument>(this.graphsDir, `${id}.json`);
		}
		if (typeof localStorage === 'undefined') return null;
		try {
			const raw = localStorage.getItem(`${LS_GRAPH_PREFIX}${id}`);
			if (!raw) return null;
			return JSON.parse(raw) as GraphDocument;
		} catch {
			return null;
		}
	}

	async saveGraph(doc: GraphDocument): Promise<GraphMeta[]> {
		const snapshot: GraphDocument = JSON.parse(JSON.stringify(doc));
		const prev = this.writeQueues.get(doc.id) ?? Promise.resolve();
		const next = prev
			.catch(() => {})
			.then(async () => {
				if (this.backend === 'opfs' && this.graphsDir) {
					await this.writeOpfsJson(this.graphsDir, `${snapshot.id}.json`, snapshot);
				} else if (typeof localStorage !== 'undefined') {
					localStorage.setItem(`${LS_GRAPH_PREFIX}${snapshot.id}`, JSON.stringify(snapshot));
				}
			});
		this.writeQueues.set(doc.id, next);
		await next;

		const updatedIndex = await this.writeIndex((idx) => {
			const meta = toMeta(snapshot);
			const existingIdx = idx.graphs.findIndex((g) => g.id === snapshot.id);
			const graphs = [...idx.graphs];
			if (existingIdx >= 0) {
				graphs[existingIdx] = meta;
			} else {
				graphs.unshift(meta);
			}
			graphs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
			return {
				version: 1,
				activeGraphId: idx.activeGraphId ?? snapshot.id,
				graphs
			};
		});
		return updatedIndex.graphs;
	}

	async deleteGraph(id: string): Promise<GraphIndex> {
		const prev = this.writeQueues.get(id) ?? Promise.resolve();
		await prev.catch(() => {});
		this.writeQueues.delete(id);

		if (this.backend === 'opfs' && this.graphsDir) {
			try {
				await this.graphsDir.removeEntry(`${id}.json`);
			} catch (err) {
				if (!(err && typeof err === 'object' && 'name' in err && err.name === 'NotFoundError')) {
					console.warn(`[NLChat] Failed removing OPFS graph ${id}:`, err);
				}
			}
		} else if (typeof localStorage !== 'undefined') {
			localStorage.removeItem(`${LS_GRAPH_PREFIX}${id}`);
		}

		return this.writeIndex((idx) => {
			const graphs = idx.graphs.filter((g) => g.id !== id);
			const activeGraphId =
				idx.activeGraphId === id ? (graphs[0]?.id ?? null) : idx.activeGraphId;
			return { version: 1, activeGraphId, graphs };
		});
	}

	async setActiveGraphId(id: string | null): Promise<void> {
		await this.writeIndex((idx) => ({ ...idx, activeGraphId: id }));
	}

	async getStorageEstimate(): Promise<{ usage?: number; quota?: number } | null> {
		if (
			typeof navigator !== 'undefined' &&
			navigator.storage &&
			typeof navigator.storage.estimate === 'function'
		) {
			try {
				const est = await navigator.storage.estimate();
				return { usage: est.usage, quota: est.quota };
			} catch {
				return null;
			}
		}
		return null;
	}
}

export const opfsStorage = new OpfsStorageImpl();

export function exportGraphJson(doc: GraphDocument): string {
	return JSON.stringify(doc, null, 2);
}

export function parseImportedGraph(raw: string, existingIds: string[] = []): GraphDocument {
	const parsed = JSON.parse(raw) as Partial<GraphDocument>;
	if (!parsed || typeof parsed !== 'object') {
		throw new Error('유효한 JSON 그래프 객체가 아닙니다.');
	}
	if (!Array.isArray(parsed.nodes) || !Array.isArray(parsed.edges)) {
		throw new Error('그래프 JSON에 nodes 또는 edges 배열이 없습니다.');
	}
	const now = new Date().toISOString();
	const idSet = new Set(existingIds);
	let id = typeof parsed.id === 'string' && parsed.id.trim() ? parsed.id.trim() : makeId('g');
	if (idSet.has(id)) {
		id = makeId('g');
	}
	return {
		version: 1,
		id,
		name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Imported Graph',
		createdAt: typeof parsed.createdAt === 'string' ? parsed.createdAt : now,
		updatedAt: now,
		nextNodeSeq:
			typeof parsed.nextNodeSeq === 'number' && parsed.nextNodeSeq >= 1
				? parsed.nextNodeSeq
				: parsed.nodes.length + 1,
		nodes: parsed.nodes,
		edges: parsed.edges,
		viewport:
			parsed.viewport &&
			typeof parsed.viewport.x === 'number' &&
			typeof parsed.viewport.y === 'number' &&
			typeof parsed.viewport.zoom === 'number'
				? parsed.viewport
				: { x: 80, y: 40, zoom: 1 }
	};
}
