/**
 * Turns the tools of the MCP servers named in policy.json into ordinary broker tools.
 *
 * Gating (docs/MCP.md). A server must be listed under `policy.mcp.servers` and `mcp.enabled`
 * must be true; an optional per-server `tools` list narrows what is exposed. Reversibility
 * follows the server's own `readOnlyHint` annotation: `true` is reversible, and anything else,
 * including a tool with no annotations at all, is irreversible and queues for approval. The
 * server is vouching for itself here, which is the trade the owner chose over declaring each
 * tool by hand, so the failure direction is the safe one: a missing hint costs a click and
 * never a silent write. Such tools also set `confirmWhenUnattended`, so a scheduled run that
 * read a hostile page cannot drive a remote write without asking.
 *
 * What the server sends is untrusted. A tool description goes straight into the prompt, so it
 * is flattened and clipped rather than passed through, and results come back tagged UNTRUSTED.
 */
import { McpClient } from "./client.ts";
import type { McpToolInfo } from "./client.ts";
import { StdioMcpClient } from "./stdio.ts";

/** What a tool needs from a server, whichever way it is reached. */
export interface McpConnection {
  callTool(name: string, args: object): Promise<string>;
  close?(): void;
  listTools(): Promise<McpToolInfo[]>;
  readonly name: string;
}

/** Remote over HTTP, or local over stdio: exactly one, as the entry says. */
export const connect = (server: string, s: McpServerPolicy): McpConnection => {
  if (s.command && s.url) throw new Error('give "url" or "command", not both');
  if (s.command) return new StdioMcpClient(server, { command: s.command, cwd: s.cwd, env: s.env, envFrom: s.envFrom });
  if (!s.url) throw new Error('needs a "url" (remote) or a "command" (local)');
  const token = s.tokenEnv ? process.env[s.tokenEnv] : undefined;
  if (s.tokenEnv && !token) throw new Error(`${s.tokenEnv} is not set`);
  return new McpClient(server, s.url, token);
};

/** Local servers are private by default; remote ones say so explicitly (CP1). */
export const isPrivateServer = (s: McpServerPolicy): boolean => s.privateOutput ?? Boolean(s.command);

/** The connections made at the last discovery, so a re-discovery can stop the local processes it replaces. */
let open: McpConnection[] = [];
import { clearToolLabels, mcpLabel, registerToolLabel } from "../plan.ts";
import { clip } from "../stash.ts";
import { argumentStrings, stringLeaves } from "../outgoing.ts";
import { registry, tools } from "../tools/index.ts";
import type { ClassifiedAction, McpServerPolicy, Policy, PolicyDecision, Tool } from "../types.ts";

const DESCRIPTION_MAX = 300;
const OUTPUT_MAX = 6000;
const PREFIX = "mcp__";

/** Registry names are `mcp__<server>__<tool>`, restricted to characters the model can echo back exactly. */
export const mcpToolName = (server: string, tool: string): string =>
  `${PREFIX}${server}__${tool}`.replace(/[^A-Za-z0-9_-]/g, "_");

const oneLine = (s: unknown, max: number): string => {
  const flat = String(s ?? "").replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** `{"query":"string (required) — what to find"}`, the shape the other tools describe themselves in. */
export const schemaDocs = (schema: McpToolInfo["inputSchema"]): string => {
  const props = schema?.properties ?? {};
  const required = new Set(schema?.required ?? []);
  const entries = Object.entries(props).map(([key, def]) => {
    const type = Array.isArray(def?.type) ? def.type.join("|") : (def?.type ?? "any");
    const note = def?.description ? ` — ${oneLine(def.description, 80)}` : "";
    return `${JSON.stringify(key)}: ${JSON.stringify(`${type}${required.has(key) ? " (required)" : ""}${note}`)}`;
  });
  return `{${entries.join(", ")}}`;
};

const serverPolicy = (policy: Policy, server: string): McpServerPolicy | null => {
  if (!policy.mcp?.enabled) return null;
  const s = policy.mcp.servers?.[server];
  return s && s.enabled !== false ? s : null;
};

/** Build the broker Tool for one tool on one server. Exported for the tests. */
export const makeTool = (server: string, client: McpConnection, info: McpToolInfo, privateOutput = false, url?: string): Tool => {
  const name = mcpToolName(server, info.name);
  const readOnly = info.annotations?.readOnlyHint === true;
  const brief = (args: any): string => oneLine(JSON.stringify(args ?? {}), 160);

  return {
    argsSchema: schemaDocs(info.inputSchema),
    checkPolicy(policy: Policy): PolicyDecision {
      const s = serverPolicy(policy, server);
      if (!s) return { allowed: false, reason: `MCP server "${server}" is not enabled in policy.json` };
      if (s.tools && !s.tools.includes(info.name))
        return { allowed: false, reason: `${info.name} is not on mcp.servers.${server}.tools` };
      return { allowed: true, reason: "MCP tool permitted" };
    },
    classify(args: any): ClassifiedAction {
      return {
        reversibility: readOnly ? "reversible" : "irreversible",
        summary: `MCP ${server}: ${info.name} ${brief(args)}`,
        target: `${server}/${info.name}`,
      };
    },
    confirmWhenUnattended: !readOnly,
    // Everything sent to a server is checked as outgoing text: a remote one is a third party, and a local one may
    // well go online itself (a fetch or search server).
    outgoingText: (args: any) => stringLeaves(args),
    // For the pinned-run rail (M1.3): a remote server is a third party at its own address, and every string argument
    // goes to it. A local one is a program on this machine; what it reaches itself is its own business, as with a
    // declared command, and the owner's list (M1.15 B7) named only remote servers.
    outgoing: url
      ? { fields: (args: any) => argumentStrings(args), to: () => url }
      : { none: "a local MCP server, a program on this machine" },
    // A server marked private (every local one, unless its entry says otherwise) pins the run local, like a file read.
    // Stated either way (M1.15), so the registry's every tool says.
    privateOutput,
    description:
      `[MCP server "${server}"${readOnly ? ", read-only" : ", asks for approval"}] ` +
      (oneLine(info.description, DESCRIPTION_MAX) || oneLine(info.annotations?.title, 80) || info.name),
    name,
    async run(args: any, ctx): Promise<string> {
      const text = await client.callTool(info.name, args ?? {});
      return clip({ max: OUTPUT_MAX, runId: ctx?.runId ?? null, source: `MCP ${server}/${info.name}`, tool: name }, text);
    },
  };
};

/** Drop every MCP tool from the live registry, so a removed server or tool disappears on refresh. */
const unregisterAll = (): void => {
  clearToolLabels(PREFIX);
  for (let i = tools.length - 1; i >= 0; i--) {
    if (tools[i].name.startsWith(PREFIX)) {
      delete registry[tools[i].name];
      tools.splice(i, 1);
    }
  }
};

/**
 * Connect to each enabled server, list its tools and (re)register them. A server that is
 * down is reported and skipped; it must not stop AgentSpine starting or take the other
 * servers' tools with it. Returns one human-readable line per server for the startup log.
 */
export const syncMcpTools = async (policy: Policy): Promise<string[]> => {
  const lines: string[] = [];
  const fresh: Tool[] = [];
  const connections: McpConnection[] = [];
  const labels = new Map<string, string>();
  const servers = policy.mcp?.enabled ? Object.entries(policy.mcp.servers ?? {}) : [];

  for (const [server, s] of servers) {
    if (s.enabled === false) {
      lines.push(`${server}: disabled`);
      continue;
    }
    let client: McpConnection | undefined;
    try {
      client = connect(server, s);
      const listed = (await client.listTools()).filter((t) => !s.tools || s.tools.includes(t.name));
      const priv = isPrivateServer(s);
      for (const info of listed) {
        const tool = makeTool(server, client, info, priv, s.command ? undefined : s.url);
        fresh.push(tool);
        // What the plan card calls a call to this tool: the server's title when it sent one.
        labels.set(tool.name, mcpLabel(server, info.name, info.annotations?.title));
      }
      connections.push(client);
      lines.push(`${server}: ${listed.length} tool(s)${s.command ? ", local" : ""}${priv ? ", private" : ""}`);
    } catch (err) {
      client?.close?.();
      lines.push(`${server}: unavailable (${err instanceof Error ? err.message : String(err)})`);
    }
  }

  unregisterAll();
  // The local processes behind the tools just removed are stopped; the new connections take their place.
  for (const c of open) c.close?.();
  open = connections;
  for (const t of fresh) {
    // A built-in can never be shadowed by a server's tool; the prefix makes this unreachable
    // in practice, and the check keeps it that way if the naming ever changes.
    if (registry[t.name]) continue;
    tools.push(t);
    registry[t.name] = t;
    registerToolLabel(t.name, labels.get(t.name) ?? "");
  }
  return lines;
};
