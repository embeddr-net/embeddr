# Personal Plugins

This directory is a workspace for **personal, in-development, or community plugins**.

Everything inside this directory (other than this README and `.gitignore`) is **gitignored** — perfect for:

- Plugins you're prototyping locally before they're ready for the official tree
- Community plugins not part of the official Embeddr distribution
- Personal forks or experiments

Petal scans this directory just like `apps/`, `core/`, `dev/`, and `effects/`, so plugins here are fully buildable and runnable — they just don't get tracked by git.

## Adding a plugin here

```sh
cd plugins/personal
git clone https://github.com/someone/their-plugin.git
# or copy a local plugin in — it'll be ignored automatically
```

## Using your personal plugin

Same as any other plugin — Petal will discover it on the next build.
