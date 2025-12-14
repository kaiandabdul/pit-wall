/**
 * Pit Wall - Main Entry Point
 *
 * This file exports all Forge function handlers for the manifest.yml.
 * Each handler corresponds to a function definition in the manifest.
 */

// Export the main resolver handler for the project page UI
export { handler } from './resolvers';

// Export Rovo action handlers
// Note: These are imported from TypeScript files which will be transpiled by Forge
export { summarizeRisksHandler } from './handlers/rovo/summarizeRisks';
export { nudgeBlockersHandler } from './handlers/rovo/nudgeBlockers';
export { rebalanceAssignmentsHandler } from './handlers/rovo/rebalanceAssignments';
