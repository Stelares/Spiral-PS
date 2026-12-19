/**
 * Minimal ambient types for the `bun:test` mock API used by
 * scripts/test-discord.ts (plain `bun` runs, not `bun test`).
 * The module exists at runtime in Bun; tsc just cannot see it
 * because this project has no bun type package. If `bun-types` is
 * ever added, delete this file — the real declarations win.
 */
declare module "bun:test" {
  export const mock: {
    module(path: string, factory: () => Record<string, unknown>): void;
  };
}
