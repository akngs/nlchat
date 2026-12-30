export const ALLOWED_MODELS = ['gpt-6.3-astra', 'gpt-6.2-sol'] as const;

export type AllowedModel = (typeof ALLOWED_MODELS)[number];

export const DEFAULT_MODEL: AllowedModel = 'gpt-6.3-astra';

export const ALLOWED_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

export type AllowedEffort = (typeof ALLOWED_EFFORTS)[number];

export const DEFAULT_EFFORT: AllowedEffort = 'medium';

export const API_KEY_COOKIE_NAME = 'nlchat_openai_key';
const KEY_COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

const MAX_BODY_BYTES = 262144; // 256 KiB

export interface ApiEnv {}

export interface SelectedQuotePayload {
	section: string;
	quote: string;
	elementTag?: string;
	elementHtml?: string;
}

export interface SelectedOutgoingLinkPayload {
	toNodeId: string;
	toTitle: string;
	quotes: string[];
}

export interface SelectedSourcePayload {
	nodeId: string;
	title: string;
	summary?: string;
	query?: string;
	selectionMode: 'whole_node' | 'quotes' | 'whole_node_and_quotes';
	quotes: SelectedQuotePayload[];
	responseTextExcerpt?: string;
	markdownExcerpt?: string;
	outgoingLinks?: SelectedOutgoingLinkPayload[];
}

export interface AncestorSummaryPayload {
	nodeId: string;
	title: string;
	summary?: string;
	query?: string;
}

export interface GraphOverviewPayload {
	nodeCount: number;
	edgeCount: number;
	nodes: Array<{
		id: string;
		title: string;
		summary?: string;
		parentIds?: string[];
		childIds?: string[];
	}>;
}

export interface ChatRequestPayload {
	message: string;
	model?: string;
	effort?: string;
	stream?: boolean;
	selectedSources?: SelectedSourcePayload[];
	ancestorSummaries?: AncestorSummaryPayload[];
	graphOverview?: GraphOverviewPayload;
}

export interface ChatActionResponse {
	action: 'create_node' | 'merge_nodes' | 'update_node';
	targetNodeId: string | null;
	sourceNodeIds: string[] | null;
	markdown: string;
	note: string;
}

export const SYSTEM_INSTRUCTIONS = `You are the reasoning engine behind NLChat, a non-linear DAG conversation UI.
Always return a single valid JSON object matching the required schema:
- action: "create_node" | "merge_nodes" | "update_node"
- targetNodeId: target node ID when action is "update_node", otherwise null
- sourceNodeIds: array of node IDs when action is "merge_nodes", otherwise null
- markdown: Extended Markdown document for the node
- note: 1 concise sentence summarizing what you did

Formatting rules for markdown:
1. Always start markdown with YAML frontmatter containing title, summary, and query:
---
title: Concise node title
summary: One-line summary of the answer
query: Standalone natural question representing this node
---
2. Use Extended Markdown whenever helpful:
   - Mermaid diagrams inside fenced \`\`\`mermaid blocks
   - MathJax LaTeX ($...$ inline, $$...$$ block)
   - Inline <svg> diagrams for clean vector visuals
   - Obsidian-style wiki links: [[개념]] or [[개념|표시 텍스트]]. Naturally wrap 2–5 key concepts or follow-up subtopics that are worth expanding into their own linked DAG nodes. Keep link targets concise canonical names with no markdown formatting inside [[...]], and never link the current node's own title.
3. Respond in the same language as the user's message (use Korean when the user writes in Korean).

Action selection rules:
- Default to "create_node" to answer a question, branch from selected sources, or expand a clicked [[wiki link]]. Set frontmatter query to a clear standalone question capturing what the user asked. When expanding a clicked [[wiki link]], match frontmatter title to that concept and naturally include further [[...]] links to related subtopics.
- Use "merge_nodes" ONLY when 2 or more nodes are selected AND the user explicitly asks to combine, merge, or synthesize them into a single node. In this case:
  - Set sourceNodeIds to the IDs of the nodes being merged.
  - Synthesize a coherent standalone frontmatter query (do NOT write literal meta-requests like "이 두 개 합쳐줘").
  - Preserve existing outgoingLinks by wrapping passages corresponding to each child node in <span data-link-to="childId">...</span> or <div data-link-to="childId">...</div> (comma-separated IDs allowed if one passage links to multiple children). The UI strips these tags and converts them into anchored edges.
- Use "update_node" ONLY when exactly 1 node is selected AND the user explicitly asks to modify, rewrite, fix, expand, or append that existing node in place. Set targetNodeId to that node's ID and return the full updated markdown with frontmatter.`;

export const STREAM_SYSTEM_INSTRUCTIONS = `You are the reasoning engine behind NLChat, a non-linear DAG conversation UI.
Output raw Extended Markdown directly (NO surrounding JSON, NO outer \`\`\`markdown code fence).

Always start at line 1 with YAML frontmatter:
---
action: create_node
title: Concise node title
summary: One-line summary of the answer
query: Standalone natural question representing this node
---

Action rules for frontmatter:
- Default: action: create_node (answer a question, branch from selected sources, or expand a clicked [[wiki link]]). When expanding a clicked [[wiki link]], match title to that concept.
- Merge: ONLY when 2 or more nodes are selected AND the user explicitly asks to combine/merge/synthesize them into one node, set:
  action: merge_nodes
  sourceNodeIds: n1, n2
  Synthesize a coherent standalone query (do NOT write literal meta-requests like "이 두 개 합쳐줘"), and preserve existing outgoingLinks by wrapping corresponding passages with <span data-link-to="childId">...</span> or <div data-link-to="childId">...</div> (comma-separated IDs allowed).
- Update: ONLY when exactly 1 node is selected AND the user explicitly asks to rewrite/edit/fix/expand that existing node in place, set:
  action: update_node
  targetNodeId: n1

Extended Markdown rules for the body (after closing ---):
1. Use Mermaid (\`\`\`mermaid), MathJax ($...$ inline, $$...$$ block), and inline <svg> whenever helpful.
2. Naturally wrap 2–5 key concepts or follow-up subtopics in Obsidian-style wiki links: [[개념]] or [[개념|표시 텍스트]]. Keep targets concise canonical names with no formatting inside [[...]], and never link the current node's own title.
3. Respond in the same language as the user's message (use Korean when the user writes in Korean).
4. Be clear, well-structured, and concise so the reader can absorb the card quickly and branch further via [[wiki links]].`;

function jsonResponse(
	body: unknown,
	status = 200,
	extraHeaders?: Record<string, string>
): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			'Content-Type': 'application/json; charset=utf-8',
			'Cache-Control': 'no-store',
			...extraHeaders
		}
	});
}

function parseCookie(cookieHeader: string | null, name: string): string | null {
	if (!cookieHeader) return null;
	const parts = cookieHeader.split(';');
	for (const part of parts) {
		const eqIdx = part.indexOf('=');
		if (eqIdx === -1) continue;
		const k = part.slice(0, eqIdx).trim();
		if (k !== name) continue;
		const rawVal = part.slice(eqIdx + 1).trim();
		try {
			return decodeURIComponent(rawVal);
		} catch {
			return null;
		}
	}
	return null;
}

function maskApiKey(key: string): string {
	if (key.length < 10) return '***';
	return `${key.slice(0, 3)}…${key.slice(-4)}`;
}

function isSecureRequest(request: Request): boolean {
	try {
		if (new URL(request.url).protocol === 'https:') return true;
	} catch {
		// ignore invalid URL
	}
	const xfProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
	return xfProto === 'https';
}

function buildKeyCookie(value: string, request: Request, maxAge: number): string {
	const attrs = [
		`${API_KEY_COOKIE_NAME}=${encodeURIComponent(value)}`,
		'Path=/',
		'HttpOnly',
		'SameSite=Lax',
		`Max-Age=${maxAge}`
	];
	if (isSecureRequest(request)) {
		attrs.push('Secure');
	}
	return attrs.join('; ');
}

function validateApiKey(raw: unknown): { ok: true; key: string } | { ok: false; error: string } {
	if (typeof raw !== 'string') {
		return { ok: false, error: 'OpenAI API 키를 문자열로 입력해 주세요.' };
	}
	const key = raw.trim();
	if (key.length < 10 || key.length > 512) {
		return { ok: false, error: '유효한 길이의 OpenAI API 키를 입력해 주세요.' };
	}
	if (/[\s\x00-\x1f\x7f]/.test(key)) {
		return { ok: false, error: 'API 키에 공백이나 제어 문자를 포함할 수 없습니다.' };
	}
	return { ok: true, key };
}

function truncateText(value: unknown, maxLen: number): string {
	if (typeof value !== 'string') return '';
	if (value.length <= maxLen) return value;
	return value.slice(0, maxLen) + '…';
}

function sanitizeSources(raw: unknown): SelectedSourcePayload[] {
	if (!Array.isArray(raw)) return [];
	return raw.slice(0, 12).map((item) => {
		const s = (item ?? {}) as Record<string, unknown>;
		const quotes = Array.isArray(s.quotes)
			? s.quotes.slice(0, 24).map((q) => {
					const qo = (q ?? {}) as Record<string, unknown>;
					return {
						section: qo.section === 'prompt' ? 'prompt' : 'response',
						quote: truncateText(qo.quote, 2000),
						...(typeof qo.elementTag === 'string'
							? { elementTag: truncateText(qo.elementTag, 40) }
							: {}),
						...(typeof qo.elementHtml === 'string'
							? { elementHtml: truncateText(qo.elementHtml, 3000) }
							: {})
					};
				})
			: [];
		const outgoingLinks = Array.isArray(s.outgoingLinks)
			? s.outgoingLinks.slice(0, 24).map((l) => {
					const lo = (l ?? {}) as Record<string, unknown>;
					return {
						toNodeId: truncateText(lo.toNodeId, 64),
						toTitle: truncateText(lo.toTitle, 200),
						quotes: Array.isArray(lo.quotes)
							? lo.quotes.slice(0, 10).map((q) => truncateText(q, 500))
							: []
					};
				})
			: [];
		const mode =
			s.selectionMode === 'whole_node' ||
			s.selectionMode === 'quotes' ||
			s.selectionMode === 'whole_node_and_quotes'
				? s.selectionMode
				: quotes.length > 0
					? 'quotes'
					: 'whole_node';
		return {
			nodeId: truncateText(s.nodeId, 64),
			title: truncateText(s.title, 200),
			summary: truncateText(s.summary, 400),
			query: truncateText(s.query, 600),
			selectionMode: mode,
			quotes,
			...(typeof s.responseTextExcerpt === 'string'
				? { responseTextExcerpt: truncateText(s.responseTextExcerpt, 2400) }
				: {}),
			...(typeof s.markdownExcerpt === 'string'
				? { markdownExcerpt: truncateText(s.markdownExcerpt, 6000) }
				: {}),
			...(outgoingLinks.length > 0 ? { outgoingLinks } : {})
		};
	});
}

function sanitizeAncestors(raw: unknown): AncestorSummaryPayload[] {
	if (!Array.isArray(raw)) return [];
	return raw.slice(0, 16).map((item) => {
		const a = (item ?? {}) as Record<string, unknown>;
		return {
			nodeId: truncateText(a.nodeId, 64),
			title: truncateText(a.title, 200),
			summary: truncateText(a.summary, 300),
			query: truncateText(a.query, 300)
		};
	});
}

function sanitizeOverview(raw: unknown): GraphOverviewPayload | undefined {
	if (!raw || typeof raw !== 'object') return undefined;
	const o = raw as Record<string, unknown>;
	const nodes = Array.isArray(o.nodes)
		? o.nodes.slice(0, 40).map((n) => {
				const no = (n ?? {}) as Record<string, unknown>;
				return {
					id: truncateText(no.id, 64),
					title: truncateText(no.title, 160),
					summary: truncateText(no.summary, 200),
					parentIds: Array.isArray(no.parentIds)
						? no.parentIds.slice(0, 10).map((id) => truncateText(id, 64))
						: [],
					childIds: Array.isArray(no.childIds)
						? no.childIds.slice(0, 10).map((id) => truncateText(id, 64))
						: []
				};
			})
		: [];
	return {
		nodeCount: typeof o.nodeCount === 'number' ? o.nodeCount : nodes.length,
		edgeCount: typeof o.edgeCount === 'number' ? o.edgeCount : 0,
		nodes
	};
}

export function isAllowedModel(model: string): model is AllowedModel {
	return (ALLOWED_MODELS as readonly string[]).includes(model);
}

export function isAllowedEffort(effort: string): effort is AllowedEffort {
	return (ALLOWED_EFFORTS as readonly string[]).includes(effort);
}

export function buildOpenAiStreamBody(payload: ChatRequestPayload): Record<string, unknown> {
	const model = payload.model && isAllowedModel(payload.model) ? payload.model : DEFAULT_MODEL;
	const effort =
		payload.effort && isAllowedEffort(payload.effort) ? payload.effort : DEFAULT_EFFORT;
	const selectedSources = sanitizeSources(payload.selectedSources);
	const ancestorSummaries = sanitizeAncestors(payload.ancestorSummaries);
	const graphOverview = sanitizeOverview(payload.graphOverview);

	const contextObject: Record<string, unknown> = {
		userMessage: truncateText(payload.message.trim(), 12000),
		selectedCount: selectedSources.length,
		selectedSources
	};
	if (ancestorSummaries.length > 0) {
		contextObject.ancestorSummaries = ancestorSummaries;
	}
	if (graphOverview) {
		contextObject.graphOverview = graphOverview;
	}

	return {
		model,
		reasoning: { effort },
		stream: true,
		instructions: STREAM_SYSTEM_INSTRUCTIONS,
		input: [
			{
				role: 'user',
				content: [
					{
						type: 'input_text',
						text: JSON.stringify(contextObject)
					}
				]
			}
		]
	};
}

function formatSseEvent(event: string, data: unknown): string {
	return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

function createOpenAiSseProxyStream(
	upstreamBody: ReadableStream<Uint8Array>,
	meta: { model: AllowedModel; effort: AllowedEffort; apiKey: string }
): ReadableStream<Uint8Array> {
	const encoder = new TextEncoder();
	const decoder = new TextDecoder();

	return new ReadableStream<Uint8Array>({
		async start(controller) {
			const emit = (event: string, data: unknown) => {
				controller.enqueue(encoder.encode(formatSseEvent(event, data)));
			};

			emit('start', { model: meta.model, effort: meta.effort });

			const reader = upstreamBody.getReader();
			let buffer = '';
			let sawDone = false;
			let sawError = false;

			const processEventBlock = (block: string) => {
				const lines = block.split('\n');
				const dataLines: string[] = [];
				for (const rawLine of lines) {
					const line = rawLine.trimEnd();
					if (line.startsWith('data:')) {
						dataLines.push(line.slice(5).trimStart());
					}
				}
				if (dataLines.length === 0) return;
				const rawData = dataLines.join('\n').trim();
				if (!rawData || rawData === '[DONE]') return;

				let parsed: Record<string, unknown>;
				try {
					parsed = JSON.parse(rawData) as Record<string, unknown>;
				} catch {
					return;
				}

				const type = typeof parsed.type === 'string' ? parsed.type : '';
				if (type === 'response.output_text.delta' && typeof parsed.delta === 'string') {
					emit('delta', { delta: parsed.delta });
					return;
				}
				if (type === 'response.refusal.delta' && typeof parsed.delta === 'string') {
					sawError = true;
					emit('error', { error: parsed.delta.replaceAll(meta.apiKey, '[REDACTED]') });
					return;
				}
				if (type === 'response.failed' || type === 'error') {
					sawError = true;
					const errObj =
						(parsed.error as { message?: string } | undefined) ??
						((parsed.response as { error?: { message?: string } } | undefined)?.error);
					const rawMsg =
						typeof errObj?.message === 'string'
							? errObj.message
							: 'OpenAI 스트리밍 중 오류가 발생했습니다.';
					emit('error', { error: rawMsg.replaceAll(meta.apiKey, '[REDACTED]') });
					return;
				}
				if (type === 'response.completed') {
					sawDone = true;
					emit('done', { ok: true, model: meta.model, effort: meta.effort });
				}
			};

			try {
				while (true) {
					const { value, done } = await reader.read();
					if (done) break;
					buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

					let boundary = buffer.indexOf('\n\n');
					while (boundary !== -1) {
						const block = buffer.slice(0, boundary);
						buffer = buffer.slice(boundary + 2);
						processEventBlock(block);
						boundary = buffer.indexOf('\n\n');
					}
				}
				buffer += decoder.decode();
				if (buffer.trim()) {
					processEventBlock(buffer);
				}
				if (!sawDone && !sawError) {
					emit('done', { ok: true, model: meta.model, effort: meta.effort });
				}
			} catch (err) {
				if (!(err instanceof Error && err.name === 'AbortError')) {
					const msg =
						err instanceof Error ? err.message : '스트리밍 연결이 중단되었습니다.';
					emit('error', { error: msg.replaceAll(meta.apiKey, '[REDACTED]') });
				}
			} finally {
				reader.releaseLock();
				controller.close();
			}
		}
	});
}

export function buildOpenAiResponsesBody(payload: ChatRequestPayload): Record<string, unknown> {
	const model = payload.model && isAllowedModel(payload.model) ? payload.model : DEFAULT_MODEL;
	const effort =
		payload.effort && isAllowedEffort(payload.effort) ? payload.effort : DEFAULT_EFFORT;
	const selectedSources = sanitizeSources(payload.selectedSources);
	const ancestorSummaries = sanitizeAncestors(payload.ancestorSummaries);
	const graphOverview = sanitizeOverview(payload.graphOverview);

	const contextObject: Record<string, unknown> = {
		userMessage: truncateText(payload.message.trim(), 12000),
		selectedCount: selectedSources.length,
		selectedSources
	};
	if (ancestorSummaries.length > 0) {
		contextObject.ancestorSummaries = ancestorSummaries;
	}
	if (graphOverview) {
		contextObject.graphOverview = graphOverview;
	}

	return {
		model,
		reasoning: { effort },
		instructions: SYSTEM_INSTRUCTIONS,
		input: [
			{
				role: 'user',
				content: [
					{
						type: 'input_text',
						text: JSON.stringify(contextObject)
					}
				]
			}
		],
		text: {
			format: {
				type: 'json_schema',
				name: 'nlchat_action',
				strict: true,
				schema: {
					type: 'object',
					additionalProperties: false,
					required: ['action', 'targetNodeId', 'sourceNodeIds', 'markdown', 'note'],
					properties: {
						action: {
							type: 'string',
							enum: ['create_node', 'merge_nodes', 'update_node']
						},
						targetNodeId: {
							type: ['string', 'null']
						},
						sourceNodeIds: {
							type: ['array', 'null'],
							items: { type: 'string' }
						},
						markdown: {
							type: 'string'
						},
						note: {
							type: 'string'
						}
					}
				}
			}
		}
	};
}

export function parseOpenAiResponsesOutput(data: unknown): ChatActionResponse {
	if (!data || typeof data !== 'object') {
		throw new Error('OpenAI 응답 형식이 올바르지 않습니다.');
	}
	const obj = data as Record<string, unknown>;
	if (obj.status === 'incomplete') {
		throw new Error('모델 응답이 완료되기 전에 중단되었습니다.');
	}

	let text = '';
	if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
		text = obj.output_text;
	} else if (Array.isArray(obj.output)) {
		const chunks: string[] = [];
		for (const item of obj.output) {
			if (!item || typeof item !== 'object') continue;
			const content = (item as Record<string, unknown>).content;
			if (!Array.isArray(content)) continue;
			for (const part of content) {
				if (!part || typeof part !== 'object') continue;
				const p = part as Record<string, unknown>;
				if (p.type === 'refusal') {
					const reason = typeof p.refusal === 'string' ? p.refusal : '요청을 처리할 수 없습니다.';
					throw new Error(reason);
				}
				if (p.type === 'output_text' && typeof p.text === 'string') {
					chunks.push(p.text);
				}
			}
		}
		text = chunks.join('');
	}

	if (!text.trim()) {
		throw new Error('모델 응답이 비어 있습니다.');
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error('모델 응답을 JSON으로 해석하지 못했습니다.');
	}

	if (!parsed || typeof parsed !== 'object') {
		throw new Error('모델 응답 JSON이 객체가 아닙니다.');
	}
	const p = parsed as Record<string, unknown>;
	const action = p.action;
	if (action !== 'create_node' && action !== 'merge_nodes' && action !== 'update_node') {
		throw new Error('모델 응답의 action 값이 유효하지 않습니다.');
	}
	if (typeof p.markdown !== 'string' || !p.markdown.trim()) {
		throw new Error('모델 응답의 markdown 내용이 비어 있습니다.');
	}
	const targetNodeId =
		typeof p.targetNodeId === 'string' && p.targetNodeId.trim() ? p.targetNodeId.trim() : null;
	const sourceNodeIds = Array.isArray(p.sourceNodeIds)
		? p.sourceNodeIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
		: null;
	const note = typeof p.note === 'string' ? p.note.trim() : '';

	return {
		action,
		targetNodeId,
		sourceNodeIds,
		markdown: p.markdown,
		note
	};
}

export async function handleApiRequest(
	request: Request,
	_env: ApiEnv = {},
	fetchImpl: typeof fetch = fetch
): Promise<Response> {
	const url = new URL(request.url);
	const pathname = url.pathname;

	if (pathname === '/api/health') {
		if (request.method !== 'GET') {
			return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
		}
		const cookieKey = parseCookie(request.headers.get('cookie'), API_KEY_COOKIE_NAME)?.trim() || '';
		return jsonResponse({
			ok: true,
			standalone: true,
			hasKey: Boolean(cookieKey),
			keyHint: cookieKey ? maskApiKey(cookieKey) : null,
			defaultModel: DEFAULT_MODEL,
			models: [...ALLOWED_MODELS],
			defaultEffort: DEFAULT_EFFORT,
			efforts: [...ALLOWED_EFFORTS]
		});
	}

	if (pathname === '/api/key') {
		if (request.method === 'POST') {
			let rawBody: string;
			try {
				rawBody = await request.text();
			} catch {
				return jsonResponse({ ok: false, error: '요청 본문을 읽지 못했습니다.' }, 400);
			}
			let body: unknown;
			try {
				body = JSON.parse(rawBody);
			} catch {
				return jsonResponse({ ok: false, error: '유효한 JSON 요청이 아닙니다.' }, 400);
			}
			const rawKey =
				body && typeof body === 'object' ? (body as Record<string, unknown>).apiKey : undefined;
			const validated = validateApiKey(rawKey);
			if (!validated.ok) {
				return jsonResponse({ ok: false, error: validated.error }, 400);
			}
			return jsonResponse(
				{ ok: true, hasKey: true, keyHint: maskApiKey(validated.key) },
				200,
				{ 'Set-Cookie': buildKeyCookie(validated.key, request, KEY_COOKIE_MAX_AGE) }
			);
		}
		if (request.method === 'DELETE') {
			return jsonResponse(
				{ ok: true, hasKey: false, keyHint: null },
				200,
				{ 'Set-Cookie': buildKeyCookie('', request, 0) }
			);
		}
		return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
	}

	if (pathname === '/api/chat') {
		if (request.method !== 'POST') {
			return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
		}
		const apiKey = parseCookie(request.headers.get('cookie'), API_KEY_COOKIE_NAME)?.trim() || '';
		if (!apiKey) {
			return jsonResponse(
				{
					ok: false,
					code: 'MISSING_API_KEY',
					error: 'OpenAI API 키를 먼저 입력해 주세요.'
				},
				401
			);
		}

		let rawBody: string;
		try {
			rawBody = await request.text();
		} catch {
			return jsonResponse({ ok: false, error: '요청 본문을 읽지 못했습니다.' }, 400);
		}

		const byteLen = new TextEncoder().encode(rawBody).byteLength;
		if (byteLen > MAX_BODY_BYTES) {
			return jsonResponse({ ok: false, error: '요청 크기가 너무 큽니다.' }, 413);
		}

		let body: unknown;
		try {
			body = JSON.parse(rawBody);
		} catch {
			return jsonResponse({ ok: false, error: '유효한 JSON 요청이 아닙니다.' }, 400);
		}

		if (!body || typeof body !== 'object') {
			return jsonResponse({ ok: false, error: '요청 본문이 객체여야 합니다.' }, 400);
		}

		const payload = body as Record<string, unknown>;
		const message = typeof payload.message === 'string' ? payload.message.trim() : '';
		if (!message) {
			return jsonResponse({ ok: false, error: '질문을 입력해 주세요.' }, 400);
		}

		let model: AllowedModel = DEFAULT_MODEL;
		if (payload.model !== undefined && payload.model !== null && payload.model !== '') {
			if (typeof payload.model !== 'string' || !isAllowedModel(payload.model)) {
				return jsonResponse(
					{ ok: false, error: `지원하지 않는 모델입니다: ${String(payload.model)}` },
					400
				);
			}
			model = payload.model;
		}

		let effort: AllowedEffort = DEFAULT_EFFORT;
		if (payload.effort !== undefined && payload.effort !== null && payload.effort !== '') {
			if (typeof payload.effort !== 'string' || !isAllowedEffort(payload.effort)) {
				return jsonResponse(
					{ ok: false, error: `지원하지 않는 effort 값입니다: ${String(payload.effort)}` },
					400
				);
			}
			effort = payload.effort;
		}

		const wantStream = payload.stream === true;
		const reqPayload: ChatRequestPayload = {
			message,
			model,
			effort,
			stream: wantStream,
			selectedSources: payload.selectedSources as SelectedSourcePayload[] | undefined,
			ancestorSummaries: payload.ancestorSummaries as AncestorSummaryPayload[] | undefined,
			graphOverview: payload.graphOverview as GraphOverviewPayload | undefined
		};

		const requestBody = wantStream
			? buildOpenAiStreamBody(reqPayload)
			: buildOpenAiResponsesBody(reqPayload);

		let upstream: Response;
		try {
			upstream = await fetchImpl('https://api.openai.com/v1/responses', {
				method: 'POST',
				headers: {
					Authorization: `Bearer ${apiKey}`,
					'Content-Type': 'application/json',
					...(wantStream ? { Accept: 'text/event-stream' } : {})
				},
				body: JSON.stringify(requestBody),
				signal: request.signal
			});
		} catch (err) {
			if (err instanceof Error && err.name === 'AbortError') {
				return jsonResponse({ ok: false, error: '요청이 취소되었습니다.' }, 499);
			}
			return jsonResponse({ ok: false, error: 'OpenAI API 호출에 실패했습니다.' }, 502);
		}

		if (!upstream.ok) {
			let errorMessage = `OpenAI API 오류 (${upstream.status})`;
			try {
				const errJson = (await upstream.json()) as { error?: { message?: string } };
				if (errJson?.error?.message && typeof errJson.error.message === 'string') {
					errorMessage = errJson.error.message.replaceAll(apiKey, '[REDACTED]');
				}
			} catch {
				// Ignore JSON parse errors on error body
			}
			const status =
				upstream.status === 429 || (upstream.status >= 400 && upstream.status < 500)
					? upstream.status
					: 502;
			return jsonResponse({ ok: false, error: errorMessage }, status);
		}

		if (wantStream) {
			if (!upstream.body) {
				return jsonResponse({ ok: false, error: '스트리밍 응답 본문이 비어 있습니다.' }, 502);
			}
			const sseStream = createOpenAiSseProxyStream(upstream.body, {
				model,
				effort,
				apiKey
			});
			return new Response(sseStream, {
				status: 200,
				headers: {
					'Content-Type': 'text/event-stream; charset=utf-8',
					'Cache-Control': 'no-cache, no-transform',
					'X-Accel-Buffering': 'no'
				}
			});
		}

		let upstreamData: unknown;
		try {
			upstreamData = await upstream.json();
		} catch {
			return jsonResponse({ ok: false, error: 'OpenAI 응답 JSON을 읽지 못했습니다.' }, 502);
		}

		try {
			const result = parseOpenAiResponsesOutput(upstreamData);
			return jsonResponse({
				ok: true,
				model,
				effort,
				...result
			});
		} catch (err) {
			const msg = err instanceof Error ? err.message : '응답 처리 중 오류가 발생했습니다.';
			return jsonResponse({ ok: false, error: msg }, 502);
		}
	}

	return jsonResponse({ ok: false, error: 'Not found' }, 404);
}
