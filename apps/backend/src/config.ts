import { z } from "zod";

/** An env var that is set but empty counts as unset (hosted dashboards often leave blanks). */
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === "" ? undefined : v), s.optional());

const Env = z.object({
  RPC_URL: z.string().url().default("https://soroban-testnet.stellar.org"),
  NETWORK_PASSPHRASE: z.string().default("Test SDF Network ; September 2015"),
  USDC_SAC: z.string().regex(/^C[A-Z2-7]{55}$/),
  DEFINDEX_VAULT: z.string().regex(/^C[A-Z2-7]{55}$/),
  TREASURY_ID: z.string().regex(/^C[A-Z2-7]{55}$/),
  OWNER_PUBLIC: z.string().regex(/^G[A-Z2-7]{55}$/),
  KEEPER_SECRET: opt(z.string().regex(/^S[A-Z2-7]{55}$/)),
  /** Optional legacy key for scripts/tests (x-api-key). Unset = that path is closed. The web never uses it. */
  MERCHANT_API_KEY: opt(z.string().min(8)),
  /** Signs the wallet-login session cookie (spec 8.6.2). Local .env only. */
  SESSION_SECRET: z.string().min(32),
  SESSION_TTL_SEC: z.coerce.number().int().positive().default(7 * 24 * 3600),
  /** Web origins allowed to call the API with the session cookie (comma separated). Default = PUBLIC_BASE_URL. */
  WEB_ORIGINS: opt(z.string()),
  NODE_ENV: z.string().optional(),
  MERCHANT_NAME: z.string().default("Kopi Nusantara"),
  WEEKLY_OUTFLOW_USDC: z.string().regex(/^\d+$/).default("500"),
  PRESET: z.enum(["conservative", "balanced", "aggressive", "custom"]).default("balanced"),
  INDEXER_START_LEDGER: z.coerce.number().int().positive(),
  KEEPER_INTERVAL_MS: z.coerce.number().int().positive().default(30000),
  INVOICE_ID_START: z.coerce.number().int().positive().default(1001),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:3000"),
  PORT: z.coerce.number().int().default(8787),
  DB_PATH: z.string().default("data/app.db"),
  DEMO_PAYER_SECRET: opt(z.string().regex(/^S[A-Z2-7]{55}$/)),
  DEMO_PAY_ENABLED: z.enum(["0", "1"]).default("0"),
  INDEXER_POLL_MS: z.coerce.number().int().default(5000),
  /** Refresh the cached chain state + vault snapshot this often (seconds), besides after every treasury event. */
  STATE_REFRESH_SEC: z.coerce.number().int().positive().default(300),
  /** /treasury and /yield read the DB cache while it is younger than this; older -> read the chain. */
  TREASURY_CACHE_MAX_AGE_SEC: z.coerce.number().int().positive().default(120),
});
export type Config = z.infer<typeof Env>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => Env.parse(env);
