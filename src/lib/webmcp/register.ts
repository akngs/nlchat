import type { WebMcpStatus } from '$lib/types/graph';
import type { WebMcpToolDefinition } from '$lib/webmcp/tools';

interface ModelContextLike {
	registerTool: (
		tool: WebMcpToolDefinition,
		options?: { signal?: AbortSignal }
	) => Promise<void> | void;
}

function detectModelContext(): { mc: ModelContextLike | null; status: WebMcpStatus } {
	if (typeof document !== 'undefined') {
		const docMc = (document as unknown as { modelContext?: ModelContextLike }).modelContext;
		if (docMc && typeof docMc.registerTool === 'function') {
			return { mc: docMc, status: 'document' };
		}
	}
	if (typeof navigator !== 'undefined') {
		const navMc = (navigator as unknown as { modelContext?: ModelContextLike }).modelContext;
		if (navMc && typeof navMc.registerTool === 'function') {
			return { mc: navMc, status: 'navigator' };
		}
	}
	return { mc: null, status: 'unsupported' };
}

export async function registerWebMcpTools(
	tools: WebMcpToolDefinition[]
): Promise<{ status: WebMcpStatus; registered: string[]; cleanup: () => void }> {
	const { mc, status } = detectModelContext();
	const controller = new AbortController();

	if (!mc) {
		return {
			status,
			registered: [],
			cleanup: () => controller.abort()
		};
	}

	const registered: string[] = [];
	for (const tool of tools) {
		try {
			await mc.registerTool(tool, { signal: controller.signal });
			registered.push(tool.name);
		} catch (err) {
			if (err instanceof TypeError) {
				try {
					await mc.registerTool(tool);
					registered.push(tool.name);
					continue;
				} catch (retryErr) {
					console.warn(`[NLChat] Failed registering WebMCP tool "${tool.name}":`, retryErr);
				}
			} else {
				console.warn(`[NLChat] Failed registering WebMCP tool "${tool.name}":`, err);
			}
		}
	}

	return {
		status,
		registered,
		cleanup: () => controller.abort()
	};
}
