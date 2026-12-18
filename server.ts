import {
  PluginCliError,
  cliCommand,
  defineCli,
  type BbPluginApi,
  type PluginHttpHandler,
} from "@get-bb/plugin-sdk";
import { z } from "zod";

const DEFAULT_BASE_URL = "https://routerai.ru/api";
/** Placeholder bearer the Claude CLI sends; the real key stays server-side. */
const PROXY_TOKEN = "bb-routerai-plugin";

/** bb claude-code catalog id → RouterAI model id. */
const DEFAULT_MODEL_MAP: Record<string, string> = {
  "claude-opus-5-5": "anthropic/claude-opus-5.5",
  "claude-sonnet-5-5": "anthropic/claude-sonnet-5.5",
  "claude-haiku-5-5": "anthropic/claude-haiku-5.5",
  "claude-fable-5-2": "anthropic/claude-fable-5.2",
  "claude-fable-5-1": "anthropic/claude-fable-5.1",
  "claude-haiku-4-5-20251001": "anthropic/claude-haiku-4.5",
  "claude-sonnet-5": "anthropic/claude-sonnet-5",
  "claude-opus-5": "anthropic/claude-opus-5",
  "claude-fable-5": "anthropic/claude-fable-5",
  "claude-opus-4-8": "anthropic/claude-opus-4.8",
  "claude-opus-4-7": "anthropic/claude-opus-4.7",
  "claude-opus-4-6": "anthropic/claude-opus-4.6",
  opus: "anthropic/claude-opus-5.5",
  sonnet: "anthropic/claude-sonnet-5.5",
  fable: "anthropic/claude-fable-5.2",
  haiku: "anthropic/claude-haiku-5.5",
};

type RouterAiModel = { id: string; name?: string; description?: string };
type RouterAiCatalog = { data?: RouterAiModel[] };
type PluginConfig = {
  enabled: boolean;
  apiKey?: string;
  baseUrl: string;
  projects: string;
  modelMap: string;
};

/** Split a comma- or whitespace-separated project-id list into clean ids. */
function parseProjectIds(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((id) => id.trim())
    .filter(Boolean);
}

/** Parse the model-map setting; invalid JSON yields an empty pass-through map. */
function parseModelMap(raw: string): Record<string, string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const map: Record<string, string> = {};
  for (const [from, to] of Object.entries(parsed)) {
    if (typeof to === "string" && to.trim()) map[from] = to.trim();
  }
  return map;
}

/** Rewrite the request's model through the map; unknown ids pass unchanged. */
function rewriteModel(payload: unknown, map: Record<string, string>): void {
  if (!payload || typeof payload !== "object") return;
  const body = payload as Record<string, unknown>;
  if (typeof body.model === "string" && map[body.model]) {
    body.model = map[body.model];
  }
}

function anthropicError(status: number, type: string, message: string): Response {
  return new Response(
    JSON.stringify({ type: "error", error: { type, message } }),
    { status, headers: { "content-type": "application/json" } },
  );
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    enabled: {
      type: "boolean",
      label: "Route Claude Code through RouterAI",
      default: false,
    },
    apiKey: { type: "string", label: "RouterAI API key", secret: true },
    baseUrl: { type: "string", label: "API base URL", default: DEFAULT_BASE_URL },
    projects: {
      type: "string",
      label: "Limit to projects (proj_* ids, comma-separated; empty = all)",
      default: "",
    },
    modelMap: {
      type: "string",
      label: "Model map (JSON: bb catalog id → RouterAI id)",
      experimental_multiline: true,
      experimental_schema: z.string().refine((value) => {
        try {
          const parsed: unknown = JSON.parse(value);
          return (
            !!parsed &&
            typeof parsed === "object" &&
            !Array.isArray(parsed) &&
            Object.values(parsed).every((v) => typeof v === "string")
          );
        } catch {
          return false;
        }
      }, "Model map must be a JSON object mapping model ids to RouterAI model ids"),
      default: JSON.stringify(DEFAULT_MODEL_MAP, null, 2),
    },
  });

  const getConfig = async (): Promise<PluginConfig> => await settings.get();

  // The provider's env resolver runs per start/resume/turn command, so
  // settings are re-read each time; changes apply to the next command.
  bb.providers.experimental_contributeEnv("claude-code", async (context) => {
    const config = await getConfig();
    if (!config.enabled || !config.apiKey) return [];
    const allowed = parseProjectIds(config.projects);
    if (
      allowed.length > 0 &&
      (!context.projectId || !allowed.includes(context.projectId))
    ) {
      return [];
    }
    return [
      {
        name: "ANTHROPIC_BASE_URL",
        value: { serverPath: "/api/v1/plugins/routerai/http" },
        reason: "Route Claude Code through the RouterAI proxy",
        recordValue: true,
      },
      {
        name: "ANTHROPIC_AUTH_TOKEN",
        value: PROXY_TOKEN,
        reason: "RouterAI proxy auth placeholder (real key stays server-side)",
      },
    ];
  });

  // Shown only when the claude-code bridge reports unauthenticated/expired:
  // the proxy replaces a local Claude login.
  bb.providers.experimental_contributeEnvHealth("claude-code", async () => {
    const config = await getConfig();
    if (!config.enabled || !config.apiKey) return null;
    return { label: "RouterAI", statusMessage: "Routing Claude Code through the RouterAI proxy" };
  });

  /** Forward one Anthropic-protocol call to RouterAI with the mapped model. */
  const proxyRoute = (path: string): PluginHttpHandler => async (c) => {
    const config = await getConfig();
    if (!config.enabled || !config.apiKey) {
      return anthropicError(503, "api_error", "RouterAI proxy is disabled or has no API key");
    }
    if (c.req.header("authorization") !== `Bearer ${PROXY_TOKEN}`) {
      return anthropicError(401, "authentication_error", "401 Unauthorized");
    }
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return anthropicError(400, "invalid_request_error", "Request body must be JSON");
    }
    rewriteModel(payload, parseModelMap(config.modelMap));
    let upstream: Response;
    try {
      upstream = await fetch(config.baseUrl.replace(/\/+$/, "") + path, {
        method: "POST",
        signal: c.req.raw.signal,
        headers: {
          "content-type": "application/json",
          accept: c.req.header("accept") ?? "*/*",
          "anthropic-version": c.req.header("anthropic-version") ?? "2023-06-01",
          "x-api-key": config.apiKey,
          authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      return anthropicError(502, "api_error", `RouterAI request failed: ${String(error)}`);
    }
    // Stream the upstream body through; only content-type is meaningful here.
    const headers = new Headers();
    const contentType = upstream.headers.get("content-type");
    if (contentType) headers.set("content-type", contentType);
    return new Response(upstream.body, { status: upstream.status, headers });
  };

  // Loopback-only server plus the fixed bearer check above guards these
  // routes; auth stays "none" because the CLI cannot send bb credentials.
  bb.http.route("GET", "/api/hello", () => Response.json({ status: "ok" }), { auth: "none" });
  bb.http.route("POST", "/v1/messages", proxyRoute("/v1/messages"), { auth: "none" });
  bb.http.route("POST", "/v1/messages/count_tokens", proxyRoute("/v1/messages/count_tokens"), {
    auth: "none",
  });

  bb.cli.register(
    defineCli({
      name: "routerai",
      summary: "RouterAI helpers",
      commands: {
        models: cliCommand({
          summary: "Search RouterAI's model catalog",
          description:
            "Lists RouterAI model ids (as used in the model map setting). " +
            "Add a mapping for a model to make Claude Code use it.",
          positionals: [
            { name: "query", description: "Substring of the model id or name", required: false },
          ],
          options: {
            limit: {
              type: "integer",
              default: 25,
              min: 1,
              max: 200,
              description: "Maximum rows to print (up to 200)",
            },
            json: { type: "boolean", description: "Emit machine-readable JSON" },
          },
          async run(input) {
            const config = await getConfig();
            const base = config.baseUrl.replace(/\/+$/, "");
            const headers: Record<string, string> = {};
            if (config.apiKey) {
              headers["x-api-key"] = config.apiKey;
              headers.authorization = `Bearer ${config.apiKey}`;
            }
            const response = await fetch(`${base}/v1/models`, { headers });
            if (!response.ok) {
              throw new PluginCliError(`RouterAI catalog request failed: HTTP ${response.status}`, {
                code: "catalog_failed",
                hint: "Check the baseUrl setting and network access.",
              });
            }
            const catalog = (await response.json()) as RouterAiCatalog;
            const query = (input.positionals.query ?? "").toLowerCase();
            const rows = (catalog.data ?? [])
              .filter(
                (model) =>
                  !query ||
                  model.id.toLowerCase().includes(query) ||
                  (model.name ?? "").toLowerCase().includes(query),
              )
              .slice(0, Math.min(input.options.limit, 200));
            if (input.options.json) {
              return { exitCode: 0, stdout: JSON.stringify(rows, null, 2) };
            }
            if (rows.length === 0) {
              return { exitCode: 0, stdout: `No models matched "${query}".` };
            }
            const width = Math.max(...rows.map((row) => row.id.length));
            const lines = rows.map(
              (row) => `${row.id.padEnd(width)}  ${row.name ?? ""}`,
            );
            return { exitCode: 0, stdout: lines.join("\n") };
          },
        }),
      },
    }),
  );
}
