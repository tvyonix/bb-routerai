import type { BbPluginApi } from "@get-bb/plugin-sdk";

const DEFAULT_BASE_URL = "https://routerai.ru/api";

/** Split a comma- or whitespace-separated project-id list into clean ids. */
function parseProjectIds(raw: string): string[] {
  return raw
    .split(/[\s,]+/)
    .map((id) => id.trim())
    .filter(Boolean);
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
  });

  // The provider's env resolver runs per start/resume/turn command, so
  // settings are re-read each time; changes apply to the next command.
  bb.providers.experimental_contributeEnv("claude-code", async (context) => {
    const config = await settings.get();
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
        value: config.baseUrl,
        reason: "Route Claude Code through RouterAI",
        recordValue: true,
      },
      {
        name: "ANTHROPIC_AUTH_TOKEN",
        value: config.apiKey,
        reason: "RouterAI API key",
      },
    ];
  });

  // Shown only when the claude-code bridge reports unauthenticated/expired:
  // the contributed key replaces a local Claude login.
  bb.providers.experimental_contributeEnvHealth("claude-code", async () => {
    const config = await settings.get();
    if (!config.enabled || !config.apiKey) return null;
    return {
      label: "RouterAI",
      statusMessage: `Routing Claude Code through ${config.baseUrl}`,
    };
  });
}
