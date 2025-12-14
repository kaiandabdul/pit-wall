/**
 * Pit Wall - Resolver Definitions
 *
 * This file defines all resolver functions that can be invoked from the frontend
 * via invoke() from @forge/bridge. These resolvers handle data fetching and
 * action execution for the Pit Wall project page.
 *
 * Note: For the initial scaffold, we're using simplified JavaScript implementations.
 * The full TypeScript implementations in /src/handlers will be integrated
 * once the TypeScript build pipeline is configured.
 */

import Resolver from '@forge/resolver';
import api, { route, storage } from '@forge/api';

const resolver = new Resolver();

// =============================================================================
// CONSTANTS
// =============================================================================

const DEFAULT_THRESHOLDS = {
  idleDays: 3,
  staleDays: 5,
  includeBlocked: true,
  includeUnassigned: true,
};

const DEFAULT_NUDGE_TEMPLATE =
  "Hey team, just checking in on this issue. Any blockers or needs from our side?";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// =============================================================================
// HELPER FUNCTIONS
// =============================================================================

/**
 * Generates a storage key for project settings.
 */
function getSettingsKey(projectKey) {
  return `pit-wall-settings-${projectKey}`;
}

/**
 * Calculates days between two dates.
 */
function daysBetween(startDate, endDate = new Date()) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  return Math.floor(Math.abs(end.getTime() - start.getTime()) / MS_PER_DAY);
}

/**
 * Computes risk metrics for an issue.
 */
function computeRisk(issue, thresholds) {
  const riskReasons = [];
  const now = new Date();
  const idleDays = daysBetween(issue.updated, now);

  // Rule 1: Blocked
  if (thresholds.includeBlocked && issue.isBlocked) {
    riskReasons.push('blocked');
  }

  // Rule 2: Unassigned
  if (thresholds.includeUnassigned && !issue.assignee) {
    riskReasons.push('unassigned');
  }

  // Rule 3: Idle
  if (idleDays >= thresholds.idleDays) {
    riskReasons.push('idle');
  }

  // Rule 4: Stale in Status
  if (idleDays >= thresholds.staleDays) {
    riskReasons.push('stale-in-status');
  }

  // Compute score
  const weights = { blocked: 40, unassigned: 25, idle: 20, 'stale-in-status': 15 };
  let riskScore = 0;
  for (const reason of riskReasons) {
    riskScore += weights[reason] || 0;
  }
  riskScore = Math.min(riskScore, 100);

  return { riskReasons, riskScore, idleDays };
}

/**
 * Classifies issues into risk buckets.
 */
function classifyRisks(issues) {
  const result = { blocked: [], idle: [], unassigned: [], stale: [], clean: [] };
  const priorityOrder = ['blocked', 'unassigned', 'idle', 'stale-in-status'];

  for (const issue of issues) {
    let bucket = 'clean';
    for (const reason of priorityOrder) {
      if (issue.risk.riskReasons.includes(reason)) {
        bucket = reason === 'stale-in-status' ? 'stale' : reason;
        break;
      }
    }
    result[bucket].push(issue);
  }

  // Sort by risk score
  const sortFn = (a, b) => b.risk.riskScore - a.risk.riskScore;
  result.blocked.sort(sortFn);
  result.idle.sort(sortFn);
  result.unassigned.sort(sortFn);
  result.stale.sort(sortFn);

  return result;
}

// =============================================================================
// JIRA API HELPERS
// =============================================================================

/**
 * Fetches issues from active sprint.
 */
async function fetchSprintIssues(projectKey, sprintId) {
  let jql = `project = ${projectKey} AND type in (Story, Bug, Task)`;
  if (sprintId) {
    jql += ` AND sprint = ${sprintId}`;
  } else {
    jql += ' AND sprint in openSprints()';
  }
  jql += ' ORDER BY priority DESC, updated DESC';

  try {
    const response = await api.asUser().requestJira(route`/rest/api/3/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jql,
        fields: ['summary', 'assignee', 'status', 'priority', 'created', 'updated', 'issuetype', 'issuelinks'],
        maxResults: 100,
      }),
    });

    if (!response.ok) {
      console.error('JQL search failed:', response.status);
      return [];
    }

    const data = await response.json();
    return data.issues || [];
  } catch (error) {
    console.error('Error fetching issues:', error);
    return [];
  }
}

/**
 * Fetches issue links to detect blockers.
 */
async function fetchIssueLinks(issueKey) {
  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${issueKey}?fields=issuelinks`
    );

    if (!response.ok) return [];

    const data = await response.json();
    const links = [];

    for (const link of data.fields?.issuelinks || []) {
      if (link.inwardIssue) {
        links.push({
          key: link.inwardIssue.key,
          summary: link.inwardIssue.fields?.summary || '',
          linkType: link.type?.inward || 'linked to',
          direction: 'inward',
        });
      }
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
    console.error('Error fetching issue links:', error);
    return [];
  }
}

/**
 * Enriches a raw Jira issue with computed data.
 */
async function enrichIssue(issue, thresholds) {
  const links = await fetchIssueLinks(issue.key);

  // Detect blocked status
  const statusName = issue.fields.status?.name?.toLowerCase() || '';
  const hasBlockingLink = links.some(
    (link) => link.direction === 'inward' && link.linkType.toLowerCase().includes('block')
  );
  const isBlocked = statusName.includes('blocked') || hasBlockingLink;
  const blockedBy = links.filter(
    (link) => link.direction === 'inward' && link.linkType.toLowerCase().includes('block')
  );

  const enriched = {
    key: issue.key,
    summary: issue.fields.summary,
    assignee: issue.fields.assignee
      ? {
          accountId: issue.fields.assignee.accountId,
          displayName: issue.fields.assignee.displayName,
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
    risk: { riskReasons: [], riskScore: 0 },
  };

  enriched.risk = computeRisk(enriched, thresholds);
  return enriched;
}

// =============================================================================
// RESOLVER DEFINITIONS
// =============================================================================

/**
 * Get project settings from storage.
 */
resolver.define('getProjectSettings', async (req) => {
  const { projectKey } = req.payload;
  if (!projectKey) {
    return { thresholds: DEFAULT_THRESHOLDS, nudgeTemplate: DEFAULT_NUDGE_TEMPLATE };
  }

  try {
    const key = getSettingsKey(projectKey);
    const settings = await storage.get(key);
    return settings || { thresholds: DEFAULT_THRESHOLDS, nudgeTemplate: DEFAULT_NUDGE_TEMPLATE };
  } catch (error) {
    console.error('Error fetching settings:', error);
    return { thresholds: DEFAULT_THRESHOLDS, nudgeTemplate: DEFAULT_NUDGE_TEMPLATE };
  }
});

/**
 * Save project settings to storage.
 */
resolver.define('saveProjectSettings', async (req) => {
  const { projectKey, thresholds, nudgeTemplate } = req.payload;
  if (!projectKey) {
    return { success: false, error: 'Missing projectKey' };
  }

  try {
    const key = getSettingsKey(projectKey);
    await storage.set(key, {
      thresholds: { ...DEFAULT_THRESHOLDS, ...thresholds },
      nudgeTemplate: nudgeTemplate || DEFAULT_NUDGE_TEMPLATE,
      lastUpdated: new Date().toISOString(),
    });
    return { success: true };
  } catch (error) {
    console.error('Error saving settings:', error);
    return { success: false, error: String(error) };
  }
});

/**
 * Get sprint risks - main data resolver.
 */
resolver.define('getSprintRisks', async (req) => {
  const { projectKey, sprintId } = req.payload;
  if (!projectKey) {
    return {
      success: false,
      classified: null,
      issues: [],
      totalRisks: 0,
      severityCounts: { critical: 0, high: 0, medium: 0 },
      error: 'Missing projectKey',
    };
  }

  try {
    // Get settings
    const settingsKey = getSettingsKey(projectKey);
    const settings = await storage.get(settingsKey);
    const thresholds = settings?.thresholds || DEFAULT_THRESHOLDS;

    // Fetch raw issues
    const rawIssues = await fetchSprintIssues(projectKey, sprintId);
    if (rawIssues.length === 0) {
      return {
        success: true,
        classified: { blocked: [], idle: [], unassigned: [], stale: [], clean: [] },
        issues: [],
        totalRisks: 0,
        severityCounts: { critical: 0, high: 0, medium: 0 },
      };
    }

    // Enrich issues
    const issues = await Promise.all(rawIssues.map((i) => enrichIssue(i, thresholds)));

    // Classify
    const classified = classifyRisks(issues);
    const totalRisks =
      classified.blocked.length +
      classified.idle.length +
      classified.unassigned.length +
      classified.stale.length;

    // Severity counts
    let critical = 0, high = 0, medium = 0;
    for (const issue of issues) {
      if (issue.risk.riskScore >= 60) critical++;
      else if (issue.risk.riskScore >= 30) high++;
      else if (issue.risk.riskScore > 0) medium++;
    }

    return {
      success: true,
      classified,
      issues,
      totalRisks,
      severityCounts: { critical, high, medium },
    };
  } catch (error) {
    console.error('Error fetching risks:', error);
    return {
      success: false,
      classified: null,
      issues: [],
      totalRisks: 0,
      severityCounts: { critical: 0, high: 0, medium: 0 },
      error: String(error),
    };
  }
});

/**
 * Get project sprints.
 */
resolver.define('getProjectSprints', async (req) => {
  const { projectKey } = req.payload;
  if (!projectKey) {
    return { success: false, sprints: [], error: 'Missing projectKey' };
  }

  try {
    // Get board ID
    const boardResponse = await api.asUser().requestJira(
      route`/rest/agile/1.0/board?projectKeyOrId=${projectKey}&maxResults=1`
    );

    if (!boardResponse.ok) {
      return { success: false, sprints: [], error: 'Failed to fetch board' };
    }

    const boardData = await boardResponse.json();
    if (!boardData.values || boardData.values.length === 0) {
      return { success: false, sprints: [], error: 'No board found' };
    }

    const boardId = boardData.values[0].id;

    // Get sprints
    const sprintResponse = await api.asUser().requestJira(
      route`/rest/agile/1.0/board/${boardId}/sprint?state=active,closed,future&maxResults=20`
    );

    if (!sprintResponse.ok) {
      return { success: false, sprints: [], error: 'Failed to fetch sprints' };
    }

    const sprintData = await sprintResponse.json();
    const sprints = (sprintData.values || []).map((s) => ({
      id: s.id,
      name: s.name,
      state: s.state,
    }));

    return { success: true, sprints };
  } catch (error) {
    console.error('Error fetching sprints:', error);
    return { success: false, sprints: [], error: String(error) };
  }
});

/**
 * Nudge an issue by posting a comment.
 */
resolver.define('nudgeIssue', async (req) => {
  const { issueKey, comment, projectKey } = req.payload;
  if (!issueKey) {
    return { success: false, error: 'Missing issueKey' };
  }

  try {
    // Get template if no comment provided
    let nudgeText = comment;
    if (!nudgeText && projectKey) {
      const settings = await storage.get(getSettingsKey(projectKey));
      nudgeText = settings?.nudgeTemplate || DEFAULT_NUDGE_TEMPLATE;
    }
    nudgeText = nudgeText || DEFAULT_NUDGE_TEMPLATE;

    // Post comment
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${issueKey}/comment`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body: {
            type: 'doc',
            version: 1,
            content: [{ type: 'paragraph', content: [{ type: 'text', text: nudgeText }] }],
          },
        }),
      }
    );

    if (!response.ok) {
      return { success: false, error: `Failed to post comment: ${response.status}` };
    }

    const data = await response.json();
    return { success: true, commentId: data.id };
  } catch (error) {
    console.error('Error nudging issue:', error);
    return { success: false, error: String(error) };
  }
});

/**
 * Reassign an issue.
 */
resolver.define('reassignIssue', async (req) => {
  const { issueKey, newAssigneeId } = req.payload;
  if (!issueKey || !newAssigneeId) {
    return { success: false, error: 'Missing issueKey or newAssigneeId' };
  }

  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${issueKey}/assignee`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId: newAssigneeId }),
      }
    );

    if (!response.ok) {
      return { success: false, error: `Failed to reassign: ${response.status}` };
    }

    return { success: true };
  } catch (error) {
    console.error('Error reassigning issue:', error);
    return { success: false, error: String(error) };
  }
});

/**
 * Transition an issue.
 */
resolver.define('transitionIssue', async (req) => {
  const { issueKey, transitionId } = req.payload;
  if (!issueKey || !transitionId) {
    return { success: false, error: 'Missing issueKey or transitionId' };
  }

  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${issueKey}/transitions`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transition: { id: transitionId } }),
      }
    );

    if (!response.ok) {
      return { success: false, error: `Failed to transition: ${response.status}` };
    }

    return { success: true };
  } catch (error) {
    console.error('Error transitioning issue:', error);
    return { success: false, error: String(error) };
  }
});

/**
 * Get available transitions for an issue.
 */
resolver.define('getTransitions', async (req) => {
  const { issueKey } = req.payload;
  if (!issueKey) {
    return { success: false, transitions: [], error: 'Missing issueKey' };
  }

  try {
    const response = await api.asUser().requestJira(
      route`/rest/api/3/issue/${issueKey}/transitions`
    );

    if (!response.ok) {
      return { success: false, transitions: [], error: `Failed: ${response.status}` };
    }

    const data = await response.json();
    const transitions = (data.transitions || []).map((t) => ({ id: t.id, name: t.name }));

    return { success: true, transitions };
  } catch (error) {
    console.error('Error getting transitions:', error);
    return { success: false, transitions: [], error: String(error) };
  }
});

/**
 * Search assignable users.
 */
resolver.define('searchUsers', async (req) => {
  const { projectKey, query } = req.payload;
  if (!projectKey) {
    return { success: false, users: [], error: 'Missing projectKey' };
  }

  try {
    const searchQuery = query ? `&query=${encodeURIComponent(query)}` : '';
    const response = await api.asUser().requestJira(
      route`/rest/api/3/user/assignable/search?project=${projectKey}${searchQuery}&maxResults=10`
    );

    if (!response.ok) {
      return { success: false, users: [], error: `Failed: ${response.status}` };
    }

    const data = await response.json();
    const users = data.map((u) => ({
      accountId: u.accountId,
      displayName: u.displayName,
      avatarUrl: u.avatarUrls?.['48x48'],
    }));

    return { success: true, users };
  } catch (error) {
    console.error('Error searching users:', error);
    return { success: false, users: [], error: String(error) };
  }
});

// Legacy resolver for initial scaffold compatibility
resolver.define('getText', (req) => {
  console.log(req);
  return 'Hello from Pit Wall!';
});

export const handler = resolver.getDefinitions();
