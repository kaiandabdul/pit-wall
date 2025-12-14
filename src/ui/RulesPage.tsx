/**
 * Pit Wall Rules/Settings Page Component
 *
 * This component allows users to configure risk thresholds and nudge templates
 * for their project. Settings are stored in Forge KV storage per-project.
 *
 * IMPORTANT: Only components from @forge/react are used (no standard HTML elements).
 */

import React, { useEffect, useState, useCallback } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Heading,
  Inline,
  Stack,
  Text,
  Textfield,
  Spinner,
  SectionMessage,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// =============================================================================
// TYPES
// =============================================================================

interface RiskThresholds {
  idleDays: number;
  staleDays: number;
  includeBlocked: boolean;
  includeUnassigned: boolean;
}

interface ProjectSettings {
  thresholds: RiskThresholds;
  nudgeTemplate: string;
  lastUpdated: string;
}

// Default values matching types.ts
const DEFAULT_THRESHOLDS: RiskThresholds = {
  idleDays: 3,
  staleDays: 5,
  includeBlocked: true,
  includeUnassigned: true,
};

const DEFAULT_NUDGE_TEMPLATE =
  "Hey team, just checking in on this issue. Any blockers or needs from our side?";

// =============================================================================
// STYLES (xcss)
// =============================================================================

const containerStyles = xcss({
  padding: 'space.300',
  maxWidth: '600px',
});

const headerStyles = xcss({
  marginBottom: 'space.300',
});

const sectionStyles = xcss({
  marginBottom: 'space.300',
  padding: 'space.200',
  backgroundColor: 'color.background.neutral',
  borderRadius: 'border.radius.100',
});

const fieldRowStyles = xcss({
  marginBottom: 'space.200',
});

// =============================================================================
// MAIN COMPONENT
// =============================================================================

interface RulesPageProps {
  projectKey: string;
  onBack?: () => void;
}

const RulesPage: React.FC<RulesPageProps> = ({ projectKey, onBack }) => {
  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Form state
  const [idleDays, setIdleDays] = useState(DEFAULT_THRESHOLDS.idleDays);
  const [staleDays, setStaleDays] = useState(DEFAULT_THRESHOLDS.staleDays);
  const [includeBlocked, setIncludeBlocked] = useState(
    DEFAULT_THRESHOLDS.includeBlocked
  );
  const [includeUnassigned, setIncludeUnassigned] = useState(
    DEFAULT_THRESHOLDS.includeUnassigned
  );
  const [nudgeTemplate, setNudgeTemplate] = useState(DEFAULT_NUDGE_TEMPLATE);

  // ---------------------------------------------------------------------------
  // Data Fetching
  // ---------------------------------------------------------------------------

  /**
   * Loads existing settings from storage
   */
  const loadSettings = useCallback(async () => {
    setLoading(true);
    setError(null);

    try {
      const result = await invoke<ProjectSettings>('getProjectSettings', {
        projectKey,
      });

      if (result) {
        // Populate form with existing values
        setIdleDays(result.thresholds?.idleDays ?? DEFAULT_THRESHOLDS.idleDays);
        setStaleDays(result.thresholds?.staleDays ?? DEFAULT_THRESHOLDS.staleDays);
        setIncludeBlocked(
          result.thresholds?.includeBlocked ?? DEFAULT_THRESHOLDS.includeBlocked
        );
        setIncludeUnassigned(
          result.thresholds?.includeUnassigned ??
            DEFAULT_THRESHOLDS.includeUnassigned
        );
        setNudgeTemplate(result.nudgeTemplate || DEFAULT_NUDGE_TEMPLATE);
      }
    } catch (err) {
      console.error('Error loading settings:', err);
      setError('Failed to load settings');
    } finally {
      setLoading(false);
    }
  }, [projectKey]);

  // Load settings on mount
  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  // ---------------------------------------------------------------------------
  // Save Handler
  // ---------------------------------------------------------------------------

  /**
   * Saves the current settings to storage
   */
  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSuccess(false);

    // Validate inputs
    if (idleDays < 1 || idleDays > 30) {
      setError('Idle threshold must be between 1 and 30 days');
      setSaving(false);
      return;
    }

    if (staleDays < 1 || staleDays > 30) {
      setError('Stale threshold must be between 1 and 30 days');
      setSaving(false);
      return;
    }

    if (!nudgeTemplate.trim()) {
      setError('Nudge template cannot be empty');
      setSaving(false);
      return;
    }

    try {
      const result = await invoke<{ success: boolean; error?: string }>(
        'saveProjectSettings',
        {
          projectKey,
          thresholds: {
            idleDays,
            staleDays,
            includeBlocked,
            includeUnassigned,
          },
          nudgeTemplate: nudgeTemplate.trim(),
        }
      );

      if (result.success) {
        setSuccess(true);
        // Clear success message after 3 seconds
        setTimeout(() => setSuccess(false), 3000);
      } else {
        setError(result.error || 'Failed to save settings');
      }
    } catch (err) {
      console.error('Error saving settings:', err);
      setError('Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  /**
   * Resets form to default values
   */
  const handleReset = () => {
    setIdleDays(DEFAULT_THRESHOLDS.idleDays);
    setStaleDays(DEFAULT_THRESHOLDS.staleDays);
    setIncludeBlocked(DEFAULT_THRESHOLDS.includeBlocked);
    setIncludeUnassigned(DEFAULT_THRESHOLDS.includeUnassigned);
    setNudgeTemplate(DEFAULT_NUDGE_TEMPLATE);
    setError(null);
    setSuccess(false);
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
          <Text>Loading settings...</Text>
        </Stack>
      </Box>
    );
  }

  return (
    <Box xcss={containerStyles}>
      <Stack space="space.200">
        {/* Header */}
        <Box xcss={headerStyles}>
          <Inline spread="space-between" alignBlock="center">
            <Heading as="h1">Rules & Settings</Heading>
            {onBack && (
              <Button appearance="subtle" onClick={onBack}>
                Back to Dashboard
              </Button>
            )}
          </Inline>
          <Text color="color.text.subtlest">
            Configure risk thresholds and nudge templates for {projectKey}
          </Text>
        </Box>

        {/* Error/Success Messages */}
        {error && (
          <SectionMessage appearance="error" title="Error">
            <Text>{error}</Text>
          </SectionMessage>
        )}

        {success && (
          <SectionMessage appearance="confirmation" title="Success">
            <Text>Settings saved successfully!</Text>
          </SectionMessage>
        )}

        {/* Threshold Settings */}
        <Box xcss={sectionStyles}>
          <Stack space="space.200">
            <Heading as="h3">Risk Thresholds</Heading>

            <Box xcss={fieldRowStyles}>
              <Textfield
                label="Idle Threshold (days)"
                type="number"
                value={String(idleDays)}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  if (!isNaN(val)) setIdleDays(val);
                }}
                placeholder="3"
              />
              <Text size="small" color="color.text.subtlest">
                Issues with no updates for this many days are marked as idle.
              </Text>
            </Box>

            <Box xcss={fieldRowStyles}>
              <Textfield
                label="Stale-in-Status Threshold (days)"
                type="number"
                value={String(staleDays)}
                onChange={(e) => {
                  const val = parseInt(e.target.value, 10);
                  if (!isNaN(val)) setStaleDays(val);
                }}
                placeholder="5"
              />
              <Text size="small" color="color.text.subtlest">
                Issues stuck in the same status for this many days are marked as
                stale.
              </Text>
            </Box>

            <Box xcss={fieldRowStyles}>
              <Checkbox
                label="Include blocked issues in risk calculation"
                isChecked={includeBlocked}
                onChange={(e) => setIncludeBlocked(e.target.checked)}
              />
            </Box>

            <Box xcss={fieldRowStyles}>
              <Checkbox
                label="Include unassigned issues in risk calculation"
                isChecked={includeUnassigned}
                onChange={(e) => setIncludeUnassigned(e.target.checked)}
              />
            </Box>
          </Stack>
        </Box>

        {/* Nudge Template */}
        <Box xcss={sectionStyles}>
          <Stack space="space.200">
            <Heading as="h3">Nudge Template</Heading>
            <Text size="small" color="color.text.subtlest">
              This message is used when posting nudge comments on issues.
            </Text>

            <Textfield
              label="Default Message"
              value={nudgeTemplate}
              onChange={(e) => setNudgeTemplate(e.target.value)}
              placeholder="Hey team, just checking in..."
            />
          </Stack>
        </Box>

        {/* Action Buttons */}
        <Inline space="space.200">
          <Button
            appearance="primary"
            onClick={handleSave}
            isDisabled={saving}
          >
            {saving ? 'Saving...' : 'Save Changes'}
          </Button>
          <Button appearance="subtle" onClick={handleReset}>
            Reset to Defaults
          </Button>
        </Inline>
      </Stack>
    </Box>
  );
};

export default RulesPage;
