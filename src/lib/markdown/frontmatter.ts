export interface ParsedFrontmatter {
	title?: string;
	summary?: string;
	query?: string;
	raw: Record<string, string>;
}

const KEY_ALIASES: Record<string, 'title' | 'summary' | 'query'> = {
	title: 'title',
	summary: 'summary',
	onelinsummary: 'summary',
	onelinesummary: 'summary',
	one_line_summary: 'summary',
	query: 'query',
	userprompt: 'query',
	user_prompt: 'query',
	question: 'query'
};

function unquoteYamlValue(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		return trimmed
			.slice(1, -1)
			.replace(/\\n/g, '\n')
			.replace(/\\r/g, '\r')
			.replace(/\\t/g, '\t')
			.replace(/\\"/g, '"')
			.replace(/\\\\/g, '\\');
	}
	if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
		return trimmed.slice(1, -1).replace(/''/g, "'");
	}
	return trimmed;
}

/**
 * Parses leading YAML frontmatter (`--- ... ---`) from a Markdown string.
 * Supports unquoted, single/double-quoted, and literal (`|`) / folded (`>`) multiline values.
 */
export function parseFrontmatter(input: string): {
	frontmatter: ParsedFrontmatter;
	body: string;
} {
	const raw: Record<string, string> = {};
	const frontmatter: ParsedFrontmatter = { raw };

	if (!input) return { frontmatter, body: '' };
	const match = input.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
	if (!match) {
		return { frontmatter, body: input };
	}

	const lines = match[1].split(/\r?\n/);
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		if (!line.trim() || line.trim().startsWith('#')) {
			i++;
			continue;
		}
		const kv = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
		if (!kv) {
			i++;
			continue;
		}
		const key = kv[1];
		const rest = kv[2].trim();

		let value: string;
		if (rest === '|' || rest === '|-') {
			const block: string[] = [];
			i++;
			while (i < lines.length && (/^\s+/.test(lines[i]) || lines[i].trim() === '')) {
				block.push(lines[i].replace(/^\s{1,2}/, ''));
				i++;
			}
			value = block.join('\n').trim();
		} else if (rest === '>' || rest === '>-') {
			const block: string[] = [];
			i++;
			while (i < lines.length && (/^\s+/.test(lines[i]) || lines[i].trim() === '')) {
				block.push(lines[i].trim());
				i++;
			}
			value = block.filter(Boolean).join(' ').trim();
		} else {
			value = unquoteYamlValue(rest);
			i++;
		}

		raw[key] = value;
		const alias = KEY_ALIASES[key.toLowerCase()];
		if (alias && value) {
			frontmatter[alias] = value;
		}
	}

	const body = input.slice(match[0].length).replace(/^(?:\r?\n)+/, '');
	return { frontmatter, body };
}

function yamlScalar(value: string): string {
	const cleaned = value.replace(/\r?\n/g, ' ').trim();
	if (!cleaned) return '""';
	if (/[:#"'[\]{}&*!|>%@`?,-]|^\s|\s$/.test(cleaned)) {
		return `"${cleaned.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
	}
	return cleaned;
}

/**
 * Serializes structured metadata and Markdown body with YAML frontmatter.
 */
export function serializeFrontmatter(
	meta: { title?: string; summary?: string; query?: string },
	body: string
): string {
	const lines: string[] = [];
	if (meta.title?.trim()) lines.push(`title: ${yamlScalar(meta.title)}`);
	if (meta.summary?.trim()) lines.push(`summary: ${yamlScalar(meta.summary)}`);
	if (meta.query?.trim()) lines.push(`query: ${yamlScalar(meta.query)}`);
	if (lines.length === 0) return body;
	return `---\n${lines.join('\n')}\n---\n\n${body}`;
}

export interface StreamingFrontmatter extends ParsedFrontmatter {
	action?: 'create_node' | 'merge_nodes' | 'update_node';
	targetNodeId?: string;
	sourceNodeIds?: string[];
}

function parseSourceNodeIdsValue(raw: string): string[] {
	const cleaned = raw.trim().replace(/^\[/, '').replace(/\]$/, '');
	if (!cleaned) return [];
	return cleaned
		.split(/[,\s]+/)
		.map((s) => s.trim().replace(/^["']|["']$/g, ''))
		.filter(Boolean);
}

function enrichStreamingFrontmatter(base: ParsedFrontmatter): StreamingFrontmatter {
	const out: StreamingFrontmatter = { ...base };
	const rawAction = (base.raw.action ?? '').trim();
	if (
		rawAction === 'create_node' ||
		rawAction === 'merge_nodes' ||
		rawAction === 'update_node'
	) {
		out.action = rawAction;
	}
	const rawTarget = (base.raw.targetNodeId ?? base.raw.target_node_id ?? '').trim();
	if (rawTarget && rawTarget !== 'null') {
		out.targetNodeId = rawTarget;
	}
	const rawSources = (base.raw.sourceNodeIds ?? base.raw.source_node_ids ?? '').trim();
	if (rawSources && rawSources !== 'null') {
		const parsed = parseSourceNodeIdsValue(rawSources);
		if (parsed.length > 0) out.sourceNodeIds = parsed;
	}
	return out;
}

/**
 * Parses streaming Markdown where leading YAML frontmatter may still be incomplete.
 * While frontmatter is still open, returns `frontmatterComplete: false` and empty `body`
 * so raw YAML never flickers inside the card.
 */
export function parseStreamingMarkdown(rawText: string): {
	frontmatterComplete: boolean;
	frontmatter: StreamingFrontmatter;
	body: string;
} {
	if (!rawText) {
		return { frontmatterComplete: false, frontmatter: { raw: {} }, body: '' };
	}
	const normalized = rawText.replace(/\r\n/g, '\n');

	// Still waiting for opening fence
	if (normalized === '-' || normalized === '--' || normalized === '---') {
		return { frontmatterComplete: false, frontmatter: { raw: {} }, body: '' };
	}

	if (normalized.startsWith('---\n')) {
		const closeMatch = normalized.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
		if (!closeMatch) {
			// Parse completed key-value lines so title can appear early while body waits
			const partialRaw: Record<string, string> = {};
			const fm: ParsedFrontmatter = { raw: partialRaw };
			const lines = normalized.slice(4).split('\n');
			// Exclude the very last line if text doesn't end with newline (still typing)
			const completeLines = normalized.endsWith('\n') ? lines : lines.slice(0, -1);
			for (const line of completeLines) {
				const kv = line.match(/^([A-Za-z_][A-Za-z0-9_-]*)\s*:\s*(.*)$/);
				if (!kv) continue;
				const key = kv[1];
				const val = unquoteYamlValue(kv[2]);
				if (!val || val === '|' || val === '|-') continue;
				partialRaw[key] = val;
				const alias = KEY_ALIASES[key.toLowerCase()];
				if (alias) fm[alias] = val;
			}
			return {
				frontmatterComplete: false,
				frontmatter: enrichStreamingFrontmatter(fm),
				body: ''
			};
		}
		const { frontmatter, body } = parseFrontmatter(normalized);
		return {
			frontmatterComplete: true,
			frontmatter: enrichStreamingFrontmatter(frontmatter),
			body
		};
	}

	return {
		frontmatterComplete: true,
		frontmatter: { raw: {} },
		body: normalized
	};
}
