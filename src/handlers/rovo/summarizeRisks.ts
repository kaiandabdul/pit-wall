/**
 * Rovo Action: Summarize Sprint Risks
 *
 * This action analyzes the current sprint and returns a summary of at-risk
 * issues including blocked, idle, unassigned, and stale-in-status items.
 *
 * Called by: Pit Wall Risk Agent via Rovo
 */

import { storage } from "@forge/api";
import { fetchAndEnrichSprintIssues } from "../../lib/jiraApi";
import {
  classifyRisks,
  generateRiskSummary,
  getTotalRiskCount,
  getPrimaryRiskReason,
  getRiskReasonLabel,
} from "../../lib/riskEngine";
import {
  SummarizeRisksInput,
  SummarizeRisksResult,
  ProjectSettings,
  DEFAULT_THRESHOLDS,
  PitWallIssue,
} from "../../lib/types";

// =============================================================================
// CONSTANTS
// =============================================================================

/** Default maximum number of issues to include in summary */
const DEFAULT_MAX_RESULTS = 5;

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Generates the storage key for project settings.
 *
 * @param projectKey - The Jira project key
 * @returns Storage key string
 */
function getSettingsKey(projectKey: string): string {
  return `pit-wall-settings-${projectKey}`;
}

/**
 * Validates the input parameters for the summarize action.
 *
 * @param inputs - Raw inputs from Rovo
 * @returns Validated inputs or error
 */
function validateInputs(
  inputs: unknown
):
  | { valid: true; data: SummarizeRisksInput }
  | { valid: false; error: string } {
  const data = inputs as Record<string, unknown>;

  if (!data.projectKey || typeof data.projectKey !== "string") {
    return {
      valid: false,
      error: "Project key is required and must be a string",
    };
  }

  const maxResults =
    typeof data.maxResults === "number" && data.maxResults > 0
      ? data.maxResults
      : DEFAULT_MAX_RESULTS;

  return {
    valid: true,
    data: {
      projectKey: data.projectKey,
      maxResults,
    },
  };
}

/**
 * Formats a single issue for the summary output.
 *
 * @param issue - The enriched issue
 * @returns Formatted issue object for response
 */
function formatIssueForSummary(issue: PitWallIssue): {
  key: string;
  summary: string;
  riskReason: string;
} {
  const primaryReason = getPrimaryRiskReason(issue.risk.riskReasons);
  const reasonLabel = primaryReason
    ? getRiskReasonLabel(primaryReason)
    : "At Risk";

  return {
    key: issue.key,
    summary: issue.summary,
    riskReason: reasonLabel,
  };
}

// =============================================================================
// MAIN HANDLER
// =============================================================================

/**
 * Handler for the Summarize Sprint Risks Rovo action.
 *
 * This function:
 * 1. Validates the input parameters
 * 2. Fetches sprint issues using project settings/thresholds
 * 3. Classifies issues by risk reason
 * 4. Generates a human-readable summary
 * 5. Returns structured results for the Rovo agent
 *
 * @param req - Rovo action request containing inputs
 * @returns Structured result with summary text and issue list
 *
 * @example
 * // Rovo invokes this with:
 * // { projectKey: "PRJ", maxResults: 5 }
 * //
 * // Returns:
 * // {
 * //   success: true,
 * //   summary: "Top 5 risks in sprint:\n1. PRJ-123 (Blocked): Fix payment flow...",
 * //   issues: [{ key: "PRJ-123", summary: "Fix payment flow", riskReason: "Blocked" }]
 * // }
 */
export async function summarizeRisksHandler(req: {
  payload: unknown;
}): Promise<SummarizeRisksResult> {
  console.log(
    "summarizeRisksHandler invoked with:",
    JSON.stringify(req.payload)
  );

  // -------------------------------------------------------------------------
  // Step 1: Validate inputs
  // -------------------------------------------------------------------------
  const validation = validateInputs(req.payload);

  if (validation.valid === false) {
    console.error("Input validation failed:", validation.error);
    return {
      success: false,
      error: validation.error,
      summary: "",
      issues: [],
    };
  }

  const { projectKey, maxResults } = validation.data;
  console.log(
    `Summarizing risks for project: ${projectKey}, max: ${maxResults}`
  );

  try {
    // -------------------------------------------------------------------------
    // Step 2: Fetch project settings for thresholds
    // -------------------------------------------------------------------------
    const settingsKey = getSettingsKey(projectKey);
    const settings = (await storage.get(settingsKey)) as ProjectSettings | null;
    const thresholds = settings?.thresholds || DEFAULT_THRESHOLDS;

    console.log("Using thresholds:", JSON.stringify(thresholds));

    // -------------------------------------------------------------------------
    // Step 3: Fetch and enrich sprint issues
    // -------------------------------------------------------------------------
    const allIssues = await fetchAndEnrichSprintIssues(
      projectKey,
      undefined, // Use active sprint
      thresholds
    );

    console.log(`Fetched ${allIssues.length} issues from sprint`);

    if (allIssues.length === 0) {
      return {
        success: true,
        summary: `No issues found in active sprint for project ${projectKey}. Either no sprint is active or the sprint is empty.`,
        issues: [],
      };
    }

    // -------------------------------------------------------------------------
    // Step 4: Classify issues and filter to risky ones
    // -------------------------------------------------------------------------
    const classified = classifyRisks(allIssues);
    const totalRisks = getTotalRiskCount(classified);

    // Collect all risky issues (non-clean)
    const riskyIssues: PitWallIssue[] = [
      ...classified.blocked,
      ...classified.idle,
      ...classified.unassigned,
      ...classified.stale,
    ];

    // Sort by risk score (highest first)
    riskyIssues.sort((a, b) => b.risk.riskScore - a.risk.riskScore);

    console.log(`Found ${totalRisks} risky issues`);

    // -------------------------------------------------------------------------
    // Step 5: Generate summary
    // -------------------------------------------------------------------------
    const summary = generateRiskSummary(riskyIssues, maxResults);

    // Format issues for response (take top N)
    const topIssues = riskyIssues
      .slice(0, maxResults)
      .map(formatIssueForSummary);

    // -------------------------------------------------------------------------
    // Step 6: Return structured result
    // -------------------------------------------------------------------------
    return {
      success: true,
      summary,
      issues: topIssues,
    };
  } catch (error) {
    console.error("Error in summarizeRisksHandler:", error);
    return {
      success: false,
      error: `Failed to summarize risks: ${String(error)}`,
      summary: "",
      issues: [],
    };
  }
}

export default summarizeRisksHandler;
