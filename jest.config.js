/**
 * Jest Configuration for Pit Wall
 *
 * Uses ts-jest to enable TypeScript support for testing.
 */
module.exports = {
  // Use ts-jest preset for TypeScript support
  preset: 'ts-jest',

  // Run tests in Node environment (not browser/jsdom)
  testEnvironment: 'node',

  // Look for tests in the src directory
  roots: ['<rootDir>/src'],

  // Match test files with .test.ts extension
  testMatch: ['**/*.test.ts'],

  // File extensions to process
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],

  // Collect coverage from lib files
  collectCoverageFrom: [
    'src/lib/**/*.ts',
    '!src/lib/**/*.test.ts',
  ],

  // Clear mocks between tests
  clearMocks: true,

  // Verbose output for better debugging
  verbose: true,
};
