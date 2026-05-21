<div align="center">

<img height="120" src="https://raw.githubusercontent.com/embeddr-net/.github/main/assets/embeddr_logo_transparent.webp">

<h1>Embeddr</h1>

Your personal creative workspace — search, organize, and orchestrate artifacts, media, and AI workflows.

[![cli version][cli-image]][cli-url]
[![core version][core-image]][core-url]
[![react-ui version][react-ui-image]][react-ui-url]
[![zen-shell version][zen-shell-image]][zen-shell-url]
[![license][license-image]][license-url]

</div>

---

## What is Embeddr?

Embeddr is a local-first, plugin-extensible workspace for managing your creative data. Think of it as a personal operating layer for artifacts — images, documents, code, workflows — with semantic search, a relation graph, AI tool integration, and a plugin system that lets you extend everything.

- **Artifact-centric** — everything is an artifact with typed metadata, relations, and lineage
- **Plugin-extensible** — add UI panels, backend routes, new capabilities, and AI tools
- **AI-native** — MCP server, LLM tool calling, Lotus agent integration
- **Local-first** — runs on your machine, your data stays yours

This repository is the Embeddr monorepo — the home for all official applications, libraries, and tooling.

## Repository Layout

```
embeddr/
├── apps/
│   ├── cli/                # Embeddr CLI + API server (Python)
│   └── zen-ui/             # Zen Shell desktop UI (TypeScript / React)
├── packages/
│   ├── embeddr-core/       # Core artifact + plugin runtime (Python)
│   ├── client-ts/          # TypeScript API client
│   ├── react-ui/           # React component library
│   └── zen-shell/          # Windowing runtime, embeddable in any host UI
├── pnpm-workspace.yaml
├── pyproject.toml          # uv workspace declaration
└── package.json
```

Each app and package keeps its own README for usage, API docs, and per-package commands.

## Development

This is a polyglot monorepo using **pnpm workspaces** for TypeScript and **uv workspaces** for Python. The two ecosystems live side by side — no Nx, no Bazel, just the native tooling for each language.

### Prerequisites

- [Node.js](https://nodejs.org/) ≥ 20
- [pnpm](https://pnpm.io/installation) ≥ 9
- [uv](https://docs.astral.sh/uv/getting-started/installation/) ≥ 0.5
- Python ≥ 3.12

### Install

```sh
git clone https://github.com/embeddr-net/embeddr
cd embeddr

# TypeScript dependencies
pnpm install

# Python dependencies
uv sync
```

### Run

```sh
# Backend + API server
uv run embeddr serve --reload --docs

# Frontend dev server (in a second terminal)
pnpm --filter @embeddr/zen-ui dev
```

### Working on a single package

```sh
# TypeScript
pnpm --filter @embeddr/react-ui build
pnpm --filter @embeddr/zen-shell test

# Python
uv run --package embeddr-core pytest
```

## Apps & Packages

| Path | Name | Description |
|------|------|-------------|
| `apps/cli` | `embeddr-cli` | Embeddr CLI and API server — `embeddr serve` |
| `apps/zen-ui` | `@embeddr/zen-ui` | Desktop web UI built on Zen Shell |
| `packages/embeddr-core` | `embeddr-core` | Core runtime — artifacts, plugins, capabilities |
| `packages/client-ts` | `@embeddr/client-typescript` | Typed API client |
| `packages/react-ui` | `@embeddr/react-ui` | React component library |
| `packages/zen-shell` | `@embeddr/zen-shell` | Embeddable windowing runtime |

## Related Repositories

- [embeddr-comfyui](https://github.com/embeddr-net/embeddr-comfyui) — ComfyUI nodepack with Embeddr integration
- [lotus-cli](https://github.com/embeddr-net/lotus-cli) — AI agent REPL for Embeddr workspaces
- [plugin-examples](https://github.com/embeddr-net/plugin-examples) — Example Embeddr plugins

## Packages

[![cli version][cli-image]][cli-url]
[![core version][core-image]][core-url]
[![react-ui version][react-ui-image]][react-ui-url]
[![client-ts version][client-ts-image]][client-ts-url]
[![zen-shell version][zen-shell-image]][zen-shell-url]

[![license][license-image]][license-url]

[cli-image]: https://img.shields.io/pypi/v/embeddr-cli?style=flat-square&logo=Python&logoColor=%23ffd343&label=cli&labelColor=%232f2f2f&color=%234f4f4f
[cli-url]: https://pypi.org/project/embeddr-cli

[core-image]: https://img.shields.io/pypi/v/embeddr-core?style=flat-square&logo=Python&logoColor=%23ffd343&label=core&labelColor=%232f2f2f&color=%234f4f4f
[core-url]: https://pypi.org/project/embeddr-core

[react-ui-image]: https://img.shields.io/npm/v/%40embeddr%2Freact-ui?style=flat-square&logo=React&logoColor=%2361DBFB&label=react-ui&labelColor=%232f2f2f&color=%234f4f4f
[react-ui-url]: https://www.npmjs.com/package/@embeddr/react-ui

[client-ts-image]: https://img.shields.io/npm/v/%40embeddr%2Fclient-typescript?style=flat-square&logo=TypeScript&logoColor=%233178C6&label=client-ts&labelColor=%232f2f2f&color=%234f4f4f
[client-ts-url]: https://www.npmjs.com/package/@embeddr/client-typescript

[zen-shell-image]: https://img.shields.io/npm/v/%40embeddr%2Fzen-shell?style=flat-square&logo=React&logoColor=%2361DBFB&label=zen-shell&labelColor=%232f2f2f&color=%234f4f4f
[zen-shell-url]: https://www.npmjs.com/package/@embeddr/zen-shell

[license-image]: https://img.shields.io/github/license/embeddr-net/embeddr?style=flat-square&logoColor=%232f2f2f&labelColor=%232f2f2f&color=%234f4f4f
[license-url]: https://github.com/embeddr-net/embeddr/blob/main/LICENSE

## License

Copyright 2026 Embeddr Labs and Contributors

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this project except in compliance with the License.
You may obtain a copy of the License at:

<http://www.apache.org/licenses/LICENSE-2.0>
