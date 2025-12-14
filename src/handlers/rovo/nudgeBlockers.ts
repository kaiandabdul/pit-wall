/**
 * Rovo Action: Nudge Top Blockers
 *
 * This action posts reminder comments on the top blocked issues to encourage
 * resolution. It can use a custom message template or the project's default.
 *
 * Called by: Pit Wall Risk Agent via Rovo
 */

import { storage } from "@forge/api";
import { fetchAndEnrichSprintIssues, addComment } from "../../lib/jiraApi";
import { classifyRisks } from "../../lib/riskEngine";
import {
  NudgeBlockersInput,
  NudgeBlockersResult,
  ProjectSettings,
  DEFAULT_THRESHOLDS,
  DEFAULT_NUDGE_TEMPLATE,
  AddCommentResult,
  PitWallIssue,
} from "../../lib/types";

// =============================================================================
// CONSTANTS
// =============================================================================

/** Default number of blocked issues to nudge */
const DEFAULT_NUDGE_COUNT = 3;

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
 * Validates the input parameters for the nudge action.
 *
 * @param inputs - Raw inputs from Rovo
 * @returns Validated inputs or error
 */
function validateInputs(
  inputs: unknown
): { valid: true; data: NudgeBlockersInput } | { valid: false; error: string } {
  const data = inputs as Record<string, unknown>;

  if (!data.projectKey || typeof data.projectKey !== "string") {
    return {
      valid: false,
      error: "Project key is required and must be a string",
    };
  }

  const count =
    typeof data.count === "number" && data.count > 0
      ? data.count
      : DEFAULT_NUDGE_COUNT;

  const template =
    typeof data.template === "string" && data.template.trim().length > 0
      ? data.template.trim()
      : undefined;

  return {
    valid: true,
    data: {
      projectKey: data.projectKey,
      count,
      template,
    },
  };
}

/**
 * Generates a personalized nudge message for an issue.
 *
 * @param issue - The issue being nudged
 * @param template - The message template
 * @returns Personalized message string
 */
function generateNudgeMessage(issue: PitWallIssue, template: string): string {
  // For now, just use the template directly
  // Future enhancement: support placeholders like {assignee}, {issue}, etc.
  let message = template;

  // Add blocker context if available
  if (issue.blockedBy.length > 0) {
    const blockerKeys = issue.blockedBy.map((b) => b.key).join(", ");
    message += `\n\nBlocked by: ${blockerKeys}`;
  }

  return message;
}

// =============================================================================
// MAIN HANDLER
// =============================================================================

/**
 * Handler for the Nudge Top Blockers Rovo action.
 *
 * This function:
 * 1. Validates the input parameters
 * 2. Fetches sprint issues and identifies blocked ones
 * 3. Posts nudge comments on the top N blocked issues
 * 4. Returns results showing which issues were nudged
 *
 * @param req - Rovo action request containing inputs
 * @returns Structured result with nudge count and details
 *
 * @example
 * // Rovo invokes this with:
 * // { projectKey: "PRJ", count: 3, template: "Hey team..." }
 * //
 * // Returns:
 * // {
 * //   success: true,
 * //   nudgedCount: 3,
 * //   issues: ["PRJ-123", "PRJ-456", "PRJ-789"],
 * //   results: [{ success: true, issueKey: "PRJ-123", commentId: "..." }, ...]
 * // }
 */
export async function nudgeBlockersHandler(req: {
  payload: unknown;
}): Promise<NudgeBlockersResult> {
  console.log(
    "nudgeBlockersHandler invoked with:",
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
      nudgedCount: 0,
      issues: [],
      results: [],
    };
  }

  const { projectKey, count, template } = validation.data;
  console.log(`Nudging top ${count} blockers in project: ${projectKey}`);

  try {
    // -------------------------------------------------------------------------
    // Step 2: Fetch project settings
    // -------------------------------------------------------------------------
    const settingsKey = getSettingsKey(projectKey);
    const settings = (await storage.get(settingsKey)) as ProjectSettings | null;
    const thresholds = settings?.thresholds || DEFAULT_THRESHOLDS;
    const nudgeTemplate =
      template || settings?.nudgeTemplate || DEFAULT_NUDGE_TEMPLATE;

    console.log(
      "Using nudge template:",
      nudgeTemplate.substring(0, 50) + "..."
    );

    // -------------------------------------------------------------------------
    // Step 3: Fetch and classify sprint issues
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
        nudgedCount: 0,
        issues: [],
        results: [],
      };
    }

    // Classify to get blocked issues
    const classified = classifyRisks(allIssues);
    const blockedIssues = classified.blocked;

    console.log(`Found ${blockedIssues.length} blocked issues`);

    if (blockedIssues.length === 0) {
      return {
        success: true,
        nudgedCount: 0,
        issues: [],
        results: [],
      };
    }

    // -------------------------------------------------------------------------
    // Step 4: Nudge top N blocked issues
    // -------------------------------------------------------------------------
    // Take top N by risk score (already sorted)
    const issuesToNudge = blockedIssues.slice(0, count);

    // Post comments in parallel
    const nudgeResults: AddCommentResult[] = await Promise.all(
      issuesToNudge.map(async (issue) => {
        const message = generateNudgeMessage(issue, nudgeTemplate);
        console.log(`Nudging ${issue.key}...`);
        return addComment(issue.key, message);
      })
    );

    // -------------------------------------------------------------------------
    // Step 5: Compile results
    // -------------------------------------------------------------------------
    const successfulNudges = nudgeResults.filter((r) => r.success);
    const nudgedIssueKeys = nudgeResults
      .filter((r) => r.success)
      .map((r) => r.issueKey);

    console.log(
      `Successfully nudged ${successfulNudges.length} of ${issuesToNudge.length} issues`
    );

    // Log any failures
    const failures = nudgeResults.filter((r) => !r.success);
    if (failures.length > 0) {
      console.warn("Some nudges failed:", failures);
    }

    return {
      success: true,
      nudgedCount: successfulNudges.length,
      issues: nudgedIssueKeys,
      results: nudgeResults,
    };
  } catch (error) {
    console.error("Error in nudgeBlockersHandler:", error);
    return {
      success: false,
      error: `Failed to nudge blockers: ${String(error)}`,
      nudgedCount: 0,
      issues: [],
      results: [],
    };
  }
}

export default nudgeBlockersHandler;
