/**
 * Pit Wall Type Definitions
 *
 * This file contains all TypeScript interfaces and types used throughout the
 * Pit Wall application. These types define the structure of issues, risks,
 * thresholds, and action results.
 */

// =============================================================================
// RISK CLASSIFICATION TYPES
// =============================================================================

/**
 * Risk reason identifiers that indicate why an issue is considered at-risk.
 * Each reason corresponds to a specific condition that flags the issue.
 *
 * - 'blocked': Issue has a Blocked flag or status = "Blocked"
 * - 'idle': No updates (comments, status changes, field edits) in X days
 * - 'unassigned': Assignee field is empty
 * - 'stale-in-status': Same status for X days without activity
 * - 'no-assignee-change': Assignee hasn't changed despite being reassigned
 */
export type RiskReason =
  | 'blocked'
  | 'idle'
  | 'unassigned'
  | 'stale-in-status'
  | 'no-assignee-change';

/**
 * Computed risk metrics for a single issue.
 * These are calculated by the risk engine based on issue data and thresholds.
 */
export interface RiskMetrics {
  /** Array of reasons why this issue is at risk (empty if clean) */
  riskReasons: RiskReason[];

  /** Computed risk score from 0-100 (higher = more severe) */
  riskScore: number;

  /** ISO timestamp of when risk was last computed */
  lastUpdated?: string;

  /** Number of days since last update (for idle calculation) */
  idleDays?: number;

  /** Time in current status in seconds (for stale calculation) */
  timeInStatus?: number;
}

// =============================================================================
// JIRA ENTITY TYPES
// =============================================================================

/**
 * Minimal user information from Jira.
 */
export interface JiraUser {
  /** Atlassian account ID (unique identifier) */
  accountId: string;

  /** User's display name */
  displayName: string;

  /** URL to user's avatar image (optional) */
  avatarUrl?: string;
}

/**
 * Jira sprint information.
 */
export interface Sprint {
  /** Unique sprint ID */
  id: number;

  /** Sprint name (e.g., "Sprint 23") */
  name: string;

  /** Sprint state: active, closed, or future */
  state: 'active' | 'closed' | 'future';

  /** Sprint start date (ISO string) */
  startDate?: string;

  /** Sprint end date (ISO string) */
  endDate?: string;

  /** Board ID this sprint belongs to */
  boardId?: number;
}

/**
 * Linked issue information (for blockers/dependencies).
 */
export interface LinkedIssue {
  /** Issue key (e.g., "PRJ-123") */
  key: string;

  /** Issue summary/title */
  summary: string;

  /** Link type (e.g., "Blocks", "is blocked by") */
  linkType: string;

  /** Direction of the link */
  direction: 'inward' | 'outward';
}

/**
 * Raw issue data as returned from Jira API.
 * This is the minimal shape before enrichment.
 */
export interface JiraIssue {
  /** Issue key (e.g., "PRJ-123") */
  key: string;

  /** Issue fields containing all data */
  fields: {
    summary: string;
    assignee: JiraUser | null;
    status: {
      name: string;
      statusCategory: {
        name: string;
      };
    };
    priority: {
      name: string;
      iconUrl?: string;
    };
    created: string;
    updated: string;
    issuetype: {
      name: string;
      iconUrl?: string;
    };
    /** Custom field for Blocked flag (field ID varies by instance) */
    [key: string]: unknown;
  };
}

/**
 * Enriched issue with additional metadata and computed risk metrics.
 * This is the primary issue type used throughout the Pit Wall UI.
 */
export interface PitWallIssue {
  /** Issue key (e.g., "PRJ-123") */
  key: string;

  /** Issue summary/title */
  summary: string;

  /** Assignee information (null if unassigned) */
  assignee: JiraUser | null;

  /** Current status name */
  status: string;

  /** Status category for grouping (To Do, In Progress, Done) */
  statusCategory: string;

  /** Priority name */
  priority: string;

  /** Issue type (Story, Bug, Task, etc.) */
  issueType: string;

  /** Creation date (ISO string) */
  created: string;

  /** Last updated date (ISO string) */
  updated: string;

  /** Whether the issue is blocked (via flag or status) */
  isBlocked: boolean;

  /** Issues blocking this one */
  blockedBy: LinkedIssue[];

  /** Computed risk metrics */
  risk: RiskMetrics;
}

// =============================================================================
// CONFIGURATION TYPES
// =============================================================================

/**
 * Configurable thresholds for risk classification.
 * These can be customized per-project via the Rules page.
 */
export interface RiskThresholds {
  /** Days without update before issue is considered idle (default: 3) */
  idleDays: number;

  /** Days in same status before issue is considered stale (default: 5) */
  staleDays: number;

  /** Whether to include blocked issues in risk calculation */
  includeBlocked: boolean;

  /** Whether to include unassigned issues in risk calculation */
  includeUnassigned: boolean;
}

/**
 * Default thresholds used when no project-specific settings exist.
 */
export const DEFAULT_THRESHOLDS: RiskThresholds = {
  idleDays: 3,
  staleDays: 5,
  includeBlocked: true,
  includeUnassigned: true,
};

/**
 * Project-specific settings stored in Forge KV storage.
 */
export interface ProjectSettings {
  /** Risk thresholds */
  thresholds: RiskThresholds;

  /** Default template for nudge comments */
  nudgeTemplate: string;

  /** Timestamp of last settings update */
  lastUpdated: string;
}

/**
 * Default nudge template for comments.
 */
export const DEFAULT_NUDGE_TEMPLATE =
  "Hey team, just checking in on this issue. Any blockers or needs from our side?";

// =============================================================================
// CLASSIFIED RISK BUCKETS
// =============================================================================

/**
 * Issues grouped by their primary risk reason.
 * Used for displaying issues in categorized sections on the dashboard.
 */
export interface ClassifiedRisks {
  /** Issues with Blocked flag or status */
  blocked: PitWallIssue[];

  /** Issues with no recent activity */
  idle: PitWallIssue[];

  /** Issues without an assignee */
  unassigned: PitWallIssue[];

  /** Issues stuck in the same status too long */
  stale: PitWallIssue[];

  /** Issues with no risk factors detected */
  clean: PitWallIssue[];
}

// =============================================================================
// ACTION RESULT TYPES
// =============================================================================

/**
 * Base result type for all actions.
 */
export interface ActionResult {
  /** Whether the action completed successfully */
  success: boolean;

  /** Error message if action failed */
  error?: string;
}

/**
 * Result of posting a comment (nudge action).
 */
export interface AddCommentResult extends ActionResult {
  /** ID of the created comment */
  commentId?: string;

  /** Issue key that was commented on */
  issueKey: string;
}

/**
 * Result of reassigning an issue.
 */
export interface ReassignResult extends ActionResult {
  /** Issue key that was reassigned */
  issueKey: string;

  /** New assignee's display name */
  newAssignee?: string;

  /** Previous assignee's display name */
  previousAssignee?: string;
}

/**
 * Result of transitioning an issue status.
 */
export interface TransitionResult extends ActionResult {
  /** Issue key that was transitioned */
  issueKey: string;

  /** New status name */
  newStatus?: string;

  /** Previous status name */
  previousStatus?: string;
}

// =============================================================================
// ROVO ACTION TYPES
// =============================================================================

/**
 * Input for the Summarize Risks action.
 */
export interface SummarizeRisksInput {
  /** Jira project key */
  projectKey: string;

  /** Maximum number of issues to return (default: 5) */
  maxResults?: number;
}

/**
 * Result of the Summarize Risks action.
 */
export interface SummarizeRisksResult extends ActionResult {
  /** Human-readable summary text */
  summary: string;

  /** Array of risky issues with details */
  issues: Array<{
    key: string;
    summary: string;
    riskReason: string;
  }>;
}

/**
 * Input for the Nudge Blockers action.
 */
export interface NudgeBlockersInput {
  /** Jira project key */
  projectKey: string;

  /** Number of issues to nudge (default: 3) */
  count?: number;

  /** Custom comment template (optional) */
  template?: string;
}

/**
 * Result of the Nudge Blockers action.
 */
export interface NudgeBlockersResult extends ActionResult {
  /** Number of issues successfully nudged */
  nudgedCount: number;

  /** List of issue keys that were commented on */
  issues: string[];

  /** Detailed results for each nudge */
  results: AddCommentResult[];
}

/**
 * Input for the Rebalance Assignments action.
 */
export interface RebalanceAssignmentsInput {
  /** Jira project key */
  projectKey: string;
}

/**
 * A single rebalancing suggestion.
 */
export interface RebalanceSuggestion {
  /** Account ID of overloaded assignee */
  fromAccountId: string;

  /** Display name of overloaded assignee */
  fromDisplayName: string;

  /** Account ID of suggested new assignee */
  toAccountId: string;

  /** Display name of suggested new assignee */
  toDisplayName: string;

  /** Issue key to transfer */
  issueKey: string;

  /** Reason for the suggestion */
  reason: string;
}

/**
 * Result of the Rebalance Assignments action.
 */
export interface RebalanceAssignmentsResult extends ActionResult {
  /** List of rebalancing suggestions */
  suggestions: RebalanceSuggestion[];

  /** Workload summary by assignee */
  workloadSummary: Array<{
    accountId: string;
    displayName: string;
    totalItems: number;
    blockedItems: number;
    idleItems: number;
  }>;
}

// =============================================================================
// AUDIT LOG TYPES
// =============================================================================

/**
 * Entry in the action audit log.
 * Used for tracking all actions taken through Pit Wall.
 */
export interface AuditLogEntry {
  /** Unique entry ID */
  id: string;

  /** Timestamp of the action */
  timestamp: string;

  /** Type of action performed */
  actionType: 'comment' | 'reassign' | 'transition' | 'nudge' | 'rovo-action';

  /** Issue key affected */
  issueKey: string;

  /** Account ID of user who performed the action */
  performedBy: string;

  /** Additional details about the action */
  details: Record<string, unknown>;

  /** Whether the action succeeded */
  success: boolean;

  /** Error message if action failed */
  error?: string;
}
