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

/** Minimal ambient types for Bun.spawn / Bun.sleep used by
 * scripts/test-admin-auth.ts (plain `bun` runs). */
declare module "bun" {
  export interface Subprocess {
    kill(): void;
  }
  export function spawn(
    cmd: string[],
    opts?: {
      cwd?: string;
      env?: Record<string, string | undefined>;
      stdout?: "ignore" | "inherit" | "pipe";
      stderr?: "ignore" | "inherit" | "pipe";
    },
  ): Subprocess;
}

declare namespace Bun {
  function sleep(ms: number): Promise<void>;
}
