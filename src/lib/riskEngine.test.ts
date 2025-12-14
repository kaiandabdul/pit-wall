/**
 * Pit Wall Risk Engine - Unit Tests
 *
 * Tests for the pure risk computation functions:
 * - computeRisk(): Computes risk metrics for a single issue
 * - classifyRisks(): Classifies issues into risk buckets
 */

import {
  computeRisk,
  classifyRisks,
  daysBetween,
  getPrimaryRiskReason,
  getRiskReasonLabel,
} from './riskEngine';
import {
  PitWallIssue,
  RiskThresholds,
  RiskReason,
  DEFAULT_THRESHOLDS,
} from './types';

// =============================================================================
// TEST HELPERS
// =============================================================================

/**
 * Creates a mock PitWallIssue with sensible defaults.
 * The `daysAgo` parameter sets how many days ago the issue was updated.
 *
 * @param daysAgo - Number of days since the issue was last updated
 * @param overrides - Partial issue fields to override defaults
 * @returns A complete PitWallIssue object for testing
 */
function createMockIssue(
  daysAgo: number,
  overrides: Partial<PitWallIssue> = {}
): PitWallIssue {
  const now = new Date();
  const updated = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
  const created = new Date(updated.getTime() - 7 * 24 * 60 * 60 * 1000); // Created 7 days before update

  const defaultIssue: PitWallIssue = {
    key: 'TEST-123',
    summary: 'Test issue summary',
    assignee: {
      accountId: 'user-123',
      displayName: 'Test User',
    },
    status: 'In Progress',
    statusCategory: 'In Progress',
    priority: 'Medium',
    issueType: 'Story',
    created: created.toISOString(),
    updated: updated.toISOString(),
    isBlocked: false,
    blockedBy: [],
    risk: {
      riskReasons: [],
      riskScore: 0,
    },
  };

  return { ...defaultIssue, ...overrides };
}

/**
 * Standard test thresholds matching the user's spec:
 * - idleDays: 3
 * - staleDays: 5
 */
const TEST_THRESHOLDS: RiskThresholds = {
  idleDays: 3,
  staleDays: 5,
  includeBlocked: true,
  includeUnassigned: true,
};

// =============================================================================
// computeRisk() TESTS
// =============================================================================

describe('computeRisk', () => {
  describe('blocked issues', () => {
    it('should flag issue as blocked when isBlocked is true', () => {
      // Arrange: Issue with isBlocked flag set, updated recently (0 days ago)
      const issue = createMockIssue(0, { isBlocked: true });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toContain('blocked');
      expect(result.riskScore).toBe(40); // Blocked weight = 40
    });

    it('should not flag issue as blocked when isBlocked is false', () => {
      // Arrange: Clean issue with no blocked flag
      const issue = createMockIssue(0, { isBlocked: false });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).not.toContain('blocked');
    });

    it('should respect includeBlocked threshold setting', () => {
      // Arrange: Blocked issue but with includeBlocked disabled
      const issue = createMockIssue(0, { isBlocked: true });
      const thresholds: RiskThresholds = {
        ...TEST_THRESHOLDS,
        includeBlocked: false,
      };

      // Act
      const result = computeRisk(issue, thresholds);

      // Assert: Should not be flagged as blocked
      expect(result.riskReasons).not.toContain('blocked');
      expect(result.riskScore).toBe(0);
    });
  });

  describe('idle issues', () => {
    it('should flag issue as idle when updated 4 days ago (above threshold of 3)', () => {
      // Arrange: Issue updated 4 days ago, threshold is 3
      const issue = createMockIssue(4);

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toContain('idle');
      expect(result.idleDays).toBe(4);
      // Score = idle (20) + stale (15) because 4 >= staleDays would be false
      // Actually 4 < 5 so no stale. Score = 20
      expect(result.riskScore).toBe(20);
    });

    it('should NOT flag issue as idle when updated 2 days ago (below threshold of 3)', () => {
      // Arrange: Issue updated 2 days ago, threshold is 3
      const issue = createMockIssue(2);

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).not.toContain('idle');
      expect(result.idleDays).toBe(2);
      expect(result.riskScore).toBe(0);
    });

    it('should flag issue as idle when updated exactly at threshold (3 days)', () => {
      // Arrange: Issue updated exactly 3 days ago (boundary case)
      const issue = createMockIssue(3);

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert: >= threshold, so should be flagged
      expect(result.riskReasons).toContain('idle');
      expect(result.idleDays).toBe(3);
    });
  });

  describe('unassigned issues', () => {
    it('should flag issue as unassigned when assignee is null', () => {
      // Arrange: Issue with no assignee, updated recently
      const issue = createMockIssue(0, { assignee: null });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toContain('unassigned');
      expect(result.riskScore).toBe(25); // Unassigned weight = 25
    });

    it('should not flag issue as unassigned when assignee exists', () => {
      // Arrange: Issue with assignee
      const issue = createMockIssue(0, {
        assignee: { accountId: 'user-456', displayName: 'Jane Doe' },
      });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).not.toContain('unassigned');
    });

    it('should respect includeUnassigned threshold setting', () => {
      // Arrange: Unassigned issue but with includeUnassigned disabled
      const issue = createMockIssue(0, { assignee: null });
      const thresholds: RiskThresholds = {
        ...TEST_THRESHOLDS,
        includeUnassigned: false,
      };

      // Act
      const result = computeRisk(issue, thresholds);

      // Assert: Should not be flagged as unassigned
      expect(result.riskReasons).not.toContain('unassigned');
      expect(result.riskScore).toBe(0);
    });
  });

  describe('stale-in-status issues', () => {
    it('should flag issue as stale when updated 5+ days ago', () => {
      // Arrange: Issue updated 5 days ago (at stale threshold)
      const issue = createMockIssue(5);

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toContain('stale-in-status');
      // Score = idle (20) + stale (15) = 35
      expect(result.riskScore).toBe(35);
    });

    it('should flag issue as stale when updated 7 days ago', () => {
      // Arrange: Issue updated 7 days ago (well above threshold)
      const issue = createMockIssue(7);

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toContain('stale-in-status');
      expect(result.riskReasons).toContain('idle');
      expect(result.riskScore).toBe(35); // idle (20) + stale (15)
    });

    it('should NOT flag as stale when updated 4 days ago (below stale threshold)', () => {
      // Arrange: Issue updated 4 days ago, stale threshold is 5
      const issue = createMockIssue(4);

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).not.toContain('stale-in-status');
      expect(result.riskReasons).toContain('idle'); // But still idle (>= 3)
    });
  });

  describe('multiple risk reasons', () => {
    it('should accumulate score for blocked + unassigned issue', () => {
      // Arrange: Issue that is both blocked AND unassigned
      const issue = createMockIssue(0, {
        isBlocked: true,
        assignee: null,
      });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toContain('blocked');
      expect(result.riskReasons).toContain('unassigned');
      expect(result.riskReasons).toHaveLength(2);
      expect(result.riskScore).toBe(65); // blocked (40) + unassigned (25)
    });

    it('should accumulate score for blocked + idle + stale issue', () => {
      // Arrange: Blocked issue that is also idle and stale (6 days old)
      const issue = createMockIssue(6, { isBlocked: true });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toContain('blocked');
      expect(result.riskReasons).toContain('idle');
      expect(result.riskReasons).toContain('stale-in-status');
      // Score = blocked (40) + idle (20) + stale (15) = 75
      expect(result.riskScore).toBe(75);
    });

    it('should cap risk score at 100', () => {
      // Arrange: Issue with ALL risk factors to exceed 100
      const issue = createMockIssue(10, {
        isBlocked: true,
        assignee: null,
      });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert: blocked (40) + unassigned (25) + idle (20) + stale (15) = 100
      expect(result.riskScore).toBeLessThanOrEqual(100);
      expect(result.riskScore).toBe(100);
    });
  });

  describe('clean issues', () => {
    it('should return empty riskReasons and score 0 for clean issue', () => {
      // Arrange: Issue with assignee, not blocked, updated recently
      const issue = createMockIssue(0, {
        isBlocked: false,
        assignee: { accountId: 'user-123', displayName: 'Test User' },
      });

      // Act
      const result = computeRisk(issue, TEST_THRESHOLDS);

      // Assert
      expect(result.riskReasons).toHaveLength(0);
      expect(result.riskScore).toBe(0);
    });
  });

  describe('return value structure', () => {
    it('should include idleDays in the result', () => {
      const issue = createMockIssue(4);
      const result = computeRisk(issue, TEST_THRESHOLDS);

      expect(result.idleDays).toBeDefined();
      expect(result.idleDays).toBe(4);
    });

    it('should include timeInStatus in the result', () => {
      const issue = createMockIssue(2);
      const result = computeRisk(issue, TEST_THRESHOLDS);

      expect(result.timeInStatus).toBeDefined();
      // 2 days in seconds = 2 * 24 * 60 * 60 = 172800
      expect(result.timeInStatus).toBe(172800);
    });

    it('should include lastUpdated timestamp', () => {
      const issue = createMockIssue(0);
      const result = computeRisk(issue, TEST_THRESHOLDS);

      expect(result.lastUpdated).toBeDefined();
      // Should be a valid ISO string
      expect(() => new Date(result.lastUpdated!)).not.toThrow();
    });
  });
});

// =============================================================================
// classifyRisks() TESTS
// =============================================================================

describe('classifyRisks', () => {
  describe('bucket classification', () => {
    it('should place blocked issue in blocked bucket', () => {
      // Arrange: Create a blocked issue with pre-computed risk
      const issue = createMockIssue(0, {
        key: 'BLOCKED-1',
        isBlocked: true,
        risk: { riskReasons: ['blocked'], riskScore: 40 },
      });

      // Act
      const result = classifyRisks([issue]);

      // Assert
      expect(result.blocked).toHaveLength(1);
      expect(result.blocked[0].key).toBe('BLOCKED-1');
      expect(result.idle).toHaveLength(0);
      expect(result.unassigned).toHaveLength(0);
      expect(result.stale).toHaveLength(0);
      expect(result.clean).toHaveLength(0);
    });

    it('should place unassigned issue in unassigned bucket', () => {
      const issue = createMockIssue(0, {
        key: 'UNASSIGNED-1',
        assignee: null,
        risk: { riskReasons: ['unassigned'], riskScore: 25 },
      });

      const result = classifyRisks([issue]);

      expect(result.unassigned).toHaveLength(1);
      expect(result.unassigned[0].key).toBe('UNASSIGNED-1');
    });

    it('should place idle issue in idle bucket', () => {
      const issue = createMockIssue(4, {
        key: 'IDLE-1',
        risk: { riskReasons: ['idle'], riskScore: 20 },
      });

      const result = classifyRisks([issue]);

      expect(result.idle).toHaveLength(1);
      expect(result.idle[0].key).toBe('IDLE-1');
    });

    it('should place stale issue in stale bucket', () => {
      const issue = createMockIssue(6, {
        key: 'STALE-1',
        risk: { riskReasons: ['stale-in-status'], riskScore: 15 },
      });

      const result = classifyRisks([issue]);

      expect(result.stale).toHaveLength(1);
      expect(result.stale[0].key).toBe('STALE-1');
    });

    it('should place clean issue in clean bucket', () => {
      const issue = createMockIssue(0, {
        key: 'CLEAN-1',
        risk: { riskReasons: [], riskScore: 0 },
      });

      const result = classifyRisks([issue]);

      expect(result.clean).toHaveLength(1);
      expect(result.clean[0].key).toBe('CLEAN-1');
    });
  });

  describe('priority ordering', () => {
    it('should prioritize blocked over unassigned', () => {
      // Issue has both blocked and unassigned - should go to blocked bucket
      const issue = createMockIssue(0, {
        key: 'MULTI-1',
        isBlocked: true,
        assignee: null,
        risk: { riskReasons: ['blocked', 'unassigned'], riskScore: 65 },
      });

      const result = classifyRisks([issue]);

      expect(result.blocked).toHaveLength(1);
      expect(result.blocked[0].key).toBe('MULTI-1');
      expect(result.unassigned).toHaveLength(0);
    });

    it('should prioritize unassigned over idle', () => {
      // Issue has both unassigned and idle - should go to unassigned bucket
      const issue = createMockIssue(4, {
        key: 'MULTI-2',
        assignee: null,
        risk: { riskReasons: ['unassigned', 'idle'], riskScore: 45 },
      });

      const result = classifyRisks([issue]);

      expect(result.unassigned).toHaveLength(1);
      expect(result.unassigned[0].key).toBe('MULTI-2');
      expect(result.idle).toHaveLength(0);
    });

    it('should prioritize idle over stale', () => {
      // Issue has both idle and stale - should go to idle bucket
      const issue = createMockIssue(6, {
        key: 'MULTI-3',
        risk: { riskReasons: ['idle', 'stale-in-status'], riskScore: 35 },
      });

      const result = classifyRisks([issue]);

      expect(result.idle).toHaveLength(1);
      expect(result.idle[0].key).toBe('MULTI-3');
      expect(result.stale).toHaveLength(0);
    });
  });

  describe('sorting within buckets', () => {
    it('should sort blocked bucket by risk score descending', () => {
      const issues = [
        createMockIssue(0, {
          key: 'BLOCKED-LOW',
          isBlocked: true,
          risk: { riskReasons: ['blocked'], riskScore: 40 },
        }),
        createMockIssue(0, {
          key: 'BLOCKED-HIGH',
          isBlocked: true,
          assignee: null,
          risk: { riskReasons: ['blocked', 'unassigned'], riskScore: 65 },
        }),
      ];

      const result = classifyRisks(issues);

      expect(result.blocked).toHaveLength(2);
      expect(result.blocked[0].key).toBe('BLOCKED-HIGH'); // Higher score first
      expect(result.blocked[1].key).toBe('BLOCKED-LOW');
    });

    it('should sort idle bucket by risk score descending', () => {
      const issues = [
        createMockIssue(4, {
          key: 'IDLE-LOW',
          risk: { riskReasons: ['idle'], riskScore: 20 },
        }),
        createMockIssue(6, {
          key: 'IDLE-HIGH',
          risk: { riskReasons: ['idle', 'stale-in-status'], riskScore: 35 },
        }),
      ];

      const result = classifyRisks(issues);

      expect(result.idle).toHaveLength(2);
      expect(result.idle[0].key).toBe('IDLE-HIGH'); // Higher score first
      expect(result.idle[1].key).toBe('IDLE-LOW');
    });
  });

  describe('multiple issues classification', () => {
    it('should classify mixed array of issues into correct buckets', () => {
      const issues = [
        createMockIssue(0, {
          key: 'BLOCKED-1',
          isBlocked: true,
          risk: { riskReasons: ['blocked'], riskScore: 40 },
        }),
        createMockIssue(0, {
          key: 'UNASSIGNED-1',
          assignee: null,
          risk: { riskReasons: ['unassigned'], riskScore: 25 },
        }),
        createMockIssue(4, {
          key: 'IDLE-1',
          risk: { riskReasons: ['idle'], riskScore: 20 },
        }),
        createMockIssue(6, {
          key: 'STALE-1',
          risk: { riskReasons: ['stale-in-status'], riskScore: 15 },
        }),
        createMockIssue(0, {
          key: 'CLEAN-1',
          risk: { riskReasons: [], riskScore: 0 },
        }),
      ];

      const result = classifyRisks(issues);

      expect(result.blocked).toHaveLength(1);
      expect(result.unassigned).toHaveLength(1);
      expect(result.idle).toHaveLength(1);
      expect(result.stale).toHaveLength(1);
      expect(result.clean).toHaveLength(1);
    });

    it('should handle empty input array', () => {
      const result = classifyRisks([]);

      expect(result.blocked).toHaveLength(0);
      expect(result.idle).toHaveLength(0);
      expect(result.unassigned).toHaveLength(0);
      expect(result.stale).toHaveLength(0);
      expect(result.clean).toHaveLength(0);
    });
  });
});

// =============================================================================
// HELPER FUNCTION TESTS
// =============================================================================

describe('daysBetween', () => {
  it('should calculate days between two dates', () => {
    const start = '2024-01-01T00:00:00Z';
    const end = '2024-01-05T00:00:00Z';

    expect(daysBetween(start, end)).toBe(4);
  });

  it('should return 0 for same day', () => {
    const date = '2024-01-01T12:00:00Z';
    const sameDay = '2024-01-01T18:00:00Z';

    expect(daysBetween(date, sameDay)).toBe(0);
  });

  it('should handle Date objects as input', () => {
    const start = new Date('2024-01-01');
    const end = new Date('2024-01-10');

    expect(daysBetween(start, end)).toBe(9);
  });

  it('should return absolute difference (no negative values)', () => {
    const earlier = '2024-01-01T00:00:00Z';
    const later = '2024-01-05T00:00:00Z';

    // Order shouldn't matter
    expect(daysBetween(earlier, later)).toBe(daysBetween(later, earlier));
  });
});

describe('getPrimaryRiskReason', () => {
  it('should return blocked as highest priority', () => {
    const reasons: RiskReason[] = ['idle', 'blocked', 'unassigned'];
    expect(getPrimaryRiskReason(reasons)).toBe('blocked');
  });

  it('should return unassigned when no blocked', () => {
    const reasons: RiskReason[] = ['idle', 'unassigned', 'stale-in-status'];
    expect(getPrimaryRiskReason(reasons)).toBe('unassigned');
  });

  it('should return idle when no blocked or unassigned', () => {
    const reasons: RiskReason[] = ['stale-in-status', 'idle'];
    expect(getPrimaryRiskReason(reasons)).toBe('idle');
  });

  it('should return null for empty array', () => {
    expect(getPrimaryRiskReason([])).toBeNull();
  });
});

describe('getRiskReasonLabel', () => {
  it('should return "Blocked" for blocked reason', () => {
    expect(getRiskReasonLabel('blocked')).toBe('Blocked');
  });

  it('should return "Idle" for idle reason', () => {
    expect(getRiskReasonLabel('idle')).toBe('Idle');
  });

  it('should return "Unassigned" for unassigned reason', () => {
    expect(getRiskReasonLabel('unassigned')).toBe('Unassigned');
  });

  it('should return "Stale" for stale-in-status reason', () => {
    expect(getRiskReasonLabel('stale-in-status')).toBe('Stale');
  });
});
