# Pit Wall: F1-Inspired Jira Risk Management App
## Complete Build Specification & Implementation Guide

---

## 1. Executive Summary

**Project:** Pit Wall for Jira  
**Category:** Apps for Software Teams (Codegeist 2025 Atlassian Williams Racing Edition)  
**Target:** Tech leads, engineering managers, sprint planners using Jira Software Cloud  
**Hackathon Deadline:** 8 days  
**Bonus Tracks:** Rovo Agent (AI-driven risk insights & actions)  
**Installation Target:** `abdulsdevworkspace.atlassian.net`

**What It Does:**  
Adds a dedicated Jira project page that surfaces "at-risk" sprint work (blocked, idle, unassigned, stale-in-status issues) with one-click remediation actions (nudge, reassign, transition). Includes a Rovo agent that answers risk questions and automates mitigation.

**Why It Wins:**
- Solves a real pain point: sprint predictability requires constant vigilance; Pit Wall centralizes risk visibility.
- Tight scope: single project page + simple agent = shippable in 8 days.
- High impact: any tech lead managing 5+ people across 2+ projects will use this daily.
- Rovo bonus-eligible: demonstrates AI agent decision-making in workflow automation.

---

## 2. Product Architecture

### 2.1 Core Modules (manifest.yml)

```yaml
modules:
  jira:projectPage:
    - key: pit-wall-project-page
      function: pit-wall-handler
      title: "Pit Wall"
      description: "Real-time sprint risk dashboard with quick actions"
      
  rovo:agent:
    - key: pit-wall-risk-agent
      function: rovo-agent-handler
      title: "Pit Wall Risk Agent"
      description: "Asks about sprint risks and executes mitigation actions"
      
  rovo:action:
    - key: action-summarize-risks
      function: action-summarize-risks
      title: "Summarize Sprint Risks"
      description: "Generate a brief risk summary for the current sprint"
      inputs:
        - name: projectKey
          type: string
          required: true
        - name: maxResults
          type: number
          default: 5
          
    - key: action-nudge-blockers
      function: action-nudge-blockers
      title: "Nudge Top Blockers"
      description: "Comment on top N blocked issues to escalate"
      inputs:
        - name: projectKey
          type: string
          required: true
        - name: count
          type: number
          default: 3
        - name: template
          type: string
          required: false
          
    - key: action-rebalance-assignments
      function: action-rebalance-assignments
      title: "Suggest Assignment Rebalance"
      description: "Identify overloaded assignees and suggest transfers"
      inputs:
        - name: projectKey
          type: string
          required: true
```

### 2.2 Data Model & Risk Computation

**Risk Classification Engine:**

```typescript
// Risk reasons (chips displayed in UI)
type RiskReason = 'blocked' | 'idle' | 'unassigned' | 'stale-in-status' | 'no-assignee-change';

interface RiskMetrics {
  riskReasons: RiskReason[];
  riskScore: number; // 0-100 (computed from thresholds)
  lastUpdated?: string;
  idleDays?: number;
  timeInStatus?: number; // seconds
}

interface PitWallIssue {
  key: string;
  summary: string;
  assignee?: { displayName: string; accountId: string };
  status: string;
  priority: string;
  created: string;
  updated: string;
  isBlocked: boolean; // via Blocked flag or "Blocked" status
  risk: RiskMetrics;
}
```

**Risk Rules (Thresholds):**

| Rule | Default Threshold | Definition |
|------|-------------------|-----------|
| **Idle** | 3 days | No updates (comments, status changes, field edits) in X days |
| **Stale in Status** | 5 days | Same status for X days without comment/activity |
| **Blocked** | Any | Issue has "Blocked" flag OR status = "Blocked" |
| **Unassigned** | Any | Assignee field is empty |

### 2.3 Backend Function Layers

**Layer 1: Jira API Queries**
```typescript
// Fetch sprint issues with all needed fields
async function fetchSprintIssues(projectKey: string, sprintId: string): Promise<Issue[]>

// Fetch linked issues (blockers, dependencies)
async function fetchBlockerContext(issueKey: string): Promise<BlockerIssue[]>

// Fetch custom fields (Blocked flag, etc.)
async function enrichIssueMetadata(issue: Issue): Promise<EnrichedIssue>
```

**Layer 2: Risk Computation**
```typescript
// Pure function: compute risk reasons given an issue + thresholds
function computeRisk(
  issue: EnrichedIssue,
  thresholds: RiskThresholds
): RiskMetrics

// Classify issues into risk buckets
function classifyRisks(
  issues: PitWallIssue[]
): { blocked: PitWallIssue[]; idle: PitWallIssue[]; unassigned: PitWallIssue[]; ... }
```

**Layer 3: Actions (Forge Functions)**
```typescript
// Quick action: post comment
async function actionAddComment(
  issueKey: string,
  comment: string,
  userId: string
): Promise<{ success: boolean; commentId: string }>

// Quick action: reassign
async function actionReassignIssue(
  issueKey: string,
  newAssigneeId: string,
  userId: string
): Promise<{ success: boolean; newAssignee: string }>

// Quick action: transition
async function actionTransitionIssue(
  issueKey: string,
  transitionId: string,
  userId: string
): Promise<{ success: boolean; newStatus: string }>
```

**Layer 4: Rovo Actions**
```typescript
// Rovo action: summarize risks
async function actionSummarizeRisks(inputs: {
  projectKey: string;
  maxResults: number;
}): Promise<{ summary: string; issues: PitWallIssue[] }>

// Rovo action: nudge top blockers
async function actionNudgeBlockers(inputs: {
  projectKey: string;
  count: number;
  template?: string;
}): Promise<{ nudgedCount: number; results: AuditLogEntry[] }>

// Rovo action: suggest rebalancing
async function actionRebalanceAssignments(inputs: {
  projectKey: string;
}): Promise<{ suggestions: { overloaded: string; suggestion: string }[] }>
```

---

## 3. UI/UX Specification

### 3.1 Pit Wall Page (Main View)

**Layout:**
```
┌─────────────────────────────────────────────────────────┐
│  Pit Wall                                [Rules] [⚙️]    │
├─────────────────────────────────────────────────────────┤
│  Project: [Dropdown]  Sprint: [Dropdown]  [Filters ▼]   │
├─────────────────────────────────────────────────────────┤
│  ⚠️  5 RISKS | 🔴 2 Critical | 🟡 3 High                 │
├─────────────────────────────────────────────────────────┤
│                                                           │
│  🔴 BLOCKED (2)                                          │
│  ┌─────────────────────────────────────────────────────┐│
│  │ PRJ-123  Fix payment flow (Blocked)                 ││
│  │ Assignee: Alice | Status: In Progress              ││
│  │ Blocked by: PRJ-456, PRJ-789                        ││
│  │ [Nudge] [Reassign] [Change Status]                 ││
│  └─────────────────────────────────────────────────────┘│
│  │ PRJ-456  Auth service down (Blocked)               ││
│  │ Assignee: Bob | Status: In Progress | 12 days old ││
│  │ [Nudge] [Reassign] [Change Status]                 ││
│  └─────────────────────────────────────────────────────┘│
│                                                           │
│  🟡 IDLE (2)                                             │
│  ┌─────────────────────────────────────────────────────┐│
│  │ PRJ-234  Refactor tests (No update: 4 days)        ││
│  │ Assignee: Charlie | Status: In Review              ││
│  │ [Nudge] [Reassign] [Change Status]                 ││
│  └─────────────────────────────────────────────────────┘│
│  │ PRJ-567  API docs (No update: 3 days)              ││
│  │ Assignee: Diana | Status: To Do                    ││
│  │ [Nudge] [Reassign] [Change Status]                 ││
│  └─────────────────────────────────────────────────────┘│
│                                                           │
│  ⚪ UNASSIGNED (1)                                       │
│  ┌─────────────────────────────────────────────────────┐│
│  │ PRJ-890  Setup staging env (No assignee)           ││
│  │ Status: To Do                                       ││
│  │ [Nudge] [Assign] [Change Status]                   ││
│  └─────────────────────────────────────────────────────┘│
│                                                           │
└─────────────────────────────────────────────────────────┘
```

**Components:**

1. **Header Bar**
   - Title: "Pit Wall"
   - Right-aligned: [Rules], [Settings] buttons

2. **Controls Row**
   - Project Picker (auto-detect from project page context)
   - Sprint Picker (defaults to active sprint)
   - Filters: [All Risks] / [Blocked] / [Idle] / [Unassigned] / [Stale]
   - Refresh button

3. **Risk Summary (Metric Cards)**
   - Total Risk Count
   - Critical Count (red)
   - High Count (orange)
   - Medium Count (yellow)

4. **Risk Sections (Grouped by Risk Reason)**
   - Each section is collapsible
   - Card per issue with:
     - Issue key (linked to Jira)
     - Summary
     - Assignee avatar + name (or "Unassigned")
     - Status badge
     - Time-in-status or idle-days (e.g., "4 days idle")
     - Blocker list (if blocked)
     - Action buttons: [Nudge], [Reassign], [Transition]

5. **Empty State**
   - If no risks: "🎉 Sprint is on track! No risks detected."
   - Encourage user to check settings/thresholds if needed

### 3.2 Rules/Settings Subpage

**What:** Configure thresholds + nudge templates per project.

```
┌─────────────────────────────────────────────────────┐
│  Rules & Settings                        [← Back]   │
├─────────────────────────────────────────────────────┤
│  Idle Threshold (days):       [3]                   │
│  Stale-in-Status (days):      [5]                   │
│  Include Blocked:             [✓]                   │
│  Include Unassigned:          [✓]                   │
│                                                     │
│  Nudge Template:                                    │
│  ┌─────────────────────────────────────────────────┐│
│  │ Hey team, just checking in on this.             ││
│  │ Any blockers or needs from our side?            ││
│  └─────────────────────────────────────────────────┘│
│                                                     │
│  [Save Changes]                                     │
└─────────────────────────────────────────────────────┘
```

### 3.3 Quick Action Modals

**Reassign Modal:**
```
┌────────────────────────────────┐
│ Reassign PRJ-123               │
├────────────────────────────────┤
│ New Assignee:                  │
│ ┌─ Top 3 Suggestions ─┐        │
│ │ [] Alice (4 items)  │        │
│ │ [] Bob (2 items)    │        │
│ │ [] Charlie (6 items)│        │
│ └─────────────────────┘        │
│ Or search: [________]          │
│                                │
│ [Cancel]  [Confirm]            │
└────────────────────────────────┘
```

**Nudge Modal:**
```
┌────────────────────────────────┐
│ Add Comment to PRJ-123         │
├────────────────────────────────┤
│ Message:                       │
│ ┌─────────────────────────────┐│
│ │ [Use template] [Clear]      ││
│ │ ┌─────────────────────────┐ ││
│ │ │ Hey team, just checking │ ││
│ │ │ in on this. Any ...     │ ││
│ │ └─────────────────────────┘ ││
│ └─────────────────────────────┘│
│ [Cancel]  [Post]               │
└────────────────────────────────┘
```

---

## 4. Rovo Agent Specification

### 4.1 Agent Interface

**Agent Name:** Pit Wall Risk Agent  
**Trigger:** Available in Rovo chat within Jira  
**Predefined Actions (Rovo calls these):**

1. **Summarize Sprint Risks**
   - Input: Project Key, Max Results (default 5)
   - Output: Structured risk summary (top N issues, one-liner each, risk reason)
   - Example output:
     ```
     Top 5 risks in PRJ:
     1. PRJ-123 (Blocked): Fix payment flow – blocked by PRJ-456, PRJ-789
     2. PRJ-456 (Blocked): Auth service down – 12 days blocked
     3. PRJ-234 (Idle): Refactor tests – no updates for 4 days
     4. PRJ-567 (Idle): API docs – no updates for 3 days
     5. PRJ-890 (Unassigned): Setup staging env – no assignee
     ```

2. **Nudge Top Blockers**
   - Input: Project Key, Count (default 3), Optional Template
   - Output: List of issues nudged, comments posted
   - Effect: Posts a templated comment on top N blocked issues
   - Example:
     ```
     ✓ Posted comment on PRJ-123
     ✓ Posted comment on PRJ-456
     Note: Bob is blocked on PRJ-456; consider escalating to team lead.
     ```

3. **Rebalance Assignments (Suggestion)**
   - Input: Project Key
   - Output: List of overloaded assignees + suggested transfers
   - Example:
     ```
     Overloaded:
     - Alice: 8 items (4 in progress, 3 blocked waiting on her)
       → Suggest moving PRJ-234, PRJ-345 to Charlie
     - Bob: 6 items (3 stuck, blocked on auth service)
       → Suggest pairing with Charlie on PRJ-456
     ```

### 4.2 Rovo Action Handlers (Forge Functions)

Each action is a Forge function that:
1. **Validates input** (projectKey exists, count > 0, etc.)
2. **Queries Jira** (fetch sprint, compute risks)
3. **Executes changes** (post comments, transitions, etc.)
4. **Returns structured result** with user-facing message

Example handler signature:
```typescript
async function actionSummarizeRisks(
  inputs: { projectKey: string; maxResults: number }
): Promise<{
  success: boolean;
  summary: string;
  issues: Array<{
    key: string;
    summary: string;
    riskReason: string;
  }>;
}>
```

---

## 5. Implementation Roadmap (8 Days)

### Day 1: Discovery & Scaffolding
- [ ] Finalize risk rules (confirm idle=3d, stale=5d, etc.)
- [ ] Define Jira fields needed: Blocked flag, Assignee, Status, Created, Updated
- [ ] Set up Forge app scaffold: `forge create` → select "jira-project-page"
- [ ] Create `manifest.yml` with module structure
- [ ] Lock demo dataset (sample sprint with 5-10 deliberately risky issues)

### Day 2: Jira API Layer
- [ ] Implement `fetchSprintIssues()`: JQL query for active sprint + all fields
- [ ] Implement `enrichIssueMetadata()`: fetch Blocked flag, custom fields
- [ ] Add permissions/scope checks (read issues, read projects, read sprints)
- [ ] Create unit tests for API calls (mock Jira responses)
- [ ] Verify queries work against your dev instance

### Day 3: Risk Engine & UI Skeleton
- [ ] Implement `computeRisk()` pure function + unit tests
- [ ] Implement `classifyRisks()` bucketing function + unit tests
- [ ] Create Pit Wall UI skeleton (React or native UI)
- [ ] Build controls row (project picker, sprint picker, filters)
- [ ] Add empty state handling

### Day 4: Risk Display & Quick Actions
- [ ] Render risk cards with all data (issue key, assignee, status, idle/stale badges)
- [ ] Implement "Nudge" action (modal + comment posting)
- [ ] Implement "Reassign" action (modal + assignee change)
- [ ] Implement "Transition" action (status change with validation)
- [ ] Add audit trail logging (log every action)
- [ ] Test all three actions end-to-end

### Day 5: Rules/Settings Subpage
- [ ] Create Rules page with threshold inputs
- [ ] Add nudge template editor
- [ ] Store settings in Forge KV storage (project-scoped)
- [ ] Pass thresholds to risk computation on each fetch
- [ ] Add "Save" flow with confirmation

### Day 6: Rovo Agent & Actions
- [ ] Add `rovo:agent` + 3 `rovo:action` modules to manifest
- [ ] Implement `actionSummarizeRisks()` handler
- [ ] Implement `actionNudgeBlockers()` handler
- [ ] Implement `actionRebalanceAssignments()` handler
- [ ] Test agent invocation + action execution in Jira
- [ ] Verify agent can call Jira APIs and post results back

### Day 7: Polish & Performance
- [ ] Add loading states + spinners to all async operations
- [ ] Implement TTL caching on risk computation (60s) to avoid repeated Jira calls
- [ ] Audit permissions: ensure user has permission to post comments, reassign, etc.
- [ ] Add error boundaries + clear error messages
- [ ] Test on multiple browsers/devices (responsive design)
- [ ] Verify app works on your dev instance

### Day 8: Demo & Submission
- [ ] Record 4-minute demo video:
     - Show Pit Wall dashboard with sample risky sprint
     - Perform one quick action (nudge)
     - Ask Rovo agent a question + see it execute action
     - Show result (comment posted, etc.)
- [ ] Deploy app to production: `forge deploy`
- [ ] Generate install/share link via Forge CLI
- [ ] Fill Devpost submission form:
     - App ID
     - Install link
     - Video URL
     - Category: "Apps for Software Teams"
     - Bonus: "Best Rovo Apps"
     - Description: highlight sprint predictability + AI-driven decisions

---

## 6. AI-Assisted Development Workflow

Use Claude Code / Cursor / Antigravity IDE with these **strict prompts** to generate production-grade code:

### Prompt 1: Manifest & Project Structure
```
You are helping build a Forge app called "Pit Wall". 
Generate a complete manifest.yml with:
- One jira:projectPage module (key: pit-wall-project-page)
- One rovo:agent module (key: pit-wall-risk-agent)
- Three rovo:action modules:
  - action-summarize-risks
  - action-nudge-blockers
  - action-rebalance-assignments
Each action should have typed inputs defined in the manifest.

Also generate the folder structure:
  /src
    /handlers
      /projectPage.ts
      /rovo/
        /summarizeRisks.ts
        /nudgeBlockers.ts
        /rebalanceAssignments.ts
    /lib
      /jiraApi.ts
      /riskEngine.ts
      /types.ts
    /ui
      /PitWallPage.tsx
      /RulesPage.tsx
```

### Prompt 2: Risk Engine (Pure Functions + Tests)
```
Generate a risk computation engine with unit tests.

Inputs:
- Issue type: { key, summary, assignee?, status, created, updated, isBlocked }
- Thresholds: { idleDays: 3, staleDays: 5 }

Requirements:
- computeRisk(issue, thresholds) → RiskMetrics (with riskReasons array, riskScore 0-100)
- classifyRisks(issues) → { blocked, idle, unassigned, stale, clean }
- Both functions are pure (no side effects)
- Include unit tests for:
  - Issue blocked by flag
  - Issue idle for 4 days (above threshold)
  - Issue idle for 2 days (below threshold)
  - Unassigned issue
  - Stale-in-status issue
  - Issue with multiple risk reasons

Export all functions + types from riskEngine.ts
```

### Prompt 3: Jira API Layer
```
Generate Forge functions to query Jira Cloud REST API.

Requirements:
- fetchSprintIssues(projectKey: string, sprintId?: string): Promise<Issue[]>
  → JQL: project = KEY AND sprint = SPRINTID AND type in (Story, Bug, Task)
  → Fields: key, summary, assignee, status, created, updated, customfield_10019 (Blocked flag)
- enrichIssueMetadata(issueKey): Promise<EnrichedIssue>
  → Get linked issues (blockers), priority, labels
- getProjectSprints(projectKey): Promise<Sprint[]>
  → Get active + recent closed sprints for dropdown

Include:
- Error handling (404, 403, rate limits)
- Logging for debugging
- Type definitions for Issue, Sprint, EnrichedIssue
- No hardcoded field IDs (use field name mapping if possible)

Generate unit tests that mock api.asUser().requestJira()
```

### Prompt 4: Quick Actions (Comment, Reassign, Transition)
```
Generate Forge functions for quick actions.

Functions:
1. actionAddComment(issueKey, comment, userId) → { success, commentId }
   - POST /rest/api/3/issues/{issueKey}/comments
   - Return comment ID for audit log
   
2. actionReassignIssue(issueKey, newAssigneeId, userId) → { success, newAssignee }
   - PUT /rest/api/3/issues/{issueKey} with { assignee: { id: newAssigneeId } }
   - Return new assignee name for audit log
   
3. actionTransitionIssue(issueKey, transitionId, userId) → { success, newStatus }
   - POST /rest/api/3/issues/{issueKey}/transitions with { transition: { id: transitionId } }
   - Validate transition exists before posting
   - Return new status for audit log

Each function must:
- Log the action (issueKey, action type, userId, timestamp) to audit trail
- Handle permission errors gracefully (return error message for user)
- Return structured { success: boolean; result: T; error?: string }

Include unit tests with mocked Jira API responses.
```

### Prompt 5: Rovo Agent Handlers
```
Generate three Rovo action handlers for Forge.

1. actionSummarizeRisks(inputs: { projectKey: string; maxResults: number })
   - Fetch sprint issues via fetchSprintIssues
   - Compute risks via classifyRisks
   - Return top N risky issues with one-liner summary
   - Output format: { success: boolean; summary: string; issues: Array<{key, summary, riskReason}> }

2. actionNudgeBlockers(inputs: { projectKey: string; count: number; template?: string })
   - Fetch blocked issues
   - For each, post a comment using the template or default message
   - Return list of issues commented on
   - Output format: { success: boolean; nudgedCount: number; issues: string[] }

3. actionRebalanceAssignments(inputs: { projectKey: string })
   - Fetch all sprint issues grouped by assignee
   - Count items per assignee + blocked/idle items per assignee
   - Identify overloaded (>5 items or >2 blocked)
   - Suggest reassignments to underloaded assignees
   - Return suggestions (no actual changes)
   - Output format: { success: boolean; suggestions: Array<{ from: string; to: string; reason: string }> }

Each handler must:
- Call fetchSprintIssues and compute risks internally
- Return strongly typed result matching Rovo action output schema
- Include error handling for invalid projectKey

Generate with TypeScript types + JSDoc comments.
```

### Prompt 6: Pit Wall UI (React Component)
```
Generate a React component for the Pit Wall project page.

Requirements:
- State: projectKey, sprintId, risks (computed), filters (blocked/idle/unassigned/all)
- Effects: fetch sprint issues on mount + when projectKey changes
- Handlers:
  - onFilter(filterType) → update displayed issues
  - onNudge(issueKey) → open modal, post comment
  - onReassign(issueKey) → open modal, post change
  - onTransition(issueKey) → show valid transitions, post change
- UI structure:
  - Header: "Pit Wall" + [Rules], [Settings] buttons
  - Controls: Project picker, Sprint picker, Filter buttons
  - Summary cards: Total, Critical, High counts
  - Risk sections: Blocked, Idle, Unassigned, Stale (collapsible)
  - Issue cards: key, summary, assignee, status, risk badges, action buttons

Use Atlassian Design System components (Button, Modal, Badge, etc.) if available,
otherwise use semantic HTML + Tailwind/custom CSS.

Include:
- Loading skeleton while fetching
- Empty state ("No risks detected")
- Error boundary
- Responsive design (mobile-friendly)

Generate TypeScript with prop types + JSDoc.
```

### Prompt 7: Settings/Rules Subpage
```
Generate a React component for Pit Wall Settings/Rules.

Inputs:
- thresholds: { idleDays: number; staleDays: number; ... }
- nudgeTemplate: string
- onSave(newThresholds, newTemplate)

UI:
- Number inputs for idle/stale thresholds
- Textarea for nudge template
- Checkboxes: include Blocked, include Unassigned, etc.
- [Save Changes] button
- Confirmation message on success

Requirements:
- Validate thresholds (> 0)
- Trim/sanitize template text
- Show loading state during save
- Return to Pit Wall page on cancel

Generate TypeScript component with JSDoc.
```

### Execution Pattern:
1. **Generate** one function/component per prompt.
2. **Review** generated code for:
   - Correct Forge API usage (api.asUser().requestJira())
   - Proper error handling
   - Type safety (no `any`)
   - Test coverage (unit tests included)
3. **Ask follow-up** if needed: "Add caching to fetchSprintIssues using Forge KV storage with 60s TTL."
4. **Integrate** into project structure once reviewed.

---

## 7. Testing Strategy

### 7.1 Unit Tests (Run Locally)
- Risk engine: all classification rules + edge cases
- Jira API mocks: test query building + response parsing
- Action handlers: test with mocked API responses + various permission scenarios

### 7.2 Integration Tests (On Dev Instance)
- Create a test sprint with sample issues
- Run Pit Wall page + verify risk classification
- Perform each quick action + verify changes in Jira
- Test Rovo agent + action invocation

### 7.3 E2E Demo (Day 8)
- Record video showing:
  1. Pit Wall dashboard on your dev instance
  2. One quick action (nudge comment)
  3. Rovo agent question + response
  4. Result verification in Jira

---

## 8. Submission Checklist

- [ ] Forge app deployed + app ID obtained
- [ ] Install link generated via `forge install` + copied to clipboard
- [ ] Demo video recorded (<5 min) showing:
     - Pit Wall page with sample risks
     - One quick action executed
     - Rovo agent used + action results
- [ ] Video uploaded to YouTube/Vimeo (public link)
- [ ] Devpost submission filled:
     - **Project Title:** Pit Wall
     - **Category:** Apps for Software Teams
     - **Bonus Tracks:** Best Rovo Apps
     - **Description:** 
       ```
       Pit Wall is an F1-inspired Jira risk dashboard that helps tech leads 
       see what might derail the sprint at a glance: blocked work, idle issues, 
       unassigned tasks. One click to nudge or reassign. Includes a Rovo agent 
       that answers risk questions and executes mitigation.
       
       Key features:
       - Real-time risk visualization (blocked, idle, unassigned, stale-in-status)
       - One-click remediation (nudge comments, reassign, transition issues)
       - Rovo agent for sprint risk queries + automated suggestions
       - Configurable thresholds + nudge templates per project
       
       Built with Atlassian Forge on Jira Cloud.
       ```
     - **Forge App ID:** [from Developer Console]
     - **Install Link:** [generated link]
     - **Video URL:** [YouTube/Vimeo link]
- [ ] Double-check install link works (test on fresh Jira project)
- [ ] Submit before deadline (Dec 22, 2025)

---

## 9. Appendix: Key References

- [Forge Project Page Modules](https://developer.atlassian.com/platform/forge/manifest-reference/modules/jira-project-page/)
- [Forge Rovo Modules](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-index/)
- [Jira Cloud REST API v3](https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/)
- [Forge Jira API (TypeScript SDK)](https://developer.atlassian.com/platform/forge/apis/jira/)
- [Forge KV Storage](https://developer.atlassian.com/platform/forge/runtime-reference/kv-storage/)

---

**Document Version:** 1.0  
**Last Updated:** Dec 14, 2025  
**Status:** Ready for implementation
