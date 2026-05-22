<div align="center">

<img height="120" src="https://raw.githubusercontent.com/embeddr-net/.github/main/assets/embeddr_logo_transparent.webp">

<h1>Embeddr Petal</h1>

The Python plugin SDK and build tooling for Embeddr.

</div>

---

## What is Petal?

Petal is what you use to write a plugin for Embeddr.

It gives you:

- A **`Plugin` base class** with decorators for declaring capabilities (`@action`, `@query`, `@resolver`)
- **UI declarations** for Zen panels, pages, widgets, docks, and effects
- A **build CLI** (`embeddr-petal build`) that introspects your plugin and bundles its frontend

Plugins provide capabilities that Lotus (Embeddr's agent + capability layer) and Zen (the UI shell) can consume. A single plugin can expose backend actions for Lotus, register artifact types, hook into events, and ship React panels for Zen — all from one Python file.

## Quickstart

```sh
pip install embeddr-petal
embeddr-petal new my-plugin
cd my-plugin
embeddr-petal inspect .
```

A minimal plugin:

```python
# plugin.py
from embeddr_petal import Plugin, action

class HelloPlugin(Plugin):
    name = "embeddr-hello"
    version = "0.1.0"
    description = "A friendly greeter"

    @action("hello.greet", description="Say hello to someone")
    def greet(self, ctx, name: str = "world") -> dict:
        return {"message": f"Hello, {name}!"}
```

The host (Embeddr's CLI) discovers your `Plugin` subclass, registers the `hello.greet` capability with Lotus, and dispatches calls to your method.

## SDK reference

### Plugin

`Plugin` is the base class — subclass it and declare capabilities as class attributes or decorated methods. Common attributes:

| Attribute | Purpose |
|---|---|
| `name`, `version`, `description`, `tags` | Plugin identity |
| `types: list[TypeDef]` | Artifact types this plugin owns (e.g. `image:comfyui`) |
| `feature_defs: list[FeatureDef]` | Feature components attachable to artifacts |
| `triggers: list[TriggerRule]` | Run a capability when an event fires for matching types |
| `chains: list[ChainRule]` | Run capability Y after capability X completes |
| `config_model` | Pydantic model for plugin config; auto-generates a schema + UI |
| `panels`, `pages`, `widgets`, `docks`, `components`, `renderables` | Zen UI declarations |
| `service_type` | Mark this plugin as providing a system service (`storage`, `embeddings`, `search`) |

### Capability decorators

```python
@action("my.thing", description="...", instructions="when/how/why an LLM should call this")
def do_thing(self, ctx, x: str, n: int = 1) -> dict: ...

@query("my.list", description="...")           # read-only, cacheable
def list_things(self, ctx) -> dict: ...

@resolver("myproto://", description="...")     # URI resolver
def resolve(self, ctx, uri: str) -> dict: ...
```

Input JSON schemas are auto-derived from type hints. `ctx` is a `PluginContext` carrying a typed `EmbeddrClient` (`ctx.client.artifacts.list(...)`) and resolved config (`ctx.config`).

### Zen UI declarations

```python
from embeddr_petal.zen import Panel, Page, Widget, Dock, Component, Renderable

class MyPlugin(Plugin):
    panels = [Panel(id="chat", title="Chat", component="ChatPanel", icon="message-circle")]
    pages = [Page(id="settings", route="/my/settings", component="SettingsPage")]
    components = [Component(id="rain", component="RainEffect", location="zen-effect")]
```

The frontend bundle is expected at `dist/index.umd.js` (produced by `embeddr-petal build`). Component names in declarations match exports from that UMD bundle.

## Build CLI

```sh
embeddr-petal build                            # build every plugin in the workspace
embeddr-petal build --filter my-plugin         # build a single plugin by name
embeddr-petal build --skip-frontend            # Python-only build, skip vite
embeddr-petal build --plugin ./my-plugin       # build a directory directly

embeddr-petal inspect ./my-plugin              # print introspected metadata as JSON
embeddr-petal new my-plugin                    # scaffold a fresh plugin directory
```

A plugin build produces:

- `dist/index.umd.js` + `dist/style.css` — frontend bundle (via Vite + Tailwind v4 CLI)
- `plugin.json` — manifest describing capabilities, types, UI, and frontend URLs
- Python source + assets copied into the output

The build introspects your `Plugin` subclass directly: the same class attributes you declare at runtime become the manifest fields.

## Package layout

```
embeddr_petal/
├── __init__.py            # SDK exports: Plugin, action, query, resolver, …
├── plugin.py              # Plugin base class, decorators, capability/type/feature models
├── zen.py                 # UI declarations (Panel, Page, Widget, Dock, Component, Renderable)
├── _build/                # Build tooling — not part of the plugin runtime API
│   ├── build.py           # `embeddr-petal build` implementation
│   ├── introspect.py      # Plugin class introspection
│   ├── workspace.py       # petal.workspace.toml discovery
│   └── build-tools/       # Templates (vite, tailwind configs)
└── __main__.py            # CLI entry — dispatches build / inspect / new
```

Anything under `_build/` is implementation detail. Plugin authors only ever import from the top level (`from embeddr_petal import …`) and the `zen` submodule (`from embeddr_petal.zen import …`).
