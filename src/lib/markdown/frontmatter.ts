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
