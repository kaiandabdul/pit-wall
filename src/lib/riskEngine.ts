/**
 * Pit Wall Risk Engine
 *
 * Pure functions for computing and classifying sprint risks.
 * This module contains no side effects - all functions take input and return output
 * without making API calls or modifying external state.
 */

import {
  PitWallIssue,
  RiskMetrics,
  RiskReason,
  RiskThresholds,
  ClassifiedRisks,
  DEFAULT_THRESHOLDS,
} from './types';

// =============================================================================
// CONSTANTS
// =============================================================================

/** Maximum risk score value */
const MAX_RISK_SCORE = 100;

/** Risk score weights for each risk reason */
const RISK_WEIGHTS: Record<RiskReason, number> = {
  blocked: 40, // Blocked issues are highest priority
  unassigned: 25, // Unassigned issues need immediate attention
  idle: 20, // Idle issues may indicate problems
  'stale-in-status': 15, // Stale issues are concerning but less urgent
  'no-assignee-change': 10, // Minor risk indicator
};

/** Milliseconds in one day (for date calculations) */
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// =============================================================================
// UTILITY FUNCTIONS
// =============================================================================

/**
 * Calculates the number of days between two dates.
 *
 * @param startDate - Earlier date (ISO string or Date)
 * @param endDate - Later date (ISO string or Date), defaults to now
 * @returns Number of full days between the dates
 *
 * @example
 * const days = daysBetween('2024-01-01', '2024-01-05'); // returns 4
 */
export function daysBetween(
  startDate: string | Date,
  endDate: string | Date = new Date()
): number {
  const start = new Date(startDate);
  const end = new Date(endDate);

  // Ensure we get absolute difference (no negative days)
  const diffMs = Math.abs(end.getTime() - start.getTime());
  return Math.floor(diffMs / MS_PER_DAY);
}

/**
 * Converts days to seconds for timeInStatus calculations.
 *
 * @param days - Number of days
 * @returns Equivalent number of seconds
 */
export function daysToSeconds(days: number): number {
  return days * 24 * 60 * 60;
}

// =============================================================================
// RISK COMPUTATION
// =============================================================================

/**
 * Computes risk metrics for a single issue based on its current state
 * and the configured thresholds.
 *
 * This is a pure function - it examines the issue data and returns computed
 * risk information without modifying anything.
 *
 * @param issue - The issue to analyze (must have all fields populated)
 * @param thresholds - Risk thresholds to apply (uses defaults if not provided)
 * @returns Computed risk metrics including reasons and score
 *
 * @example
 * const metrics = computeRisk(issue, { idleDays: 3, staleDays: 5, ... });
 * if (metrics.riskScore > 50) {
 *   console.log('High risk issue:', metrics.riskReasons);
 * }
 */
export function computeRisk(
  issue: PitWallIssue,
  thresholds: RiskThresholds = DEFAULT_THRESHOLDS
): RiskMetrics {
  const riskReasons: RiskReason[] = [];
  const now = new Date();

  // Calculate idle days (days since last update)
  const idleDays = daysBetween(issue.updated, now);

  // Calculate time in status (we use updated as proxy since we don't have
  // status change history without additional API calls)
  const timeInStatus = daysToSeconds(idleDays);

  // ---------------------------------------------------------------------
  // Rule 1: Blocked
  // ---------------------------------------------------------------------
  // Issue is blocked if it has the Blocked flag set OR status is "Blocked"
  if (thresholds.includeBlocked && issue.isBlocked) {
    riskReasons.push('blocked');
  }

  // ---------------------------------------------------------------------
  // Rule 2: Unassigned
  // ---------------------------------------------------------------------
  // Issue is unassigned if assignee field is null/empty
  if (thresholds.includeUnassigned && !issue.assignee) {
    riskReasons.push('unassigned');
  }

  // ---------------------------------------------------------------------
  // Rule 3: Idle
  // ---------------------------------------------------------------------
  // Issue is idle if no updates in X days (configurable threshold)
  if (idleDays >= thresholds.idleDays) {
    riskReasons.push('idle');
  }

  // ---------------------------------------------------------------------
  // Rule 4: Stale in Status
  // ---------------------------------------------------------------------
  // Issue is stale if in same status for X days without activity
  // We check if idle AND the idle period exceeds stale threshold
  // (In a real implementation, we'd track status change timestamps separately)
  if (idleDays >= thresholds.staleDays) {
    riskReasons.push('stale-in-status');
  }

  // ---------------------------------------------------------------------
  // Compute Risk Score
  // ---------------------------------------------------------------------
  // Score is sum of weights for each risk reason, capped at MAX_RISK_SCORE
  let riskScore = 0;
  for (const reason of riskReasons) {
    riskScore += RISK_WEIGHTS[reason];
  }
  riskScore = Math.min(riskScore, MAX_RISK_SCORE);

  return {
    riskReasons,
    riskScore,
    lastUpdated: now.toISOString(),
    idleDays,
    timeInStatus,
  };
}

/**
 * Determines the primary risk reason for display purposes.
 * When an issue has multiple risk reasons, we show the most severe one.
 *
 * Priority order: blocked > unassigned > idle > stale-in-status
 *
 * @param riskReasons - Array of risk reasons
 * @returns The primary (most severe) risk reason, or null if none
 */
export function getPrimaryRiskReason(
  riskReasons: RiskReason[]
): RiskReason | null {
  // Priority order (highest to lowest)
  const priorityOrder: RiskReason[] = [
    'blocked',
    'unassigned',
    'idle',
    'stale-in-status',
    'no-assignee-change',
  ];

  for (const reason of priorityOrder) {
    if (riskReasons.includes(reason)) {
      return reason;
    }
  }

  return null;
}

/**
 * Converts a risk reason to a human-readable label.
 *
 * @param reason - The risk reason
 * @returns Human-readable label for display
 */
export function getRiskReasonLabel(reason: RiskReason): string {
  const labels: Record<RiskReason, string> = {
    blocked: 'Blocked',
    idle: 'Idle',
    unassigned: 'Unassigned',
    'stale-in-status': 'Stale',
    'no-assignee-change': 'Stuck Assignment',
  };
  return labels[reason] || reason;
}

// =============================================================================
// RISK CLASSIFICATION
// =============================================================================

/**
 * Classifies an array of issues into risk buckets based on their primary
 * risk reason. Each issue is placed in exactly one bucket.
 *
 * The classification uses the primary (most severe) risk reason to determine
 * which bucket an issue belongs to. Issues with no risk factors go to 'clean'.
 *
 * @param issues - Array of issues to classify (must have risk metrics computed)
 * @returns Object with arrays of issues grouped by risk reason
 *
 * @example
 * const classified = classifyRisks(issues);
 * console.log(`Blocked: ${classified.blocked.length}`);
 * console.log(`Idle: ${classified.idle.length}`);
 * console.log(`Clean: ${classified.clean.length}`);
 */
export function classifyRisks(issues: PitWallIssue[]): ClassifiedRisks {
  const result: ClassifiedRisks = {
    blocked: [],
    idle: [],
    unassigned: [],
    stale: [],
    clean: [],
  };

  for (const issue of issues) {
    // Get the primary risk reason (most severe)
    const primaryReason = getPrimaryRiskReason(issue.risk.riskReasons);

    // Place issue in appropriate bucket based on primary reason
    if (primaryReason === 'blocked') {
      result.blocked.push(issue);
    } else if (primaryReason === 'unassigned') {
      result.unassigned.push(issue);
    } else if (primaryReason === 'idle') {
      result.idle.push(issue);
    } else if (primaryReason === 'stale-in-status') {
      result.stale.push(issue);
    } else {
      result.clean.push(issue);
    }
  }

  // Sort each bucket by risk score (highest first) for prioritization
  const sortByRiskScore = (a: PitWallIssue, b: PitWallIssue) =>
    b.risk.riskScore - a.risk.riskScore;

  result.blocked.sort(sortByRiskScore);
  result.idle.sort(sortByRiskScore);
  result.unassigned.sort(sortByRiskScore);
  result.stale.sort(sortByRiskScore);

  return result;
}

// =============================================================================
// RISK SUMMARY HELPERS
// =============================================================================

/**
 * Counts the total number of issues at risk across all categories.
 *
 * @param classified - Classified risks object
 * @returns Total count of risky issues (excludes clean)
 */
export function getTotalRiskCount(classified: ClassifiedRisks): number {
  return (
    classified.blocked.length +
    classified.idle.length +
    classified.unassigned.length +
    classified.stale.length
  );
}

/**
 * Categorizes issues by severity level (critical, high, medium).
 *
 * - Critical (score >= 60): Blocked issues or multiple risk factors
 * - High (score >= 30): Single significant risk factor
 * - Medium (score > 0): Minor risk factors
 *
 * @param issues - Array of issues with computed risk
 * @returns Object with counts for each severity level
 */
export function getSeverityCounts(
  issues: PitWallIssue[]
): { critical: number; high: number; medium: number } {
  let critical = 0;
  let high = 0;
  let medium = 0;

  for (const issue of issues) {
    const score = issue.risk.riskScore;
    if (score >= 60) {
      critical++;
    } else if (score >= 30) {
      high++;
    } else if (score > 0) {
      medium++;
    }
  }

  return { critical, high, medium };
}

/**
 * Generates a human-readable summary of sprint risks for the Rovo agent.
 *
 * @param issues - Array of risky issues (already filtered to exclude clean)
 * @param maxResults - Maximum number of issues to include in summary
 * @returns Formatted summary string
 */
export function generateRiskSummary(
  issues: PitWallIssue[],
  maxResults: number = 5
): string {
  if (issues.length === 0) {
    return 'No risks detected in the current sprint. All issues are on track!';
  }

  // Sort by risk score (highest first) and take top N
  const sorted = [...issues].sort(
    (a, b) => b.risk.riskScore - a.risk.riskScore
  );
  const topIssues = sorted.slice(0, maxResults);

  // Build summary lines
  const lines: string[] = [
    `Top ${Math.min(maxResults, issues.length)} risks in sprint:`,
  ];

  topIssues.forEach((issue, index) => {
    const primaryReason = getPrimaryRiskReason(issue.risk.riskReasons);
    const reasonLabel = primaryReason
      ? getRiskReasonLabel(primaryReason)
      : 'At Risk';

    let detail = '';
    if (primaryReason === 'blocked' && issue.blockedBy.length > 0) {
      const blockerKeys = issue.blockedBy.map((b) => b.key).join(', ');
      detail = ` - blocked by ${blockerKeys}`;
    } else if (primaryReason === 'idle' && issue.risk.idleDays) {
      detail = ` - no updates for ${issue.risk.idleDays} days`;
    } else if (primaryReason === 'unassigned') {
      detail = ' - needs assignee';
    }

    lines.push(
      `${index + 1}. ${issue.key} (${reasonLabel}): ${issue.summary}${detail}`
    );
  });

  if (issues.length > maxResults) {
    lines.push(`\n...and ${issues.length - maxResults} more risky issues.`);
  }

  return lines.join('\n');
}

// =============================================================================
// WORKLOAD ANALYSIS
// =============================================================================

/**
 * Analyzes workload distribution across team members.
 * Used for the Rebalance Assignments action.
 *
 * @param issues - All sprint issues (including clean ones)
 * @returns Map of accountId to workload stats
 */
export function analyzeWorkload(
  issues: PitWallIssue[]
): Map<
  string,
  {
    accountId: string;
    displayName: string;
    totalItems: number;
    blockedItems: number;
    idleItems: number;
    inProgress: number;
  }
> {
  const workload = new Map<
    string,
    {
      accountId: string;
      displayName: string;
      totalItems: number;
      blockedItems: number;
      idleItems: number;
      inProgress: number;
    }
  >();

  for (const issue of issues) {
    if (!issue.assignee) continue;

    const accountId = issue.assignee.accountId;
    const existing = workload.get(accountId) || {
      accountId,
      displayName: issue.assignee.displayName,
      totalItems: 0,
      blockedItems: 0,
      idleItems: 0,
      inProgress: 0,
    };

    existing.totalItems++;

    if (issue.risk.riskReasons.includes('blocked')) {
      existing.blockedItems++;
    }

    if (issue.risk.riskReasons.includes('idle')) {
      existing.idleItems++;
    }

    if (issue.statusCategory === 'In Progress') {
      existing.inProgress++;
    }

    workload.set(accountId, existing);
  }

  return workload;
}

/**
 * Identifies overloaded team members based on configurable thresholds.
 *
 * A team member is considered overloaded if:
 * - They have more than 5 total items, OR
 * - They have more than 2 blocked items
 *
 * @param workload - Workload map from analyzeWorkload()
 * @returns Array of overloaded assignee data
 */
export function findOverloadedAssignees(
  workload: Map<
    string,
    {
      accountId: string;
      displayName: string;
      totalItems: number;
      blockedItems: number;
      idleItems: number;
      inProgress: number;
    }
  >
): Array<{
  accountId: string;
  displayName: string;
  totalItems: number;
  blockedItems: number;
  reason: string;
}> {
  const overloaded: Array<{
    accountId: string;
    displayName: string;
    totalItems: number;
    blockedItems: number;
    reason: string;
  }> = [];

  for (const [, data] of workload) {
    let reason = '';

    if (data.totalItems > 5 && data.blockedItems > 2) {
      reason = `${data.totalItems} items assigned, ${data.blockedItems} blocked`;
    } else if (data.totalItems > 5) {
      reason = `${data.totalItems} items assigned (overloaded)`;
    } else if (data.blockedItems > 2) {
      reason = `${data.blockedItems} items blocked`;
    }

    if (reason) {
      overloaded.push({
        accountId: data.accountId,
        displayName: data.displayName,
        totalItems: data.totalItems,
        blockedItems: data.blockedItems,
        reason,
      });
    }
  }

  // Sort by total items descending
  return overloaded.sort((a, b) => b.totalItems - a.totalItems);
}

/**
 * Finds team members with capacity to take on more work.
 *
 * A team member has capacity if:
 * - They have fewer than 3 total items, AND
 * - They have 0 blocked items
 *
 * @param workload - Workload map from analyzeWorkload()
 * @returns Array of underloaded assignee data
 */
export function findUnderloadedAssignees(
  workload: Map<
    string,
    {
      accountId: string;
      displayName: string;
      totalItems: number;
      blockedItems: number;
      idleItems: number;
      inProgress: number;
    }
  >
): Array<{
  accountId: string;
  displayName: string;
  totalItems: number;
  capacity: number;
}> {
  const underloaded: Array<{
    accountId: string;
    displayName: string;
    totalItems: number;
    capacity: number;
  }> = [];

  for (const [, data] of workload) {
    if (data.totalItems < 3 && data.blockedItems === 0) {
      underloaded.push({
        accountId: data.accountId,
        displayName: data.displayName,
        totalItems: data.totalItems,
        capacity: 5 - data.totalItems, // Max 5 items assumed
      });
    }
  }

  // Sort by capacity descending (most available first)
  return underloaded.sort((a, b) => b.capacity - a.capacity);
}
