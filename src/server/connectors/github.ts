import type { AgentTool } from "../tools/guardWrapper.ts";

const GITHUB_API = "https://api.github.com";
const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const BRANCH_PATTERN = /^[A-Za-z0-9._/-]{1,120}$/;

function validateRepo(raw: unknown, fallbackRepo: string): string {
  const repo = typeof raw === "string" && raw.trim() ? raw.trim() : fallbackRepo;
  if (!REPO_PATTERN.test(repo) || repo.includes("..")) {
    throw new Error(`Invalid GitHub repository format: "${repo}". Expected owner/name.`);
  }
  return repo;
}

async function githubFetchJson<T>(
  apiPath: string,
  token: string,
  init: RequestInit,
  signal: AbortSignal
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "personal-ai-bot-v2",
    "X-GitHub-Api-Version": "2022-11-28",
    ...(init.headers as Record<string, string> | undefined)
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (init.body) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${GITHUB_API}${apiPath}`, {
    ...init,
    signal,
    headers
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`GitHub API (${res.status}): ${text.slice(0, 300)}`);
  }
  return text ? (JSON.parse(text) as T) : ({} as T);
}

export function buildGitHubTools(params: {
  token: string;
  defaultRepo: string;
}): AgentTool[] {
  return [
    {
      name: "github.list_issues",
      functionName: "github_list_issues",
      description:
        "List open issues and pull requests in an allowed GitHub repository via the real GitHub REST API (Tier 0 read-only, Layer 2).",
      executionLayer: 2,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          repo: {
            type: "string",
            description: `Repository in owner/name format (default: ${params.defaultRepo})`
          }
        }
      },
      async execute(args, ctx) {
        const repo = validateRepo(args.repo, params.defaultRepo);
        const items = await githubFetchJson<
          Array<{
            number: number;
            title: string;
            state: string;
            html_url: string;
            user?: { login?: string };
            pull_request?: Record<string, unknown>;
            updated_at: string;
          }>
        >(`/repos/${repo}/issues?state=open&per_page=15`, params.token, { method: "GET" }, ctx.signal);

        const pullRequests = items
          .filter((i) => Boolean(i.pull_request))
          .map((i) => ({
            number: i.number,
            title: i.title,
            author: i.user?.login ?? "unknown",
            url: i.html_url,
            updatedAt: i.updated_at
          }));

        const issues = items
          .filter((i) => !i.pull_request)
          .map((i) => ({
            number: i.number,
            title: i.title,
            author: i.user?.login ?? "unknown",
            url: i.html_url,
            updatedAt: i.updated_at
          }));

        return {
          layer: 2,
          source: "github_rest_api",
          authenticated: Boolean(params.token),
          repo,
          pullRequests,
          issues
        };
      }
    },
    {
      name: "github.get_issue",
      functionName: "github_get_issue",
      description:
        "Read full details and comments of a GitHub issue or pull request via the GitHub API (Layer 2). UNTRUSTED SOURCE: marks turn as tainted.",
      executionLayer: 2,
      idempotent: true,
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Repository in owner/name format" },
          issueNumber: { type: "number", description: "Issue or PR number" }
        },
        required: ["repo", "issueNumber"]
      },
      async execute(args, ctx) {
        const repo = validateRepo(args.repo, params.defaultRepo);
        const num = Number.parseInt(String(args.issueNumber ?? ""), 10);
        if (!Number.isFinite(num) || num <= 0) {
          throw new Error("Valid positive issueNumber is required.");
        }

        const [issue, comments] = await Promise.all([
          githubFetchJson<{
            number: number;
            title: string;
            state: string;
            body: string | null;
            html_url: string;
            user?: { login?: string };
          }>(`/repos/${repo}/issues/${num}`, params.token, { method: "GET" }, ctx.signal),
          githubFetchJson<
            Array<{ user?: { login?: string }; body?: string; created_at?: string }>
          >(`/repos/${repo}/issues/${num}/comments?per_page=10`, params.token, { method: "GET" }, ctx.signal)
        ]);

        return {
          layer: 2,
          source: "github_rest_api",
          repo,
          number: issue.number,
          title: issue.title,
          state: issue.state,
          author: issue.user?.login ?? "unknown",
          url: issue.html_url,
          untrustedBody: (issue.body ?? "").slice(0, 8000),
          untrustedComments: comments.map((c) => ({
            author: c.user?.login ?? "unknown",
            body: (c.body ?? "").slice(0, 1500),
            createdAt: c.created_at ?? null
          }))
        };
      }
    },
    {
      name: "github.create_branch",
      functionName: "github_create_branch",
      description:
        "Create a new feature branch in an allowed GitHub repository (Tier 1 reversible write; escalates to Tier 2 when tainted; requires GITHUB_MCP_TOKEN).",
      executionLayer: 2,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Allowed repository name (owner/repo)" },
          branch: { type: "string", description: "New feature branch name (e.g. feat/push-alerts)" }
        },
        required: ["repo", "branch"]
      },
      async execute(args, ctx) {
        if (!params.token) {
          throw new Error(
            "GITHUB_MCP_TOKEN is not configured on the host server. Add a GitHub Personal Access Token in environment secrets to create branches."
          );
        }
        const repo = validateRepo(args.repo, params.defaultRepo);
        const branch = String(args.branch ?? "").trim();
        if (!BRANCH_PATTERN.test(branch) || branch.includes("..") || branch.startsWith("/")) {
          throw new Error(`Invalid branch name: "${branch}".`);
        }

        const repoMeta = await githubFetchJson<{ default_branch: string }>(
          `/repos/${repo}`,
          params.token,
          { method: "GET" },
          ctx.signal
        );
        const baseBranch = repoMeta.default_branch || "main";
        const refData = await githubFetchJson<{ object: { sha: string } }>(
          `/repos/${repo}/git/ref/heads/${encodeURIComponent(baseBranch)}`,
          params.token,
          { method: "GET" },
          ctx.signal
        );

        await githubFetchJson(
          `/repos/${repo}/git/refs`,
          params.token,
          {
            method: "POST",
            body: JSON.stringify({
              ref: `refs/heads/${branch}`,
              sha: refData.object.sha
            })
          },
          ctx.signal
        );

        return {
          layer: 2,
          source: "github_rest_api",
          status: "branch_created",
          repo,
          branch,
          base: baseBranch,
          sha: refData.object.sha
        };
      }
    },
    {
      name: "github.merge_pull_request",
      functionName: "github_merge_pull_request",
      description:
        "Merge a pull request into the base branch via the GitHub API (Tier 2 serious action — requires WebAuthn biometric or TOTP and GITHUB_MCP_TOKEN).",
      executionLayer: 2,
      idempotent: false,
      parameters: {
        type: "object",
        properties: {
          repo: { type: "string", description: "Allowed repository name (owner/repo)" },
          pullNumber: { type: "number", description: "Pull request number" }
        },
        required: ["repo", "pullNumber"]
      },
      async execute(args, ctx) {
        if (!params.token) {
          throw new Error(
            "GITHUB_MCP_TOKEN is not configured on the host server. Add a GitHub Personal Access Token in environment secrets to merge PRs."
          );
        }
        const repo = validateRepo(args.repo, params.defaultRepo);
        const pullNumber = Number.parseInt(String(args.pullNumber ?? ""), 10);
        if (!Number.isFinite(pullNumber) || pullNumber <= 0) {
          throw new Error("Valid positive pullNumber is required.");
        }

        const merged = await githubFetchJson<{ sha: string; merged: boolean; message: string }>(
          `/repos/${repo}/pulls/${pullNumber}/merge`,
          params.token,
          {
            method: "PUT",
            body: JSON.stringify({ merge_method: "squash" })
          },
          ctx.signal
        );

        return {
          layer: 2,
          source: "github_rest_api",
          status: merged.merged ? "merged" : "not_merged",
          repo,
          pullNumber,
          sha: merged.sha,
          message: merged.message,
          mergedAt: new Date().toISOString()
        };
      }
    }
  ];
}
