# bb-plugin-routerai

Routes BB's **Claude Code** provider through [RouterAI](https://routerai.ru) —
an OpenAI/Anthropic-compatible LLM gateway with pay-as-you-go billing in
rubles.

When enabled with an API key, the plugin contributes two environment
variables to every `claude-code` provider command via
`bb.providers.experimental_contributeEnv`:

- `ANTHROPIC_BASE_URL` — the RouterAI API base (default
  `https://routerai.ru/api`; RouterAI serves the Anthropic Messages protocol
  at `/v1/messages`);
- `ANTHROPIC_AUTH_TOKEN` — the stored RouterAI API key.

Everything else about Claude Code threads is unchanged: tools, permissions,
compaction and the model picker keep working, because RouterAI proxies the
same Claude model ids.

## Settings (Settings → Installed plugins → RouterAI, or `bb plugin config`)

| Setting    | Type   | Meaning                                                    |
| ---------- | ------ | ---------------------------------------------------------- |
| `enabled`  | bool   | Master switch (default off).                               |
| `apiKey`   | secret | RouterAI API key; stored in the plugin's `secrets/` (0600). |
| `baseUrl`  | string | API base URL, default `https://routerai.ru/api`.           |
| `projects` | string | Comma-separated `proj_*` ids; empty means all projects.    |

Settings are re-read on every provider command; changes apply from the next
command without a reload.

## Install from source

```sh
bb plugin install /path/to/bb-plugin-routerai --yes
```

## Constraints

- Claude Code must prefer the explicit `ANTHROPIC_AUTH_TOKEN` over a locally
  stored OAuth login; if a machine is signed in to a Claude subscription,
  verify routing in a thread (`provider.env-resolved` timeline rows record the
  contributed names).
- `recordValue` is set only for `ANTHROPIC_BASE_URL` (a URL, not a secret);
  the key is never recorded in timeline events.
