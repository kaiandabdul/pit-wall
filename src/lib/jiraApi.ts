/**
 * Pit Wall Jira API Layer
 *
 * This module provides functions for querying Jira Cloud REST API via Forge.
 * It handles fetching sprint issues, enriching metadata, and executing
 * write operations (comments, reassignments, transitions).
 *
 * NOTE: These functions use Forge's api.asUser() for user-context API calls.
 * This ensures proper permission checks and audit trails.
 */

import api, { route } from '@forge/api';
import {
  JiraIssue,
  PitWallIssue,
  Sprint,
  LinkedIssue,
  JiraUser,
  RiskThresholds,
  DEFAULT_THRESHOLDS,
  AddCommentResult,
  ReassignResult,
  TransitionResult,
} from './types';
import { computeRisk } from './riskEngine';

// =============================================================================
// CONSTANTS
// =============================================================================

/**
 * Fields to request from Jira API for issue queries.
 * These cover all data needed for risk computation and display.
 */
const ISSUE_FIELDS = [
  'summary',
  'assignee',
  'status',
  'priority',
  'created',
  'updated',
  'issuetype',
  'issuelinks',
  // Note: Blocked flag custom field ID varies by Jira instance
  // We'll need to detect it dynamically or use status-based detection
].join(',');

/**
 * Issue types to include in sprint risk analysis.
 * Excludes sub-tasks and epic-level items.
 */
const ISSUE_TYPES_FILTER = 'Story, Bug, Task';

// =============================================================================
// SPRINT QUERIES
// =============================================================================

/**
 * Fetches all sprints for a given project board.
 * Used for the sprint picker dropdown in the UI.
 *
 * @param boardId - The Jira board ID (from project's board)
 * @returns Array of sprint objects with id, name, state
 *
 * @example
 * const sprints = await fetchProjectSprints(42);
 * const activeSprint = sprints.find(s => s.state === 'active');
 */
export async function fetchProjectSprints(boardId: number): Promise<Sprint[]> {
  try {
    // Fetch sprints from the agile API
    const response = await api
      .asUser()
      .requestJira(
        route`/rest/agile/1.0/board/${boardId}/sprint?state=active,closed,future&maxResults=20`
      );

    if (!response.ok) {
      console.error(
        `Failed to fetch sprints: ${response.status} ${response.statusText}`
      );
      return [];
    }

    const data = await response.json();

    return (data.values || []).map(
      (sprint: {
        id: number;
        name: string;
        state: string;
        startDate?: string;
        endDate?: string;
      }) => ({
        id: sprint.id,
        name: sprint.name,
        state: sprint.state as 'active' | 'closed' | 'future',
        startDate: sprint.startDate,
        endDate: sprint.endDate,
        boardId,
      })
    );
  } catch (error) {
    console.error('Error fetching sprints:', error);
    return [];
  }
}

/**
 * Gets the first board ID for a project.
 * Most projects have a single board, but some may have multiple.
 *
 * @param projectKey - The Jira project key (e.g., "PRJ")
 * @returns Board ID if found, null otherwise
 */
export async function getProjectBoardId(
  projectKey: string
): Promise<number | null> {
  try {
    const response = await api
      .asUser()
      .requestJira(
        route`/rest/agile/1.0/board?projectKeyOrId=${projectKey}&maxResults=1`
      );

    if (!response.ok) {
      console.error(
        `Failed to fetch board: ${response.status} ${response.statusText}`
      );
      return null;
    }

    const data = await response.json();
    if (data.values && data.values.length > 0) {
      return data.values[0].id;
    }

    return null;
  } catch (error) {
    console.error('Error fetching project board:', error);
    return null;
  }
}

// =============================================================================
// ISSUE QUERIES
// =============================================================================

/**
 * Fetches all issues in a sprint with fields needed for risk computation.
 *
 * @param projectKey - The Jira project key (e.g., "PRJ")
 * @param sprintId - Optional sprint ID; if not provided, uses active sprint
 * @returns Array of raw Jira issues
 *
 * @example
 * const issues = await fetchSprintIssues('PRJ', 123);
 */
export async function fetchSprintIssues(
  projectKey: string,
  sprintId?: number
): Promise<JiraIssue[]> {
  try {
    // Build JQL query
    let jql = `project = ${projectKey} AND type in (${ISSUE_TYPES_FILTER})`;

    if (sprintId) {
      jql += ` AND sprint = ${sprintId}`;
    } else {
      // Default to active sprint
      jql += ' AND sprint in openSprints()';
    }

    // Add ordering by priority and updated date
    jql += ' ORDER BY priority DESC, updated DESC';

    const response = await api.asUser().requestJira(route`/rest/api/3/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        jql,
        fields: ISSUE_FIELDS.split(','),
        maxResults: 100, // Reasonable limit for a sprint
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`JQL search failed: ${response.status} - ${errorText}`);
      return [];
    }

    const data = await response.json();
    return data.issues || [];
  } catch (error) {
    console.error('Error fetching sprint issues:', error);
    return [];
  }
}

/**
 * Fetches linked issues (blockers) for a given issue.
 *
 * @param issueKey - The issue key to fetch links for
 * @returns Array of linked issues with link type info
 */
export async function fetchIssueLinks(issueKey: string): Promise<LinkedIssue[]> {
  try {
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}?fields=issuelinks`);

    if (!response.ok) {
      console.error(`Failed to fetch issue links: ${response.status}`);
      return [];
    }

    const data = await response.json();
    const links: LinkedIssue[] = [];

    for (const link of data.fields?.issuelinks || []) {
      // Inward links (e.g., "is blocked by")
      if (link.inwardIssue) {
        links.push({
          key: link.inwardIssue.key,
          summary: link.inwardIssue.fields?.summary || '',
          linkType: link.type?.inward || 'linked to',
          direction: 'inward',
        });
      }

      // Outward links (e.g., "blocks")
      if (link.outwardIssue) {
        links.push({
          key: link.outwardIssue.key,
          summary: link.outwardIssue.fields?.summary || '',
          linkType: link.type?.outward || 'linked to',
          direction: 'outward',
        });
      }
    }

    return links;
  } catch (error) {
    console.error(`Error fetching issue links for ${issueKey}:`, error);
    return [];
  }
}

// =============================================================================
// ISSUE ENRICHMENT
// =============================================================================

/**
 * Determines if an issue is blocked based on status or links.
 *
 * An issue is considered blocked if:
 * - Status name contains "blocked" (case-insensitive)
 * - Has inward "is blocked by" link type
 *
 * @param issue - Raw Jira issue
 * @param links - Issue links array
 * @returns true if the issue is blocked
 */
function isIssueBlocked(issue: JiraIssue, links: LinkedIssue[]): boolean {
  // Check status name
  const statusName = issue.fields.status?.name?.toLowerCase() || '';
  if (statusName.includes('blocked')) {
    return true;
  }

  // Check for blocking links (inward "is blocked by" links)
  const hasBlockingLink = links.some(
    (link) =>
      link.direction === 'inward' &&
      link.linkType.toLowerCase().includes('block')
  );

  return hasBlockingLink;
}

/**
 * Extracts blocker issues from links array.
 *
 * @param links - All issue links
 * @returns Only the issues that are blocking this one
 */
function extractBlockers(links: LinkedIssue[]): LinkedIssue[] {
  return links.filter(
    (link) =>
      link.direction === 'inward' &&
      link.linkType.toLowerCase().includes('block')
  );
}

/**
 * Transforms a raw Jira issue into an enriched PitWallIssue.
 * Fetches additional data (links) and computes risk metrics.
 *
 * @param issue - Raw Jira issue from search API
 * @param thresholds - Risk thresholds for computation
 * @returns Enriched issue with all metadata and risk metrics
 */
export async function enrichIssue(
  issue: JiraIssue,
  thresholds: RiskThresholds = DEFAULT_THRESHOLDS
): Promise<PitWallIssue> {
  // Fetch issue links for blocker detection
  const links = await fetchIssueLinks(issue.key);

  // Check if blocked
  const isBlocked = isIssueBlocked(issue, links);
  const blockedBy = extractBlockers(links);

  // Build the enriched issue structure
  const enrichedIssue: PitWallIssue = {
    key: issue.key,
    summary: issue.fields.summary,
    assignee: issue.fields.assignee
      ? {
          accountId: issue.fields.assignee.accountId,
          displayName: issue.fields.assignee.displayName,
          avatarUrl: (issue.fields.assignee as { avatarUrls?: { '48x48'?: string } }).avatarUrls?.['48x48'],
        }
      : null,
    status: issue.fields.status?.name || 'Unknown',
    statusCategory: issue.fields.status?.statusCategory?.name || 'Unknown',
    priority: issue.fields.priority?.name || 'None',
    issueType: issue.fields.issuetype?.name || 'Unknown',
    created: issue.fields.created,
    updated: issue.fields.updated,
    isBlocked,
    blockedBy,
    // Risk will be computed below
    risk: {
      riskReasons: [],
      riskScore: 0,
    },
  };

  // Compute risk metrics
  enrichedIssue.risk = computeRisk(enrichedIssue, thresholds);

  return enrichedIssue;
}

/**
 * Fetches and enriches all sprint issues for a project.
 * This is the main entry point for getting Pit Wall dashboard data.
 *
 * @param projectKey - Jira project key
 * @param sprintId - Optional sprint ID (defaults to active sprint)
 * @param thresholds - Risk thresholds for computation
 * @returns Array of enriched issues with risk metrics
 */
export async function fetchAndEnrichSprintIssues(
  projectKey: string,
  sprintId?: number,
  thresholds: RiskThresholds = DEFAULT_THRESHOLDS
): Promise<PitWallIssue[]> {
  // Fetch raw issues from Jira
  const rawIssues = await fetchSprintIssues(projectKey, sprintId);

  if (rawIssues.length === 0) {
    return [];
  }

  // Enrich each issue (this makes additional API calls for links)
  // Note: In production, consider batching or caching to reduce API calls
  const enrichedIssues = await Promise.all(
    rawIssues.map((issue) => enrichIssue(issue, thresholds))
  );

  return enrichedIssues;
}

// =============================================================================
// WRITE OPERATIONS (Quick Actions)
// =============================================================================

/**
 * Adds a comment to an issue.
 * Used for the "Nudge" action.
 *
 * @param issueKey - The issue to comment on
 * @param comment - The comment text (supports ADF, but we use simple text)
 * @returns Result with success status and comment ID
 */
export async function addComment(
  issueKey: string,
  comment: string
): Promise<AddCommentResult> {
  try {
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          body: {
            type: 'doc',
            version: 1,
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'text',
                    text: comment,
                  },
                ],
              },
            ],
          },
        }),
      });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Failed to add comment: ${response.status} - ${errorText}`);
      return {
        success: false,
        error: `Failed to add comment: ${response.status}`,
        issueKey,
      };
    }

    const data = await response.json();
    return {
      success: true,
      commentId: data.id,
      issueKey,
    };
  } catch (error) {
    console.error(`Error adding comment to ${issueKey}:`, error);
    return {
      success: false,
      error: String(error),
      issueKey,
    };
  }
}

/**
 * Reassigns an issue to a new user.
 *
 * @param issueKey - The issue to reassign
 * @param newAssigneeId - Account ID of the new assignee
 * @returns Result with success status and assignee info
 */
export async function reassignIssue(
  issueKey: string,
  newAssigneeId: string
): Promise<ReassignResult> {
  try {
    // First, get current assignee for the result
    const issueResponse = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}?fields=assignee`);

    let previousAssignee: string | undefined;
    if (issueResponse.ok) {
      const issueData = await issueResponse.json();
      previousAssignee = issueData.fields?.assignee?.displayName;
    }

    // Perform the reassignment
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}/assignee`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          accountId: newAssigneeId,
        }),
      });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Failed to reassign: ${response.status} - ${errorText}`);
      return {
        success: false,
        error: `Failed to reassign: ${response.status}`,
        issueKey,
        previousAssignee,
      };
    }

    // Fetch new assignee name for result
    const updatedResponse = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}?fields=assignee`);

    let newAssignee: string | undefined;
    if (updatedResponse.ok) {
      const updatedData = await updatedResponse.json();
      newAssignee = updatedData.fields?.assignee?.displayName;
    }

    return {
      success: true,
      issueKey,
      newAssignee,
      previousAssignee,
    };
  } catch (error) {
    console.error(`Error reassigning ${issueKey}:`, error);
    return {
      success: false,
      error: String(error),
      issueKey,
    };
  }
}

/**
 * Transitions an issue to a new status.
 *
 * @param issueKey - The issue to transition
 * @param transitionId - The transition ID to execute
 * @returns Result with success status and status info
 */
export async function transitionIssue(
  issueKey: string,
  transitionId: string
): Promise<TransitionResult> {
  try {
    // Get current status for result
    const issueResponse = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`);

    let previousStatus: string | undefined;
    if (issueResponse.ok) {
      const issueData = await issueResponse.json();
      previousStatus = issueData.fields?.status?.name;
    }

    // Perform the transition
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          transition: {
            id: transitionId,
          },
        }),
      });

    if (!response.ok) {
      const errorText = await response.text();
      console.error(`Failed to transition: ${response.status} - ${errorText}`);
      return {
        success: false,
        error: `Failed to transition: ${response.status}`,
        issueKey,
        previousStatus,
      };
    }

    // Fetch new status for result
    const updatedResponse = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`);

    let newStatus: string | undefined;
    if (updatedResponse.ok) {
      const updatedData = await updatedResponse.json();
      newStatus = updatedData.fields?.status?.name;
    }

    return {
      success: true,
      issueKey,
      newStatus,
      previousStatus,
    };
  } catch (error) {
    console.error(`Error transitioning ${issueKey}:`, error);
    return {
      success: false,
      error: String(error),
      issueKey,
    };
  }
}

/**
 * Fetches available transitions for an issue.
 * Used to populate the transition dropdown in the UI.
 *
 * @param issueKey - The issue to get transitions for
 * @returns Array of available transitions
 */
export async function getAvailableTransitions(
  issueKey: string
): Promise<Array<{ id: string; name: string }>> {
  try {
    const response = await api
      .asUser()
      .requestJira(route`/rest/api/3/issue/${issueKey}/transitions`);

    if (!response.ok) {
      console.error(`Failed to get transitions: ${response.status}`);
      return [];
    }

    const data = await response.json();
    return (data.transitions || []).map(
      (t: { id: string; name: string }) => ({
        id: t.id,
        name: t.name,
      })
    );
  } catch (error) {
    console.error(`Error getting transitions for ${issueKey}:`, error);
    return [];
  }
}

// =============================================================================
// USER QUERIES
// =============================================================================

/**
 * Searches for users who can be assigned to issues in a project.
 * Used for the assignee picker in the Reassign modal.
 *
 * @param projectKey - The project to search assignable users for
 * @param query - Optional search query (name or email)
 * @returns Array of assignable users
 */
export async function searchAssignableUsers(
  projectKey: string,
  query: string = ''
): Promise<JiraUser[]> {
  try {
    const searchQuery = query ? `&query=${encodeURIComponent(query)}` : '';
    const response = await api
      .asUser()
      .requestJira(
        route`/rest/api/3/user/assignable/search?project=${projectKey}${searchQuery}&maxResults=10`
      );

    if (!response.ok) {
      console.error(`Failed to search users: ${response.status}`);
      return [];
    }

    const data = await response.json();
    return data.map(
      (user: {
        accountId: string;
        displayName: string;
        avatarUrls?: { '48x48'?: string };
      }) => ({
        accountId: user.accountId,
        displayName: user.displayName,
        avatarUrl: user.avatarUrls?.['48x48'],
      })
    );
  } catch (error) {
    console.error('Error searching assignable users:', error);
    return [];
  }
}
