# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Pit Wall** is an F1-inspired Jira risk management app built on the Atlassian Forge platform. It provides a dedicated Jira project page that surfaces "at-risk" sprint work (blocked, idle, unassigned, stale-in-status issues) with one-click remediation actions and includes a Rovo agent for AI-driven risk insights.

**Target:** Jira Software Cloud
**Installation:** `abdulsdevworkspace.atlassian.net`
**Runtime:** Node.js 22.x (ARM64)

## Development Commands

### Setup
```bash
npm install
```

### Linting
```bash
npm run lint                    # Lint all files in src/
forge lint                      # Validate manifest.yml syntax
```

### Forge Deployment & Installation
```bash
forge deploy --non-interactive --e development
forge install --non-interactive --site <site-url> --product jira --environment development
forge install --non-interactive --upgrade --site <site-url> --product jira --environment development  # After scope changes
```

### Development with Tunneling
```bash
forge tunnel                    # Proxy invocations locally (hot-reloads code changes)
# If manifest.yml changes: redeploy AND restart tunnel
# If only code changes: tunnel hot-reloads automatically
```

### Debugging
```bash
forge logs -n 50 -e development          # Last 50 log lines
forge logs --since 15m -e development    # Logs from last 15 minutes
forge logs --verbose                     # Detailed logging
```

## Architecture

### Module Structure
The app uses a **Jira Project Page** module with a React-based UI Kit frontend and Forge Resolver backend:

- **Frontend:** `src/frontend/index.jsx` - React component rendered via `@forge/react`
- **Backend:** `src/resolvers/index.js` - Forge Resolver functions invoked from frontend
- **Entry:** `src/index.js` - Exports resolver handler

### Key Architectural Patterns

#### 1. Frontend-Backend Communication
The frontend invokes backend resolvers using `@forge/bridge`:
```javascript
// Frontend
import { invoke } from '@forge/bridge';
const result = await invoke('resolverName', { param: value });

// Backend (resolver)
resolver.define('resolverName', (req) => {
  // req.payload contains { param: value }
  return result;
});
```

#### 2. Jira API Access Strategy
**Prefer frontend API calls** for simplicity:
```javascript
// Frontend using @forge/bridge
import { requestJira } from '@forge/bridge';
const response = await requestJira('/rest/api/3/search', { method: 'POST', body: {...} });
```

Only use backend resolvers when:
- You need `.asApp()` authorization (requires explicit permission checks)
- You need to access Forge storage APIs (Key-Value, SQL, Custom Entities)
- You need to perform privileged operations

#### 3. Data Storage
- **Entity Properties:** Use Jira/Confluence REST APIs directly (no dedicated client API)
- **Forge Storage:** Key-Value, SQL, or Custom Entities accessible only via backend resolvers with `.asApp()`

### Planned Architecture (from spec)

The app will be restructured into these layers:

**Backend Layers:**
```
/src/lib
  /jiraApi.ts          - Jira API queries (fetchSprintIssues, enrichIssueMetadata)
  /riskEngine.ts       - Pure functions (computeRisk, classifyRisks)
  /types.ts            - TypeScript type definitions
/src/handlers
  /projectPage.ts      - Main project page handler
  /actions.ts          - Quick actions (nudge, reassign, transition)
  /rovo/
    /summarizeRisks.ts
    /nudgeBlockers.ts
    /rebalanceAssignments.ts
```

**Frontend:**
```
/src/ui
  /PitWallPage.tsx     - Main dashboard with risk cards
  /RulesPage.tsx       - Settings/threshold configuration
```

**Data Model:**
- **Risk Reasons:** `blocked`, `idle`, `unassigned`, `stale-in-status`
- **Thresholds:** Idle (3 days), Stale-in-Status (5 days) - configurable per project
- **Risk Score:** 0-100 computed from multiple risk factors

## Critical Forge Constraints

### UI Kit Component Restrictions
**ONLY use components from `@forge/react`**. Standard React components (`<div>`, `<span>`, `<strong>`) will break the app.

Available components: Badge, Box, Button, Checkbox, DatePicker, DynamicTable (NOT "Table"), Form, Heading, Icon, Inline, LinkButton, Modal, Select, Stack, Text, Textfield, Toggle, etc.

**Common Mistakes:**
- Using `<Table>` instead of `<DynamicTable>` (will fail to render)
- Importing React components from `react` or third-party packages (will break)
- Using deprecated `@forge/ui` package (will break)

### Forge CLI Best Practices
- **ALWAYS run `pwd`** to get the current directory path before running Forge commands
- **ALWAYS use `--non-interactive` flag** for: `deploy`, `environments`, `install`
- **NEVER use `--non-interactive`** for: `create`, `tunnel`, `logs`
- Run `forge lint` after every `manifest.yml` change
- All commands (except `create`, `version`, `login`) must run from app root directory

### Deployment & Scope Changes
- **Adding scopes/permissions:** MUST redeploy AND reinstall (`install --upgrade`)
- **Code changes only:** Just redeploy (or use tunnel for hot-reload)
- **Manifest changes during tunnel:** Redeploy AND restart tunnel
- **Never use `--no-verify` flag** unless explicitly requested by user

### Security & Authorization
- **Prefer `.asUser()`** when calling product APIs from resolvers (built-in auth checks)
- **If using `.asApp()`:** MUST manually check permissions via product REST APIs
- **Minimize scopes:** Only add what's strictly required

## Code Style Guidelines (from AGENTS.md)

- Write **vanilla, idiomatic JavaScript** (or TypeScript where specified in spec)
- Use **verbose commentary** - assume readers have intermediate JS skills but limited Forge experience
- **Only import from `@forge/react`** for UI components - never from `react` or third-party component libraries
- **Simple solutions preferred** over complex abstractions
- **Seek clarification** on unclear requirements
- **Never use empty templates** - always use one of the official Forge templates

## Development Workflow

### Testing Before Deployment
1. **Lint:** `forge lint` (catches manifest syntax errors)
2. **Deploy to dev:** `forge deploy --non-interactive --e development`
3. **Check logs:** `forge logs --since 5m -e development`
4. **Test on instance:** Verify changes in Jira dev site
5. **Production deploy:** `forge deploy --non-interactive --e production` (only when ready)

### Debugging Errors
1. Check `forge lint` output for manifest issues
2. Use `forge logs --verbose` for detailed error traces
3. Verify all Forge commands run from app root directory
4. Check that UI components are from `@forge/react` only
5. Confirm scopes match API usage (redeploy + reinstall if scopes added)

## Rovo Agent Integration

The app includes three Rovo actions (see `pit-wall-spec.md` for full details):

1. **Summarize Sprint Risks** - Returns top N risky issues with reasons
2. **Nudge Top Blockers** - Posts templated comments on blocked issues
3. **Rebalance Assignments** - Suggests workload redistribution

Rovo actions are Forge functions that receive typed inputs and return structured outputs. They integrate with Jira APIs to query sprint data and execute remediation actions.

## Project Goals (Codegeist 2025)

**Category:** Apps for Software Teams
**Bonus Track:** Best Rovo Apps
**Deadline:** 8 days from project start
**Target Outcome:** Shippable risk dashboard + AI agent in <1 week

Focus on:
- Sprint predictability through centralized risk visibility
- One-click remediation (minimal clicks from detection to action)
- AI-driven decision-making via Rovo agent
- Tight scope for rapid delivery

## Important Files

- [`manifest.yml`](manifest.yml) - Forge module definitions (must stay valid)
- [`pit-wall-spec.md`](pit-wall-spec.md) - Complete product specification with data models, UI designs, API layer designs
- [`AGENTS.md`](AGENTS.md) - Detailed Forge development guidelines (AI agent instructions)
- [`package.json`](package.json) - Dependencies (Forge Bridge, React, Resolver)
