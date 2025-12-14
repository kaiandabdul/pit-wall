/**
 * Pit Wall Project Page - Main Dashboard Component
 *
 * This is the main UI component for the Pit Wall project page.
 * It displays sprint risk information grouped by risk category and provides
 * quick action buttons for remediation.
 *
 * IMPORTANT: Only components from @forge/react are used (no standard HTML elements).
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Box,
  Button,
  Badge,
  Heading,
  Inline,
  Stack,
  Text,
  Select,
  Spinner,
  SectionMessage,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  Textfield,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// =============================================================================
// TYPES
// =============================================================================

interface JiraUser {
  accountId: string;
  displayName: string;
  avatarUrl?: string;
}

interface LinkedIssue {
  key: string;
  summary: string;
  linkType: string;
}

interface RiskMetrics {
  riskReasons: string[];
  riskScore: number;
  idleDays?: number;
}

interface PitWallIssue {
  key: string;
  summary: string;
  assignee: JiraUser | null;
  status: string;
  priority: string;
  isBlocked: boolean;
  blockedBy: LinkedIssue[];
  risk: RiskMetrics;
}

interface ClassifiedRisks {
  blocked: PitWallIssue[];
  idle: PitWallIssue[];
  unassigned: PitWallIssue[];
  stale: PitWallIssue[];
  clean: PitWallIssue[];
}

interface Sprint {
  id: number;
  name: string;
  state: string;
}

// =============================================================================
// STYLES (xcss)
// =============================================================================

const containerStyles = xcss({
  padding: 'space.300',
});

const headerStyles = xcss({
  marginBottom: 'space.200',
});

const summaryCardStyles = xcss({
  padding: 'space.200',
  backgroundColor: 'color.background.neutral',
  borderRadius: 'border.radius.100',
});

const sectionStyles = xcss({
  marginTop: 'space.300',
});

const issueCardStyles = xcss({
  padding: 'space.200',
  backgroundColor: 'color.background.input',
  borderRadius: 'border.radius.100',
  marginBottom: 'space.100',
});

// =============================================================================
// SUB-COMPONENTS
// =============================================================================

/**
 * Risk summary cards showing total counts
 */
interface RiskSummaryProps {
  totalRisks: number;
  critical: number;
  high: number;
  medium: number;
}

const RiskSummary: React.FC<RiskSummaryProps> = ({
  totalRisks,
  critical,
  high,
  medium,
}) => (
  <Box xcss={summaryCardStyles}>
    <Inline space="space.400" alignBlock="center">
      <Stack space="space.050">
        <Text size="small" weight="bold">
          TOTAL RISKS
        </Text>
        <Text size="large" weight="bold">
          {totalRisks}
        </Text>
      </Stack>
      <Stack space="space.050">
        <Text size="small" weight="bold">
          CRITICAL
        </Text>
        <Badge appearance="removed">{critical}</Badge>
      </Stack>
      <Stack space="space.050">
        <Text size="small" weight="bold">
          HIGH
        </Text>
        <Badge appearance="added">{high}</Badge>
      </Stack>
      <Stack space="space.050">
        <Text size="small" weight="bold">
          MEDIUM
        </Text>
        <Badge appearance="default">{medium}</Badge>
      </Stack>
    </Inline>
  </Box>
);

/**
 * Single issue card with actions
 */
interface IssueCardProps {
  issue: PitWallIssue;
  onNudge: (issueKey: string) => void;
  onReassign: (issueKey: string) => void;
  onTransition: (issueKey: string) => void;
}

const IssueCard: React.FC<IssueCardProps> = ({
  issue,
  onNudge,
  onReassign,
  onTransition,
}) => {
  // Generate context text based on risk reasons
  let contextText = '';
  if (issue.isBlocked && issue.blockedBy.length > 0) {
    const blockerKeys = issue.blockedBy.map((b) => b.key).join(', ');
    contextText = `Blocked by: ${blockerKeys}`;
  } else if (issue.risk.idleDays && issue.risk.idleDays > 0) {
    contextText = `No updates for ${issue.risk.idleDays} days`;
  } else if (!issue.assignee) {
    contextText = 'No assignee';
  }

  return (
    <Box xcss={issueCardStyles}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Text weight="bold">{issue.key}</Text>
          <Text>{issue.summary}</Text>
        </Inline>

        <Inline space="space.200" alignBlock="center">
          <Text size="small">
            Assignee: {issue.assignee?.displayName || 'Unassigned'}
          </Text>
          <Badge>{issue.status}</Badge>
          {issue.risk.riskScore >= 60 && (
            <Badge appearance="removed">Critical</Badge>
          )}
          {issue.risk.riskScore >= 30 && issue.risk.riskScore < 60 && (
            <Badge appearance="added">High</Badge>
          )}
        </Inline>

        {contextText && (
          <Text size="small" color="color.text.subtlest">
            {contextText}
          </Text>
        )}

        <Inline space="space.100">
          <Button
            appearance="subtle"
            onClick={() => onNudge(issue.key)}
          >
            Nudge
          </Button>
          <Button
            appearance="subtle"
            onClick={() => onReassign(issue.key)}
          >
            Reassign
          </Button>
          <Button
            appearance="subtle"
            onClick={() => onTransition(issue.key)}
          >
            Change Status
          </Button>
        </Inline>
      </Stack>
    </Box>
  );
};

/**
 * Collapsible section for risk category
 */
interface RiskSectionProps {
  title: string;
  icon: string;
  issues: PitWallIssue[];
  appearance: 'removed' | 'added' | 'default';
  onNudge: (issueKey: string) => void;
  onReassign: (issueKey: string) => void;
  onTransition: (issueKey: string) => void;
}

const RiskSection: React.FC<RiskSectionProps> = ({
  title,
  icon,
  issues,
  appearance,
  onNudge,
  onReassign,
  onTransition,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);

  if (issues.length === 0) {
    return null;
  }

  return (
    <Box xcss={sectionStyles}>
      <Button
        appearance="subtle"
        onClick={() => setIsExpanded(!isExpanded)}
      >
        <Inline space="space.100" alignBlock="center">
          <Text>{icon}</Text>
          <Text weight="bold">{title}</Text>
          <Badge appearance={appearance}>{issues.length}</Badge>
          <Text>{isExpanded ? '[-]' : '[+]'}</Text>
        </Inline>
      </Button>

      {isExpanded && (
        <Box>
          {issues.map((issue) => (
            <IssueCard
              key={issue.key}
              issue={issue}
              onNudge={onNudge}
              onReassign={onReassign}
              onTransition={onTransition}
            />
          ))}
        </Box>
      )}
    </Box>
  );
};

// =============================================================================
// MAIN COMPONENT
// =============================================================================

interface PitWallPageProps {
  projectKey: string;
}

const PitWallPage: React.FC<PitWallPageProps> = ({ projectKey }) => {
  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sprints, setSprints] = useState<Sprint[]>([]);
  const [selectedSprintId, setSelectedSprintId] = useState<number | null>(null);
  const [classified, setClassified] = useState<ClassifiedRisks | null>(null);
  const [totalRisks, setTotalRisks] = useState(0);
  const [severityCounts, setSeverityCounts] = useState({
    critical: 0,
    high: 0,
    medium: 0,
  });

  // Modal state
  const [nudgeModalOpen, setNudgeModalOpen] = useState(false);
  const [nudgeIssueKey, setNudgeIssueKey] = useState<string | null>(null);
  const [nudgeComment, setNudgeComment] = useState('');
  const [actionLoading, setActionLoading] = useState(false);

  // ---------------------------------------------------------------------------
  // Data Fetching
  // ---------------------------------------------------------------------------

  /**
   * Fetches sprints for the project
   */
  const fetchSprints = useCallback(async () => {
    try {
      const result = await invoke<{
        success: boolean;
        sprints: Sprint[];
        error?: string;
      }>('getProjectSprints', { projectKey });

      if (result.success) {
        setSprints(result.sprints);
        // Select active sprint by default
        const activeSprint = result.sprints.find((s) => s.state === 'active');
        if (activeSprint) {
          setSelectedSprintId(activeSprint.id);
        }
      } else {
        console.error('Failed to fetch sprints:', result.error);
      }
    } catch (err) {
      console.error('Error fetching sprints:', err);
    }
  }, [projectKey]);

  /**
   * Fetches risk data for the selected sprint
   */
  const fetchRisks = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const result = await invoke<{
        success: boolean;
        classified: ClassifiedRisks | null;
        totalRisks: number;
        severityCounts: { critical: number; high: number; medium: number };
        error?: string;
      }>('getSprintRisks', {
        projectKey,
        sprintId: selectedSprintId,
      });

      if (result.success) {
        setClassified(result.classified);
        setTotalRisks(result.totalRisks);
        setSeverityCounts(result.severityCounts);
      } else {
        setError(result.error || 'Failed to fetch risks');
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  }, [projectKey, selectedSprintId]);

  // Fetch sprints on mount
  useEffect(() => {
    fetchSprints();
  }, [fetchSprints]);

  // Fetch risks when sprint changes
  useEffect(() => {
    if (projectKey) {
      fetchRisks();
    }
  }, [projectKey, selectedSprintId, fetchRisks]);

  // ---------------------------------------------------------------------------
  // Action Handlers
  // ---------------------------------------------------------------------------

  const handleNudge = (issueKey: string) => {
    setNudgeIssueKey(issueKey);
    setNudgeComment('');
    setNudgeModalOpen(true);
  };

  const handleNudgeSubmit = async () => {
    if (!nudgeIssueKey) return;

    setActionLoading(true);
    try {
      const result = await invoke<{
        success: boolean;
        error?: string;
      }>('nudgeIssue', {
        issueKey: nudgeIssueKey,
        comment: nudgeComment || undefined,
        projectKey,
      });

      if (result.success) {
        setNudgeModalOpen(false);
        // Optionally refresh data
        fetchRisks();
      } else {
        setError(result.error || 'Failed to post comment');
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setActionLoading(false);
    }
  };

  const handleReassign = async (issueKey: string) => {
    // For now, just log - full modal implementation would be similar to nudge
    console.log('Reassign:', issueKey);
    // TODO: Implement reassign modal with user picker
  };

  const handleTransition = async (issueKey: string) => {
    // For now, just log - full modal implementation would be similar to nudge
    console.log('Transition:', issueKey);
    // TODO: Implement transition modal with status picker
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  // Loading state
  if (loading) {
    return (
      <Box xcss={containerStyles}>
        <Stack space="space.200" alignInline="center">
          <Spinner size="large" />
          <Text>Loading sprint risks...</Text>
        </Stack>
      </Box>
    );
  }

  // Error state
  if (error) {
    return (
      <Box xcss={containerStyles}>
        <SectionMessage appearance="error" title="Error">
          <Text>{error}</Text>
          <Button appearance="primary" onClick={fetchRisks}>
            Retry
          </Button>
        </SectionMessage>
      </Box>
    );
  }

  // Empty state
  if (!classified || totalRisks === 0) {
    return (
      <Box xcss={containerStyles}>
        <Stack space="space.200">
          <Box xcss={headerStyles}>
            <Heading as="h1">Pit Wall</Heading>
          </Box>

          <Inline space="space.200">
            {sprints.length > 0 && (
              <Select
                label="Sprint"
                value={
                  selectedSprintId
                    ? { label: sprints.find((s) => s.id === selectedSprintId)?.name || '', value: String(selectedSprintId) }
                    : undefined
                }
                onChange={(option) =>
                  setSelectedSprintId(option ? Number(option.value) : null)
                }
                options={sprints.map((s) => ({
                  label: `${s.name} (${s.state})`,
                  value: String(s.id),
                }))}
              />
            )}
            <Button appearance="subtle" onClick={fetchRisks}>
              Refresh
            </Button>
          </Inline>

          <SectionMessage appearance="confirmation" title="Sprint is on track!">
            <Text>No risks detected in the current sprint.</Text>
          </SectionMessage>
        </Stack>
      </Box>
    );
  }

  // Main dashboard
  return (
    <Box xcss={containerStyles}>
      <Stack space="space.200">
        {/* Header */}
        <Box xcss={headerStyles}>
          <Inline spread="space-between" alignBlock="center">
            <Heading as="h1">Pit Wall</Heading>
            <Button
              appearance="subtle"
              onClick={() => {
                // Navigate to rules page - would use router in full implementation
                console.log('Open rules page');
              }}
            >
              Rules
            </Button>
          </Inline>
        </Box>

        {/* Controls */}
        <Inline space="space.200" alignBlock="end">
          {sprints.length > 0 && (
            <Select
              label="Sprint"
              value={
                selectedSprintId
                  ? { label: sprints.find((s) => s.id === selectedSprintId)?.name || '', value: String(selectedSprintId) }
                  : undefined
              }
              onChange={(option) =>
                setSelectedSprintId(option ? Number(option.value) : null)
              }
              options={sprints.map((s) => ({
                label: `${s.name} (${s.state})`,
                value: String(s.id),
              }))}
            />
          )}
          <Button appearance="subtle" onClick={fetchRisks}>
            Refresh
          </Button>
        </Inline>

        {/* Risk Summary */}
        <RiskSummary
          totalRisks={totalRisks}
          critical={severityCounts.critical}
          high={severityCounts.high}
          medium={severityCounts.medium}
        />

        {/* Risk Sections */}
        <RiskSection
          title="BLOCKED"
          icon="[!]"
          issues={classified.blocked}
          appearance="removed"
          onNudge={handleNudge}
          onReassign={handleReassign}
          onTransition={handleTransition}
        />

        <RiskSection
          title="IDLE"
          icon="[~]"
          issues={classified.idle}
          appearance="added"
          onNudge={handleNudge}
          onReassign={handleReassign}
          onTransition={handleTransition}
        />

        <RiskSection
          title="UNASSIGNED"
          icon="[?]"
          issues={classified.unassigned}
          appearance="default"
          onNudge={handleNudge}
          onReassign={handleReassign}
          onTransition={handleTransition}
        />

        <RiskSection
          title="STALE"
          icon="[*]"
          issues={classified.stale}
          appearance="default"
          onNudge={handleNudge}
          onReassign={handleReassign}
          onTransition={handleTransition}
        />
      </Stack>

      {/* Nudge Modal */}
      <ModalTransition>
        {nudgeModalOpen && (
          <Modal onClose={() => setNudgeModalOpen(false)}>
            <ModalHeader>
              <ModalTitle>Add Comment to {nudgeIssueKey}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Stack space="space.200">
                <Text>
                  Post a reminder comment on this issue. Leave blank to use the
                  default template.
                </Text>
                <Textfield
                  label="Message"
                  value={nudgeComment}
                  onChange={(e) => setNudgeComment(e.target.value)}
                  placeholder="Hey team, just checking in on this..."
                />
              </Stack>
            </ModalBody>
            <ModalFooter>
              <Button
                appearance="subtle"
                onClick={() => setNudgeModalOpen(false)}
              >
                Cancel
              </Button>
              <Button
                appearance="primary"
                onClick={handleNudgeSubmit}
                isDisabled={actionLoading}
              >
                {actionLoading ? 'Posting...' : 'Post'}
              </Button>
            </ModalFooter>
          </Modal>
        )}
      </ModalTransition>
    </Box>
  );
};

export default PitWallPage;
