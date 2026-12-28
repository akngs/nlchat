# NLChat

Non-linear DAG conversation UI connected to ChatGPT via **WebMCP**, rendered from **extended Markdown** (YAML frontmatter, Mermaid via [Pele](https://github.com/obsidianmd/pele), MathJax TeX→SVG, and embedded SVG), and persisted locally in **OPFS**.

- **GitHub Pages**: https://akngs.github.io/nlchat/

## Features

- **WebMCP Tools (8)**: `get_selected_context`, `create_node`, `merge_nodes`, `get_graph_overview`, `get_node_detail`, `update_node`, `focus_node`, `clear_selected_context`
- **DAG Branching & Merging**: One-click element selection (`p`, `li`, `span`, `h1`-`h6`, `svg`, `text`, Mermaid diagrams, MathJax equations), `Shift + Click` multi-select/toggle, drag-to-select substrings, whole-node selection, and inline `data-link-to` anchor preservation on `merge_nodes`
- **Sentence-Anchored Edges**: Flexible 4-side edge routing tied directly to source sentence/element height
- **Extended Markdown**: YAML frontmatter (`title`, `summary`, `query`), GFM, Pele Mermaid diagrams, MathJax SVG equations, and sanitized inline/fenced SVG
- **OPFS Persistence & Undo/Redo**: Multiple workspaces, JSON export/import, instant node delete, and full Undo/Redo (`⌘Z` / `⇧⌘Z`)

## Development

```sh
bun install
bun run dev      # local dev server
bun run check    # svelte-check + TypeScript
bun run test     # bun test suite
bun run build    # static SSG output to build/
```
