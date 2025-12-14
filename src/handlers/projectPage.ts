/**
 * Pit Wall Project Page Handler
 *
 * This module contains the resolver definitions for the Pit Wall project page.
 * These resolvers are called from the frontend via invoke() to fetch data
 * and execute actions.
 */

import Resolver from '@forge/resolver';
import { storage } from '@forge/api';
import {
  fetchAndEnrichSprintIssues,
  fetchProjectSprints,
  getProjectBoardId,
  addComment,
  reassignIssue,
  transitionIssue,
  getAvailableTransitions,
  searchAssignableUsers,
} from '../lib/jiraApi';
import {
  classifyRisks,
  getSeverityCounts,
  getTotalRiskCount,
} from '../lib/riskEngine';
import {
  RiskThresholds,
  ProjectSettings,
  DEFAULT_THRESHOLDS,
  DEFAULT_NUDGE_TEMPLATE,
  ClassifiedRisks,
  PitWallIssue,
} from '../lib/types';

// =============================================================================
// RESOLVER SETUP
// =============================================================================

const resolver = new Resolver();

// =============================================================================
// STORAGE KEYS
// =============================================================================

/**
 * Generates a storage key for project settings.
 *
 * @param projectKey - The Jira project key
 * @returns Storage key for the project's settings
 */
function getSettingsKey(projectKey: string): string {
  return `pit-wall-settings-${projectKey}`;
}

// =============================================================================
// SETTINGS RESOLVERS
// =============================================================================

/**
 * Fetches project-specific settings from Forge storage.
 * Returns defaults if no settings have been saved.
 *
 * Called from: Settings/Rules page on load
 */
resolver.define('getProjectSettings', async (req): Promise<ProjectSettings> => {
  const { projectKey } = req.payload as { projectKey: string };

  if (!projectKey) {
    console.error('getProjectSettings: Missing projectKey');
    return {
      thresholds: DEFAULT_THRESHOLDS,
      nudgeTemplate: DEFAULT_NUDGE_TEMPLATE,
      lastUpdated: new Date().toISOString(),
    };
  }

  try {
    const key = getSettingsKey(projectKey);
    const settings = await storage.get(key);

    if (settings) {
      return settings as ProjectSettings;
    }

    // Return defaults if no settings exist
    return {
      thresholds: DEFAULT_THRESHOLDS,
      nudgeTemplate: DEFAULT_NUDGE_TEMPLATE,
      lastUpdated: new Date().toISOString(),
    };
  } catch (error) {
    console.error('Error fetching project settings:', error);
    return {
      thresholds: DEFAULT_THRESHOLDS,
      nudgeTemplate: DEFAULT_NUDGE_TEMPLATE,
      lastUpdated: new Date().toISOString(),
    };
  }
});

/**
 * Saves project-specific settings to Forge storage.
 *
 * Called from: Settings/Rules page on save
 */
resolver.define(
  'saveProjectSettings',
  async (req): Promise<{ success: boolean; error?: string }> => {
    const { projectKey, thresholds, nudgeTemplate } = req.payload as {
      projectKey: string;
      thresholds: RiskThresholds;
      nudgeTemplate: string;
    };

    if (!projectKey) {
      return { success: false, error: 'Missing projectKey' };
    }

    try {
      const key = getSettingsKey(projectKey);
      const settings: ProjectSettings = {
        thresholds: {
          ...DEFAULT_THRESHOLDS,
          ...thresholds,
        },
        nudgeTemplate: nudgeTemplate || DEFAULT_NUDGE_TEMPLATE,
        lastUpdated: new Date().toISOString(),
      };

      await storage.set(key, settings);
      return { success: true };
    } catch (error) {
      console.error('Error saving project settings:', error);
      return { success: false, error: String(error) };
    }
  }
);

// =============================================================================
// DATA FETCHING RESOLVERS
// =============================================================================

/**
 * Fetches sprint data and risk-classified issues for the dashboard.
 * This is the main data resolver for the Pit Wall page.
 *
 * Called from: PitWallPage on mount and refresh
 */
resolver.define(
  'getSprintRisks',
  async (
    req
  ): Promise<{
    success: boolean;
    classified: ClassifiedRisks | null;
    issues: PitWallIssue[];
    totalRisks: number;
    severityCounts: { critical: number; high: number; medium: number };
    error?: string;
  }> => {
    const { projectKey, sprintId } = req.payload as {
      projectKey: string;
      sprintId?: number;
    };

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
      // Fetch project settings for thresholds
      const settingsKey = getSettingsKey(projectKey);
      const settings = (await storage.get(settingsKey)) as ProjectSettings | null;
      const thresholds = settings?.thresholds || DEFAULT_THRESHOLDS;

      // Fetch and enrich sprint issues
      const issues = await fetchAndEnrichSprintIssues(
        projectKey,
        sprintId,
        thresholds
      );

      // Classify issues by risk reason
      const classified = classifyRisks(issues);

      // Calculate summary stats
      const totalRisks = getTotalRiskCount(classified);
      const riskyIssues = issues.filter((i) => i.risk.riskScore > 0);
      const severityCounts = getSeverityCounts(riskyIssues);

      return {
        success: true,
        classified,
        issues,
        totalRisks,
        severityCounts,
      };
    } catch (error) {
      console.error('Error fetching sprint risks:', error);
      return {
        success: false,
        classified: null,
        issues: [],
        totalRisks: 0,
        severityCounts: { critical: 0, high: 0, medium: 0 },
        error: String(error),
      };
    }
  }
);

/**
 * Fetches available sprints for a project.
 * Used to populate the sprint picker dropdown.
 *
 * Called from: PitWallPage sprint picker
 */
resolver.define(
  'getProjectSprints',
  async (
    req
  ): Promise<{
    success: boolean;
    sprints: Array<{ id: number; name: string; state: string }>;
    error?: string;
  }> => {
    const { projectKey } = req.payload as { projectKey: string };

    if (!projectKey) {
      return { success: false, sprints: [], error: 'Missing projectKey' };
    }

    try {
      // First get the board ID for this project
      const boardId = await getProjectBoardId(projectKey);

      if (!boardId) {
        return {
          success: false,
          sprints: [],
          error: 'No board found for project',
        };
      }

      // Fetch sprints from the board
      const sprints = await fetchProjectSprints(boardId);

      return {
        success: true,
        sprints: sprints.map((s) => ({
          id: s.id,
          name: s.name,
          state: s.state,
        })),
      };
    } catch (error) {
      console.error('Error fetching sprints:', error);
      return { success: false, sprints: [], error: String(error) };
    }
  }
);

// =============================================================================
// ACTION RESOLVERS
// =============================================================================

/**
 * Posts a nudge comment on an issue.
 *
 * Called from: Issue card "Nudge" button
 */
resolver.define(
  'nudgeIssue',
  async (
    req
  ): Promise<{
    success: boolean;
    commentId?: string;
    error?: string;
  }> => {
    const { issueKey, comment, projectKey } = req.payload as {
      issueKey: string;
      comment?: string;
      projectKey: string;
    };

    if (!issueKey) {
      return { success: false, error: 'Missing issueKey' };
    }

    try {
      // Get template from settings if no comment provided
      let nudgeText = comment;
      if (!nudgeText && projectKey) {
        const settingsKey = getSettingsKey(projectKey);
        const settings = (await storage.get(settingsKey)) as ProjectSettings | null;
        nudgeText = settings?.nudgeTemplate || DEFAULT_NUDGE_TEMPLATE;
      }
      nudgeText = nudgeText || DEFAULT_NUDGE_TEMPLATE;

      const result = await addComment(issueKey, nudgeText);
      return result;
    } catch (error) {
      console.error('Error nudging issue:', error);
      return { success: false, error: String(error) };
    }
  }
);

/**
 * Reassigns an issue to a new user.
 *
 * Called from: Issue card "Reassign" modal
 */
resolver.define(
  'reassignIssue',
  async (
    req
  ): Promise<{
    success: boolean;
    newAssignee?: string;
    error?: string;
  }> => {
    const { issueKey, newAssigneeId } = req.payload as {
      issueKey: string;
      newAssigneeId: string;
    };

    if (!issueKey || !newAssigneeId) {
      return { success: false, error: 'Missing issueKey or newAssigneeId' };
    }

    try {
      const result = await reassignIssue(issueKey, newAssigneeId);
      return result;
    } catch (error) {
      console.error('Error reassigning issue:', error);
      return { success: false, error: String(error) };
    }
  }
);

/**
 * Transitions an issue to a new status.
 *
 * Called from: Issue card "Change Status" modal
 */
resolver.define(
  'transitionIssue',
  async (
    req
  ): Promise<{
    success: boolean;
    newStatus?: string;
    error?: string;
  }> => {
    const { issueKey, transitionId } = req.payload as {
      issueKey: string;
      transitionId: string;
    };

    if (!issueKey || !transitionId) {
      return { success: false, error: 'Missing issueKey or transitionId' };
    }

    try {
      const result = await transitionIssue(issueKey, transitionId);
      return result;
    } catch (error) {
      console.error('Error transitioning issue:', error);
      return { success: false, error: String(error) };
    }
  }
);

/**
 * Gets available transitions for an issue.
 *
 * Called from: Issue card "Change Status" dropdown population
 */
resolver.define(
  'getTransitions',
  async (
    req
  ): Promise<{
    success: boolean;
    transitions: Array<{ id: string; name: string }>;
    error?: string;
  }> => {
    const { issueKey } = req.payload as { issueKey: string };

    if (!issueKey) {
      return { success: false, transitions: [], error: 'Missing issueKey' };
    }

    try {
      const transitions = await getAvailableTransitions(issueKey);
      return { success: true, transitions };
    } catch (error) {
      console.error('Error getting transitions:', error);
      return { success: false, transitions: [], error: String(error) };
    }
  }
);

/**
 * Searches for assignable users in a project.
 *
 * Called from: Reassign modal user search
 */
resolver.define(
  'searchUsers',
  async (
    req
  ): Promise<{
    success: boolean;
    users: Array<{
      accountId: string;
      displayName: string;
      avatarUrl?: string;
    }>;
    error?: string;
  }> => {
    const { projectKey, query } = req.payload as {
      projectKey: string;
      query?: string;
    };

    if (!projectKey) {
      return { success: false, users: [], error: 'Missing projectKey' };
    }

    try {
      const users = await searchAssignableUsers(projectKey, query);
      return { success: true, users };
    } catch (error) {
      console.error('Error searching users:', error);
      return { success: false, users: [], error: String(error) };
    }
  }
);

// =============================================================================
// EXPORTS
// =============================================================================

export const handler = resolver.getDefinitions();
