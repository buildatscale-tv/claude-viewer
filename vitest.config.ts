import path from 'node:path'
import { defineConfig } from 'vitest/config'

// Tests run in node, not jsdom. The two things worth testing here are byte
// level parsing and route round trips, and neither needs a DOM. Adding jsdom
// would only slow the run down and tempt a component test that a browser check
// covers better.
export default defineConfig({
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  test: {
    environment: 'node',
    // Server tests are plain .mjs beside the code they cover, so both halves of
    // the app run under one command.
    include: ['src/**/*.test.ts', 'server/**/*.test.mjs'],
  },
})
