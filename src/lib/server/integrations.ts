// Native Integrations Ecosystem (Module H):
// Live adapters for GitHub, Slack, Notion, Gmail (SMTP), and HTTP Web Fetch/Search,
// alongside Composio and MCP. Clearly distinguishes LIVE vs MOCK/DISCONNECTED status
// and gates all external write actions through security.ts so rejected actions NEVER execute.
import nodemailer from "nodemailer";
import type { Bot, ConversationId, NativeIntegrationInfo } from "@/lib/shared/types";
import { envKey } from "./config";
import { getVaultSecrets } from "./models";
import { gateExternalAction } from "./security";

export interface ExecutionContextRef {
  bot: Bot;
  conversationId?: ConversationId;
  runId?: string;
  taskId?: string;
}

export async function getIntegrationCredentials() {
  const vault = await getVaultSecrets();
  return {
    githubToken: vault.githubToken || envKey("GITHUB_TOKEN") || envKey("GH_TOKEN"),
    slackToken: vault.slackToken || envKey("SLACK_BOT_TOKEN"),
    slackWebhook: vault.slackWebhook || envKey("SLACK_WEBHOOK_URL"),
    notionKey: vault.notionApiKey || envKey("NOTION_API_KEY"),
    gmailUser: vault.gmailUser || envKey("GMAIL_USER"),
    gmailAppPassword: vault.gmailAppPassword || envKey("GMAIL_APP_PASSWORD"),
    tavilyKey: vault.tavilyApiKey || envKey("TAVILY_API_KEY"),
    browserbaseKey: vault.browserbaseApiKey || envKey("BROWSERBASE_API_KEY"),
    composioKey: vault.composioApiKey || envKey("COMPOSIO_API_KEY"),
    vault,
  };
}

export async function listNativeIntegrations(): Promise<NativeIntegrationInfo[]> {
  const c = await getIntegrationCredentials();
  return [
    {
      id: "github",
      name: "GitHub",
      description: "Inspect repositories, source files, issues, and create issues with human approval.",
      status: "live", // Public GitHub REST API works live even without a token; PAT enables private repos + writes.
      capabilities: ["github_inspect_repo", "github_read_file", "github_list_issues", "github_create_issue"],
      configuredVia: c.vault.githubToken ? "settings" : envKey("GITHUB_TOKEN") || envKey("GH_TOKEN") ? "env" : "none",
      details: c.githubToken
        ? "Authenticated via GitHub token (read + approval-gated write)."
        : "Public repositories work live without token; add GITHUB_TOKEN for private repos & creating issues.",
    },
    {
      id: "gmail",
      name: "Gmail / SMTP Email",
      description: "Draft outreach campaigns safely and send real emails via Gmail SMTP behind approval.",
      status: c.gmailUser && c.gmailAppPassword ? "live" : "mock",
      capabilities: ["email_draft", "email_send"],
      configuredVia: c.vault.gmailUser ? "settings" : envKey("GMAIL_USER") ? "env" : "none",
      details:
        c.gmailUser && c.gmailAppPassword
          ? `Connected as ${c.gmailUser} (SMTP live; send requires approval).`
          : "email_draft writes local drafts live. Set GMAIL_USER + GMAIL_APP_PASSWORD for live SMTP send (otherwise simulated dry-run).",
    },
    {
      id: "slack",
      name: "Slack",
      description: "Read channel lists and post team summaries/alerts to Slack channels or webhooks.",
      status: c.slackToken || c.slackWebhook ? "live" : "mock",
      capabilities: ["slack_list_channels", "slack_send_message"],
      configuredVia: c.vault.slackToken || c.vault.slackWebhook ? "settings" : envKey("SLACK_BOT_TOKEN") || envKey("SLACK_WEBHOOK_URL") ? "env" : "none",
      details:
        c.slackToken || c.slackWebhook
          ? "Connected via Slack Bot Token / Webhook (approval-gated posting)."
          : "Set SLACK_BOT_TOKEN or SLACK_WEBHOOK_URL for live delivery (otherwise approval-gated simulated dry-run).",
    },
    {
      id: "notion",
      name: "Notion",
      description: "Search Notion pages/databases, read documentation, and publish reports.",
      status: c.notionKey ? "live" : "mock",
      capabilities: ["notion_search", "notion_read_page", "notion_create_page"],
      configuredVia: c.vault.notionApiKey ? "settings" : envKey("NOTION_API_KEY") ? "env" : "none",
      details: c.notionKey ? "Connected via Notion API v1." : "Set NOTION_API_KEY for live workspace pages (otherwise simulated dry-run).",
    },
    {
      id: "tavily",
      name: "Web Search & Fetch",
      description: "Live web search (Tavily or DuckDuckGo fallback) + direct HTML page extraction.",
      status: "live",
      capabilities: ["web_search", "read_page", "web_fetch"],
      configuredVia: c.vault.tavilyApiKey ? "settings" : envKey("TAVILY_API_KEY") ? "env" : "none",
      details: c.tavilyKey
        ? "Tavily API live + direct HTTP page fetch."
        : "Direct HTTP page fetch & DuckDuckGo web search active live (add TAVILY_API_KEY for deeper Tavily crawl).",
    },
    {
      id: "browserbase",
      name: "Browserbase Cloud Browser",
      description: "Interactive cloud browser sessions with live takeover view.",
      status: c.browserbaseKey ? "live" : "disconnected",
      capabilities: ["browser_goto", "browser_snapshot", "browser_click"],
      configuredVia: c.vault.browserbaseApiKey ? "settings" : envKey("BROWSERBASE_API_KEY") ? "env" : "none",
      details: c.browserbaseKey ? "Browserbase live CDP sessions active." : "Set BROWSERBASE_API_KEY to enable cloud browser.",
    },
    {
      id: "composio",
      name: "Composio App Catalog",
      description: "OAuth-managed connectors for 1,000+ SaaS apps.",
      status: c.composioKey ? "live" : "disconnected",
      capabilities: ["COMPOSIO_SEARCH_TOOLS", "COMPOSIO_MULTI_EXECUTE_TOOL"],
      configuredVia: c.vault.composioApiKey ? "settings" : envKey("COMPOSIO_API_KEY") ? "env" : "none",
      details: c.composioKey ? "Composio OAuth gateway ready." : "Optional: set COMPOSIO_API_KEY for hosted OAuth connectors.",
    },
  ];
}

// ── Live Web Search & Fetch Fallback (works even without TAVILY_API_KEY) ─

function htmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<\/(p|div|li|h1|h2|h3|h4|tr|section)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/[ \t\r]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function liveFetchWebPage(url: string): Promise<{ url: string; title: string; text: string; live: true }> {
  const res = await fetch(url, {
    headers: { "User-Agent": "OpenCrewBot/2.0 (Research Agent)" },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  const html = await res.text();
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? htmlToPlainText(titleMatch[1]).slice(0, 120) : url;
  return { url, title, text: htmlToPlainText(html).slice(0, 8000), live: true };
}

/** Reliable keyless search using Wikipedia Search API + DuckDuckGo Instant Answer JSON API. */
export async function liveDuckDuckGoSearch(
  query: string,
  maxResults = 5,
): Promise<{ results: Array<{ title: string; url: string; snippet: string }>; live: true; note?: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];

  const [ddgRes, wikiRes] = await Promise.allSettled([
    fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`, {
      headers: { "User-Agent": "OpenCrewBot/2.0" },
      signal: AbortSignal.timeout(8_000),
    }),
    fetch(
      `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${Math.min(maxResults, 5)}&utf8=&format=json`,
      {
        headers: { "User-Agent": "OpenCrewBot/2.0 (research@opencrewbot.local)" },
        signal: AbortSignal.timeout(8_000),
      },
    ),
  ]);

  if (ddgRes.status === "fulfilled" && ddgRes.value.ok) {
    const json = (await ddgRes.value.json().catch(() => null)) as {
      Heading?: string;
      AbstractText?: string;
      AbstractURL?: string;
      RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
    } | null;
    if (json?.AbstractURL && json.AbstractText) {
      results.push({ title: json.Heading || query, url: json.AbstractURL, snippet: json.AbstractText });
    }
    for (const topic of json?.RelatedTopics ?? []) {
      if (results.length >= maxResults) break;
      if (topic.FirstURL && topic.Text) {
        results.push({ title: topic.Text.split(" - ")[0].slice(0, 90), url: topic.FirstURL, snippet: topic.Text });
      }
    }
  }

  if (wikiRes.status === "fulfilled" && wikiRes.value.ok) {
    const wiki = (await wikiRes.value.json().catch(() => null)) as {
      query?: { search?: Array<{ title: string; pageid: number; snippet: string }> };
    } | null;
    for (const item of wiki?.query?.search ?? []) {
      if (results.length >= maxResults) break;
      const slug = encodeURIComponent(item.title.replace(/ /g, "_"));
      results.push({
        title: `${item.title} — Wikipedia`,
        url: `https://en.wikipedia.org/wiki/${slug}`,
        snippet: htmlToPlainText(item.snippet),
      });
    }
  }

  return {
    results: results.slice(0, maxResults),
    live: true,
    note:
      results.length === 0
        ? "No Instant Answer or Wikipedia hits found for that query without TAVILY_API_KEY. Use read_page on a direct URL or configure TAVILY_API_KEY for full web search."
        : "Keyless search combines DuckDuckGo Instant Answer + Wikipedia API. Set TAVILY_API_KEY for broader commercial web indexing.",
  };
}

// ── GitHub Adapter (Module H + Demo 4) ──────────────────────────────────

async function githubFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const { githubToken } = await getIntegrationCredentials();
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "OpenCrewBot/2.0",
      ...(githubToken ? { Authorization: `Bearer ${githubToken}` } : {}),
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`GitHub API ${res.status}: ${body.slice(0, 240) || res.statusText}`);
  }
  return (await res.json()) as T;
}

export async function githubInspectRepo(repo: string) {
  const [owner, name] = repo.trim().replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "").split("/");
  if (!owner || !name) throw new Error("Provide repo as owner/name (e.g. Studio1-OSS/OpenCrewBot).");

  const meta = await githubFetch<{
    full_name: string;
    description: string;
    default_branch: string;
    stargazers_count: number;
    open_issues_count: number;
    language: string;
    license?: { spdx_id?: string };
    html_url: string;
  }>(`/repos/${owner}/${name}`);

  const tree = await githubFetch<{ tree: Array<{ path: string; type: string; size?: number }> }>(
    `/repos/${owner}/${name}/git/trees/${meta.default_branch}?recursive=1`,
  );

  const issues = await githubFetch<Array<{ number: number; title: string; state: string; html_url: string }>>(
    `/repos/${owner}/${name}/issues?state=open&per_page=10`,
  );

  return {
    live: true,
    repo: meta.full_name,
    url: meta.html_url,
    description: meta.description,
    defaultBranch: meta.default_branch,
    language: meta.language,
    license: meta.license?.spdx_id ?? "Unknown",
    stars: meta.stargazers_count,
    openIssuesCount: meta.open_issues_count,
    topFiles: tree.tree.filter((t) => t.type === "blob").slice(0, 60).map((t) => t.path),
    openIssues: issues.map((i) => ({ number: i.number, title: i.title, url: i.html_url })),
  };
}

export async function githubReadFile(repo: string, filePath: string) {
  const [owner, name] = repo.trim().replace(/^https?:\/\/github\.com\//, "").split("/");
  const data = await githubFetch<{ content?: string; encoding?: string; html_url: string; size: number }>(
    `/repos/${owner}/${name}/contents/${filePath.replace(/^\/+/, "")}`,
  );
  const content = data.encoding === "base64" && data.content ? Buffer.from(data.content, "base64").toString("utf8") : "";
  return { live: true, repo: `${owner}/${name}`, path: filePath, url: data.html_url, size: data.size, content: content.slice(0, 10_000) };
}

export async function githubCreateIssue(ctx: ExecutionContextRef, params: { repo: string; title: string; body: string }) {
  const { githubToken } = await getIntegrationCredentials();
  const isMockRun = !githubToken;

  return gateExternalAction({
    bot: ctx.bot,
    conversationId: ctx.conversationId,
    runId: ctx.runId,
    taskId: ctx.taskId,
    toolName: "github_create_issue",
    actionTitle: `Create GitHub issue in ${params.repo}`,
    preview: `Title: "${params.title}" on repo ${params.repo}`,
    target: params.repo,
    args: params,
    simulated: isMockRun,
    execute: async () => {
      if (!githubToken) {
        return {
          simulated: true,
          created: false,
          note: "[SIMULATED DRY-RUN — GITHUB_TOKEN not set] Approved payload validated; no remote GitHub issue written.",
          preview: params,
        };
      }
      const [owner, name] = params.repo.trim().split("/");
      const issue = await githubFetch<{ number: number; html_url: string }>(`/repos/${owner}/${name}/issues`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: params.title, body: params.body }),
      });
      return { live: true, simulated: false, issueNumber: issue.number, url: issue.html_url };
    },
  });
}

// ── Slack Adapter ───────────────────────────────────────────────────────

export async function slackSendMessage(ctx: ExecutionContextRef, params: { channel: string; text: string }) {
  const { slackToken, slackWebhook } = await getIntegrationCredentials();
  const isMockRun = !slackToken && !slackWebhook;

  return gateExternalAction({
    bot: ctx.bot,
    conversationId: ctx.conversationId,
    runId: ctx.runId,
    taskId: ctx.taskId,
    toolName: "slack_send_message",
    actionTitle: `Send Slack message to ${params.channel}`,
    preview: `Channel ${params.channel}: "${params.text.slice(0, 140)}"`,
    target: params.channel,
    args: params,
    simulated: isMockRun,
    execute: async () => {
      if (slackToken) {
        const res = await fetch("https://slack.com/api/chat.postMessage", {
          method: "POST",
          headers: { Authorization: `Bearer ${slackToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({ channel: params.channel, text: params.text }),
        });
        const json = (await res.json()) as { ok: boolean; error?: string; ts?: string };
        if (!json.ok) throw new Error(`Slack error: ${json.error || "unknown"}`);
        return { live: true, simulated: false, ts: json.ts, channel: params.channel };
      }
      if (slackWebhook) {
        const res = await fetch(slackWebhook, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: `[${params.channel}] ${params.text}` }),
        });
        if (!res.ok) throw new Error(`Slack webhook HTTP ${res.status}`);
        return { live: true, simulated: false, webhook: true };
      }
      return {
        simulated: true,
        sent: false,
        note: "[SIMULATED DRY-RUN — SLACK_BOT_TOKEN/SLACK_WEBHOOK_URL not configured] Approved preview only.",
        channel: params.channel,
      };
    },
  });
}

// ── Notion Adapter ──────────────────────────────────────────────────────

export async function notionSearch(query: string) {
  const { notionKey } = await getIntegrationCredentials();
  if (!notionKey) {
    return {
      simulated: true,
      results: [],
      note: "[SIMULATED — NOTION_API_KEY not configured] Add NOTION_API_KEY to query real Notion pages.",
    };
  }
  const res = await fetch("https://api.notion.com/v1/search", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${notionKey}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, page_size: 10 }),
  });
  if (!res.ok) throw new Error(`Notion search ${res.status}`);
  const data = (await res.json()) as { results?: Array<{ id: string; url: string; object: string }> };
  return { live: true, simulated: false, results: (data.results ?? []).map((r) => ({ id: r.id, object: r.object, url: r.url })) };
}

export async function notionCreatePage(ctx: ExecutionContextRef, params: { parentPageId: string; title: string; content: string }) {
  const { notionKey } = await getIntegrationCredentials();
  const isMockRun = !notionKey;

  return gateExternalAction({
    bot: ctx.bot,
    conversationId: ctx.conversationId,
    runId: ctx.runId,
    taskId: ctx.taskId,
    toolName: "notion_create_page",
    actionTitle: `Create Notion page "${params.title}"`,
    preview: `Notion page "${params.title}" under ${params.parentPageId}`,
    target: params.parentPageId,
    args: params,
    simulated: isMockRun,
    execute: async () => {
      if (!notionKey) {
        return {
          simulated: true,
          created: false,
          note: "[SIMULATED DRY-RUN — NOTION_API_KEY not configured] Approved preview only.",
        };
      }
      const res = await fetch("https://api.notion.com/v1/pages", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${notionKey}`,
          "Notion-Version": "2022-06-28",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          parent: { page_id: params.parentPageId },
          properties: { title: { title: [{ text: { content: params.title } }] } },
          children: [
            {
              object: "block",
              type: "paragraph",
              paragraph: { rich_text: [{ type: "text", text: { content: params.content.slice(0, 1900) } }] },
            },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Notion create page ${res.status}`);
      const page = (await res.json()) as { id: string; url: string };
      return { live: true, simulated: false, id: page.id, url: page.url };
    },
  });
}

// ── Gmail / SMTP Email Adapter (Demo 7 & Email Drafting) ────────────────

export async function sendEmailAction(ctx: ExecutionContextRef, params: { to: string; subject: string; body: string }) {
  const { gmailUser, gmailAppPassword } = await getIntegrationCredentials();
  const isMockRun = !gmailUser || !gmailAppPassword;

  return gateExternalAction({
    bot: ctx.bot,
    conversationId: ctx.conversationId,
    runId: ctx.runId,
    taskId: ctx.taskId,
    toolName: "email_send",
    actionTitle: `Send email to ${params.to}`,
    preview: `To: ${params.to} | Subject: "${params.subject}" | Body preview: "${params.body.slice(0, 120)}"`,
    target: params.to,
    args: params,
    simulated: isMockRun,
    execute: async () => {
      if (!gmailUser || !gmailAppPassword) {
        return {
          simulated: true,
          sent: false,
          note: "[SIMULATED DRY-RUN — GMAIL_USER/GMAIL_APP_PASSWORD not set] Approval passed; SMTP credentials required for live delivery.",
          to: params.to,
          subject: params.subject,
        };
      }
      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: { user: gmailUser, pass: gmailAppPassword },
      });
      const info = await transporter.sendMail({
        from: gmailUser,
        to: params.to,
        subject: params.subject,
        text: params.body,
      });
      return { live: true, simulated: false, messageId: info.messageId, accepted: info.accepted };
    },
  });
}
