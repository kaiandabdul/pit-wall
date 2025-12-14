/**
 * Rovo Action: Suggest Assignment Rebalance
 *
 * This action analyzes workload distribution across team members and suggests
 * transferring issues from overloaded assignees to those with capacity.
 * Note: This action only provides suggestions; it does not make actual changes.
 *
 * Called by: Pit Wall Risk Agent via Rovo
 */

import { storage } from '@forge/api';
import { fetchAndEnrichSprintIssues } from '../../lib/jiraApi';
import {
  analyzeWorkload,
  findOverloadedAssignees,
  findUnderloadedAssignees,
  classifyRisks,
} from '../../lib/riskEngine';
import {
  RebalanceAssignmentsInput,
  RebalanceAssignmentsResult,
  RebalanceSuggestion,
  ProjectSettings,
  DEFAULT_THRESHOLDS,
  PitWallIssue,
} from '../../lib/types';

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
 * Validates the input parameters for the rebalance action.
 *
 * @param inputs - Raw inputs from Rovo
 * @returns Validated inputs or error
 */
function validateInputs(
  inputs: unknown
): { valid: true; data: RebalanceAssignmentsInput } | { valid: false; error: string } {
  const data = inputs as Record<string, unknown>;

  if (!data.projectKey || typeof data.projectKey !== 'string') {
    return {
      valid: false,
      error: 'Project key is required and must be a string',
    };
  }

  return {
    valid: true,
    data: {
      projectKey: data.projectKey,
    },
  };
}

/**
 * Generates rebalancing suggestions based on workload analysis.
 *
 * The algorithm:
 * 1. Identify overloaded assignees (>5 items or >2 blocked)
 * 2. Identify underloaded assignees (<3 items, 0 blocked)
 * 3. For each overloaded person, suggest moving idle/stale issues to underloaded
 *
 * @param issues - All sprint issues
 * @param overloaded - List of overloaded assignees
 * @param underloaded - List of underloaded assignees
 * @returns Array of rebalancing suggestions
 */
function generateSuggestions(
  issues: PitWallIssue[],
  overloaded: Array<{
    accountId: string;
    displayName: string;
    totalItems: number;
    blockedItems: number;
    reason: string;
  }>,
  underloaded: Array<{
    accountId: string;
    displayName: string;
    totalItems: number;
    capacity: number;
  }>
): RebalanceSuggestion[] {
  const suggestions: RebalanceSuggestion[] = [];

  // If no underloaded folks to receive work, can't make suggestions
  if (underloaded.length === 0) {
    return suggestions;
  }

  // Classify issues to identify idle/stale ones (good candidates for transfer)
  const classified = classifyRisks(issues);
  const transferableIssues = [...classified.idle, ...classified.stale];

  // Track how many items we've suggested for each underloaded person
  const suggestionCount = new Map<string, number>();
  underloaded.forEach((u) => suggestionCount.set(u.accountId, 0));

  // For each overloaded person, find their transferable issues
  for (const overloadedPerson of overloaded) {
    // Find idle/stale issues assigned to this person
    const theirTransferableIssues = transferableIssues.filter(
      (issue) => issue.assignee?.accountId === overloadedPerson.accountId
    );

    if (theirTransferableIssues.length === 0) {
      continue;
    }

    // Try to find someone with capacity
    for (const issue of theirTransferableIssues) {
      // Find best recipient (most capacity, hasn't received too many suggestions)
      const availableRecipients = underloaded
        .filter((u) => {
          const currentSuggestions = suggestionCount.get(u.accountId) || 0;
          return currentSuggestions < u.capacity;
        })
        .sort((a, b) => {
          // Sort by remaining capacity
          const aRemaining =
            a.capacity - (suggestionCount.get(a.accountId) || 0);
          const bRemaining =
            b.capacity - (suggestionCount.get(b.accountId) || 0);
          return bRemaining - aRemaining;
        });

      if (availableRecipients.length === 0) {
        break; // No more capacity available
      }

      const recipient = availableRecipients[0];

      // Create suggestion
      suggestions.push({
        fromAccountId: overloadedPerson.accountId,
        fromDisplayName: overloadedPerson.displayName,
        toAccountId: recipient.accountId,
        toDisplayName: recipient.displayName,
        issueKey: issue.key,
        reason: `${overloadedPerson.displayName} has ${overloadedPerson.totalItems} items; ${recipient.displayName} has capacity`,
      });

      // Update suggestion count
      suggestionCount.set(
        recipient.accountId,
        (suggestionCount.get(recipient.accountId) || 0) + 1
      );

      // Limit suggestions per overloaded person to avoid overwhelming changes
      if (
        suggestions.filter((s) => s.fromAccountId === overloadedPerson.accountId)
          .length >= 2
      ) {
        break;
      }
    }
  }

  return suggestions;
}

// =============================================================================
// MAIN HANDLER
// =============================================================================

/**
 * Handler for the Rebalance Assignments Rovo action.
 *
 * This function:
 * 1. Validates the input parameters
 * 2. Fetches sprint issues and analyzes workload distribution
 * 3. Identifies overloaded and underloaded team members
 * 4. Generates transfer suggestions
 * 5. Returns suggestions (no actual changes are made)
 *
 * @param req - Rovo action request containing inputs
 * @returns Structured result with suggestions and workload summary
 *
 * @example
 * // Rovo invokes this with:
 * // { projectKey: "PRJ" }
 * //
 * // Returns:
 * // {
 * //   success: true,
 * //   suggestions: [
 * //     { from: "Alice", to: "Charlie", issueKey: "PRJ-234", reason: "..." }
 * //   ],
 * //   workloadSummary: [...]
 * // }
 */
export async function rebalanceAssignmentsHandler(
  req: { payload: unknown }
): Promise<RebalanceAssignmentsResult> {
  console.log(
    'rebalanceAssignmentsHandler invoked with:',
    JSON.stringify(req.payload)
  );

  // -------------------------------------------------------------------------
  // Step 1: Validate inputs
  // -------------------------------------------------------------------------
  const validation = validateInputs(req.payload);

  if (!validation.valid) {
    console.error('Input validation failed:', validation.error);
    return {
      success: false,
      error: validation.error,
      suggestions: [],
      workloadSummary: [],
    };
  }

  const { projectKey } = validation.data;
  console.log(`Analyzing workload for project: ${projectKey}`);

  try {
    // -------------------------------------------------------------------------
    // Step 2: Fetch project settings
    // -------------------------------------------------------------------------
    const settingsKey = getSettingsKey(projectKey);
    const settings = (await storage.get(settingsKey)) as ProjectSettings | null;
    const thresholds = settings?.thresholds || DEFAULT_THRESHOLDS;

    // -------------------------------------------------------------------------
    // Step 3: Fetch sprint issues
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
        suggestions: [],
        workloadSummary: [],
      };
    }

    // -------------------------------------------------------------------------
    // Step 4: Analyze workload distribution
    // -------------------------------------------------------------------------
    const workload = analyzeWorkload(allIssues);
    const overloaded = findOverloadedAssignees(workload);
    const underloaded = findUnderloadedAssignees(workload);

    console.log(`Found ${overloaded.length} overloaded assignees`);
    console.log(`Found ${underloaded.length} underloaded assignees`);

    // -------------------------------------------------------------------------
    // Step 5: Generate suggestions
    // -------------------------------------------------------------------------
    const suggestions = generateSuggestions(
      allIssues,
      overloaded,
      underloaded
    );

    console.log(`Generated ${suggestions.length} rebalancing suggestions`);

    // -------------------------------------------------------------------------
    // Step 6: Build workload summary
    // -------------------------------------------------------------------------
    const workloadSummary = Array.from(workload.values()).map((w) => ({
      accountId: w.accountId,
      displayName: w.displayName,
      totalItems: w.totalItems,
      blockedItems: w.blockedItems,
      idleItems: w.idleItems,
    }));

    // Sort by total items descending
    workloadSummary.sort((a, b) => b.totalItems - a.totalItems);

    return {
      success: true,
      suggestions,
      workloadSummary,
    };
  } catch (error) {
    console.error('Error in rebalanceAssignmentsHandler:', error);
    return {
      success: false,
      error: `Failed to analyze workload: ${String(error)}`,
      suggestions: [],
      workloadSummary: [],
    };
  }
}

export default rebalanceAssignmentsHandler;
