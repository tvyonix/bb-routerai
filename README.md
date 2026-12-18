# bb-plugin-routerai

Routes BB's **Claude Code** provider through [RouterAI](https://routerai.ru) —
an OpenAI/Anthropic-compatible LLM gateway with pay-as-you-go billing in
rubles.

When enabled with an API key, the plugin contributes to every `claude-code`
provider command (via `bb.providers.experimental_contributeEnv`):

- `ANTHROPIC_BASE_URL` — the plugin's own proxy route on the bb server
  (`{ serverPath: "/api/v1/plugins/routerai/http" }`);
- `ANTHROPIC_AUTH_TOKEN` — a fixed local placeholder, so the real key never
  leaves the server process.

The proxy rewrites each request's `model` through the **model map** setting,
injects the stored RouterAI key, and forwards to RouterAI
(`https://routerai.ru/api/v1/messages`, Anthropic protocol), streaming SSE
responses back unchanged. The plugin also answers the CLI's `/api/hello`
probe and forwards `count_tokens`.

## Why the model map

bb's Claude Code catalog sends ids like `claude-opus-5-5`; RouterAI's ids
look like `anthropic/claude-opus-5.5` (641 models). Env-level model alias
variables cannot rewrite the literal id the bridge passes, so the mapping
happens in the proxy. Unmapped ids pass through unchanged.

## Settings (Settings → Installed plugins → RouterAI, or `bb plugin config`)

| Setting    | Type   | Meaning                                                     |
| ---------- | ------ | ----------------------------------------------------------- |
| `enabled`  | bool   | Master switch (default off).                                |
| `apiKey`   | secret | RouterAI API key; stored in the plugin's `secrets/` (0600). |
| `baseUrl`  | string | API base URL, default `https://routerai.ru/api`.            |
| `projects` | string | Comma-separated `proj_*` ids; empty means all projects.     |
| `modelMap` | string | JSON object mapping bb catalog ids to RouterAI ids (multiline editor). Defaults cover the whole bb Claude catalog; add any entry to point a slot at another RouterAI model. |

Finding RouterAI model ids: `bb routerai models <query>` searches the live
catalog by id or name (for example `bb routerai models gemini`,
`bb routerai models "claude opus"`); `--json` and `--limit` supported.

The model picker still shows bb's Claude catalog slots; the map decides which
RouterAI model each slot actually runs (for example, point `opus` at
`google/gemini-3.1-pro-preview` if you like). Settings are re-read per
request and per provider command; changes apply without a reload.

## Install

```sh
bb plugin install "git:https://github.com/tvyonix/bb-routerai.git@main" --yes
```

## Security notes

- Proxy routes use `auth: "none"` guarded by the fixed placeholder bearer:
  the bb server binds loopback only, and the Claude CLI cannot present bb
  credentials. The RouterAI key stays in the plugin's server-side secret
  store and is never recorded in timeline events.
- `recordValue` is set only for the proxy URL.
