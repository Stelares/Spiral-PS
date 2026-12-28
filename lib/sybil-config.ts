import { z } from "zod";

/**
 * Anti-Sybil parameters — single typed source, read from the environment.
 *
 * Detection and scoring code must not hard-code production thresholds.
 * Unset variables fall back to the development defaults below so local
 * runs and unit tests keep today's behaviour. Production should set
 * every variable to operator-chosen values: the development defaults
 * remain in git history and are therefore public.
 *
 * Invalid values fail closed (throw). Empty / unset values use the
 * fallback. A production process that is still on fallbacks logs one
 * warning and continues, so a missing override cannot silently look
 * like a configured deployment.
 */

export const SYBIL_CONFIG_ENV = {
  clusterFlagMin: "SPIRALID_SYBIL_CLUSTER_FLAG_MIN",
  clusterMediumMin: "SPIRALID_SYBIL_CLUSTER_MEDIUM_MIN",
  clusterHighMin: "SPIRALID_SYBIL_CLUSTER_HIGH_MIN",
  clusterAdjustMedium: "SPIRALID_SYBIL_CLUSTER_ADJUST_MEDIUM",
  clusterAdjustHigh: "SPIRALID_SYBIL_CLUSTER_ADJUST_HIGH",
  noNativeBalancePenalty: "SPIRALID_SYBIL_NO_BALANCE_PENALTY",
  unknownAgeCap: "SPIRALID_SYBIL_UNKNOWN_AGE_CAP",
  lowCostThreshold: "SPIRALID_SYBIL_LOW_COST_THRESHOLD",
  weightReputation: "SPIRALID_SYBIL_WEIGHT_REPUTATION",
  weightTrust: "SPIRALID_SYBIL_WEIGHT_TRUST",
  weightSybil: "SPIRALID_SYBIL_WEIGHT_SYBIL",
  ageEstablishedDays: "SPIRALID_SYBIL_AGE_ESTABLISHED_DAYS",
  ageMatureDays: "SPIRALID_SYBIL_AGE_MATURE_DAYS",
  ageVeteranDays: "SPIRALID_SYBIL_AGE_VETERAN_DAYS",
  ageEstablishedPoints: "SPIRALID_SYBIL_AGE_ESTABLISHED_POINTS",
  ageMaturePoints: "SPIRALID_SYBIL_AGE_MATURE_POINTS",
  ageVeteranPoints: "SPIRALID_SYBIL_AGE_VETERAN_POINTS",
  spikeMinDormantDays: "SPIRALID_SYBIL_SPIKE_MIN_DORMANT_DAYS",
  spikeMinRecentTx: "SPIRALID_SYBIL_SPIKE_MIN_RECENT_TX",
  spikeWindowDays: "SPIRALID_SYBIL_SPIKE_WINDOW_DAYS",
  gasMinTxPerPeriod: "SPIRALID_SYBIL_GAS_MIN_TX",
  gasMinRatio: "SPIRALID_SYBIL_GAS_MIN_RATIO",
  bridgeMinTx: "SPIRALID_SYBIL_BRIDGE_MIN_TX",
  bridgeMinShare: "SPIRALID_SYBIL_BRIDGE_MIN_SHARE",
  decayGraceDays: "SPIRALID_SYBIL_DECAY_GRACE_DAYS",
  decayPerDay: "SPIRALID_SYBIL_DECAY_PER_DAY",
  decayFloor: "SPIRALID_SYBIL_DECAY_FLOOR",
} as const;

export type SybilConfigEnvName = (typeof SYBIL_CONFIG_ENV)[keyof typeof SYBIL_CONFIG_ENV];

/**
 * Development / test fallbacks. These match the values that shipped
 * before this module existed. They are not production secrets, but
 * production must override them because they are public in git history.
 */
export const SYBIL_CONFIG_DEFAULTS = {
  clusterFlagMin: 3,
  clusterMediumMin: 5,
  clusterHighMin: 10,
  clusterAdjustMedium: 4,
  clusterAdjustHigh: 8,
  noNativeBalancePenalty: 10,
  unknownAgeCap: 85,
  lowCostThreshold: 60,
  weightReputation: 0.4,
  weightTrust: 0.3,
  weightSybil: 0.3,
  ageEstablishedDays: 30,
  ageMatureDays: 180,
  ageVeteranDays: 365,
  ageEstablishedPoints: 5,
  ageMaturePoints: 10,
  ageVeteranPoints: 15,
  spikeMinDormantDays: 180,
  spikeMinRecentTx: 5,
  spikeWindowDays: 30,
  gasMinTxPerPeriod: 5,
  gasMinRatio: 3,
  bridgeMinTx: 5,
  bridgeMinShare: 0.8,
  decayGraceDays: 30,
  decayPerDay: 0.002,
  decayFloor: 0.5,
} as const;

export type SybilConfig = {
  clusterFlagMin: number;
  clusterMediumMin: number;
  clusterHighMin: number;
  clusterAdjustMedium: number;
  clusterAdjustHigh: number;
  noNativeBalancePenalty: number;
  unknownAgeCap: number;
  lowCostThreshold: number;
  weightReputation: number;
  weightTrust: number;
  weightSybil: number;
  ageEstablishedDays: number;
  ageMatureDays: number;
  ageVeteranDays: number;
  ageEstablishedPoints: number;
  ageMaturePoints: number;
  ageVeteranPoints: number;
  spikeMinDormantDays: number;
  spikeMinRecentTx: number;
  spikeWindowDays: number;
  gasMinTxPerPeriod: number;
  gasMinRatio: number;
  bridgeMinTx: number;
  bridgeMinShare: number;
  decayGraceDays: number;
  decayPerDay: number;
  decayFloor: number;
  /** True when every Sybil env var was unset and fallbacks were used. */
  usingDefaults: boolean;
  /** Env names that were unset (fallbacks applied). */
  defaultedKeys: SybilConfigEnvName[];
};

const intField = z.number().int();
const finiteField = z.number().finite();

const sybilConfigSchema = z
  .object({
    clusterFlagMin: intField.min(2).max(10_000),
    clusterMediumMin: intField.min(2).max(10_000),
    clusterHighMin: intField.min(2).max(10_000),
    clusterAdjustMedium: finiteField.min(0).max(100),
    clusterAdjustHigh: finiteField.min(0).max(100),
    noNativeBalancePenalty: finiteField.min(0).max(100),
    unknownAgeCap: finiteField.min(0).max(100),
    lowCostThreshold: finiteField.min(0).max(100),
    weightReputation: finiteField.min(0).max(1),
    weightTrust: finiteField.min(0).max(1),
    weightSybil: finiteField.min(0).max(1),
    ageEstablishedDays: intField.min(1).max(36_500),
    ageMatureDays: intField.min(1).max(36_500),
    ageVeteranDays: intField.min(1).max(36_500),
    ageEstablishedPoints: finiteField.min(0).max(100),
    ageMaturePoints: finiteField.min(0).max(100),
    ageVeteranPoints: finiteField.min(0).max(100),
    spikeMinDormantDays: intField.min(1).max(36_500),
    spikeMinRecentTx: intField.min(1).max(1_000_000),
    spikeWindowDays: intField.min(1).max(36_500),
    gasMinTxPerPeriod: intField.min(1).max(1_000_000),
    gasMinRatio: finiteField.min(1).max(1_000),
    bridgeMinTx: intField.min(1).max(1_000_000),
    bridgeMinShare: finiteField.min(0).max(1),
    decayGraceDays: intField.min(0).max(36_500),
    decayPerDay: finiteField.min(0).max(1),
    decayFloor: finiteField.min(0).max(1),
  })
  .superRefine((value, ctx) => {
    if (!(value.clusterFlagMin < value.clusterMediumMin && value.clusterMediumMin < value.clusterHighMin)) {
      ctx.addIssue({
        code: "custom",
        message:
          "cluster size bands must satisfy FLAG_MIN < MEDIUM_MIN < HIGH_MIN",
      });
    }
    if (value.clusterAdjustHigh < value.clusterAdjustMedium) {
      ctx.addIssue({
        code: "custom",
        message: "HIGH cluster adjustment must be >= MEDIUM cluster adjustment",
      });
    }
    const weightSum = value.weightReputation + value.weightTrust + value.weightSybil;
    if (Math.abs(weightSum - 1) > 1e-9) {
      ctx.addIssue({
        code: "custom",
        message: "TRUST engine weights must sum to 1",
      });
    }
    if (!(value.ageEstablishedDays < value.ageMatureDays && value.ageMatureDays < value.ageVeteranDays)) {
      ctx.addIssue({
        code: "custom",
        message: "wallet-age day bands must satisfy ESTABLISHED < MATURE < VETERAN",
      });
    }
  });

export type SybilConfigEnv = Record<string, string | undefined>;

function readRaw(env: SybilConfigEnv, name: string): string | undefined {
  const value = env[name];
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed;
}

function parseNumber(name: string, raw: string, integer: boolean): number {
  const pattern = integer ? /^-?\d+$/ : /^-?(?:\d+|\d*\.\d+)$/;
  if (!pattern.test(raw)) {
    throw new Error(`${name} must be a ${integer ? "integer" : "finite number"} (got ${JSON.stringify(raw)})`);
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`${name} must be a finite number (got ${JSON.stringify(raw)})`);
  }
  return parsed;
}

const INTEGER_KEYS = new Set<keyof typeof SYBIL_CONFIG_DEFAULTS>([
  "clusterFlagMin",
  "clusterMediumMin",
  "clusterHighMin",
  "ageEstablishedDays",
  "ageMatureDays",
  "ageVeteranDays",
  "spikeMinDormantDays",
  "spikeMinRecentTx",
  "spikeWindowDays",
  "gasMinTxPerPeriod",
  "bridgeMinTx",
  "decayGraceDays",
]);

let warnedProductionDefaults = false;

function warnIfProductionDefaults(defaultedKeys: SybilConfigEnvName[], env: SybilConfigEnv): void {
  if (env.NODE_ENV !== "production") return;
  if (defaultedKeys.length === 0) return;
  if (warnedProductionDefaults) return;
  warnedProductionDefaults = true;
  console.warn(
    `[sybil-config] production is using development fallback defaults for ${defaultedKeys.length} anti-Sybil parameter(s). ` +
      `Set the SPIRALID_SYBIL_* environment variables to private operator values. ` +
      `Unset: ${defaultedKeys.join(", ")}`,
  );
}

/** Reset the one-shot production warning. Tests only. */
export function resetSybilConfigWarningForTests(): void {
  warnedProductionDefaults = false;
}

/**
 * Load and validate anti-Sybil parameters from `env` (defaults to
 * `process.env`). Call at use time so tests can override variables.
 */
export function loadSybilConfig(env: SybilConfigEnv = process.env): SybilConfig {
  const defaultedKeys: SybilConfigEnvName[] = [];
  const assembled: Record<string, number> = {};

  for (const key of Object.keys(SYBIL_CONFIG_DEFAULTS) as Array<keyof typeof SYBIL_CONFIG_DEFAULTS>) {
    const envName = SYBIL_CONFIG_ENV[key];
    const raw = readRaw(env, envName);
    if (raw === undefined) {
      assembled[key] = SYBIL_CONFIG_DEFAULTS[key];
      defaultedKeys.push(envName);
    } else {
      assembled[key] = parseNumber(envName, raw, INTEGER_KEYS.has(key));
    }
  }

  const parsed = sybilConfigSchema.safeParse(assembled);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((issue) => issue.message).join("; ");
    throw new Error(`Invalid anti-Sybil configuration: ${detail}`);
  }

  warnIfProductionDefaults(defaultedKeys, env);

  return {
    ...parsed.data,
    usingDefaults: defaultedKeys.length === Object.keys(SYBIL_CONFIG_ENV).length,
    defaultedKeys,
  };
}

/** Conservative shadow adjustment for a cluster size. Live V1 score is unchanged. */
export function clusterScoreAdjustment(size: number, config: SybilConfig = loadSybilConfig()): number {
  if (size >= config.clusterHighMin) return config.clusterAdjustHigh;
  if (size >= config.clusterMediumMin) return config.clusterAdjustMedium;
  return 0;
}
