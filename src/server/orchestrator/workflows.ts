export interface WorkflowDefinition {
  id: string;
  name: string;
  summary: string;
  defaultPrompt: string;
  expectedLayers: string;
  securityNote: string;
}

export const CORE_WORKFLOWS: WorkflowDefinition[] = [
  {
    id: "morning_briefing",
    name: "Morning Briefing",
    summary:
      "Summarizes recent Gmail headers, upcoming Google Calendar events, and open GitHub PRs/issues without reading untrusted bodies.",
    defaultPrompt:
      "Run my Morning Briefing: list my recent unread Gmail message headers, list my upcoming Google Calendar events for the next 3 days, and list open GitHub issues/PRs in my configured repository, then give me a concise executive briefing in Markdown.",
    expectedLayers: "Layer 1 Official API · Layer 2 GitHub/MCP",
    securityNote:
      "Stays Tier 0 read-only and untainted; triggers a visible Web Push summary and logs a workflow run when complete."
  },
  {
    id: "pr_readiness",
    name: "PR Readiness Check",
    summary:
      "Inspects open pull requests via the live GitHub API and summarizes review status, blockers, and next actions.",
    defaultPrompt:
      "Run a PR Readiness Check: list open pull requests in my configured GitHub repository, inspect the most recently updated open PR if any exist, and summarize whether it is ready to merge. Never merge without my approval.",
    expectedLayers: "Layer 2 GitHub API / MCP",
    securityNote:
      "Reading external PR/issue comments via github.get_issue marks the turn TAINTED; any subsequent write escalates to Tier 2."
  },
  {
    id: "draft_first_email",
    name: "Draft-First Email Reply",
    summary:
      "Reads your latest unread Gmail message and prepares a real Gmail draft reply instead of sending directly.",
    defaultPrompt:
      "List my unread Gmail messages, read the most recent one, and create a concise Gmail draft reply for my review. Always create a draft first and never send without explicit Tier 2 approval.",
    expectedLayers: "Layer 1 Official Gmail API",
    securityNote:
      "Reading an email body taints the turn, so PolicyEngine automatically escalates gmail.create_draft from Tier 1 to Tier 2 step-up."
  }
];
