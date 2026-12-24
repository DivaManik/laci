import { z } from "zod";

/** An env var that is set but empty counts as unset (hosted dashboards often leave blanks). */
const opt = <T extends z.ZodTypeAny>(s: T) => z.preprocess((v) => (v === "" ? undefined : v), s.optional());

const Env = z.object({
  RPC_URL: z.string().url().default("https://soroban-testnet.stellar.org"),
  NETWORK_PASSPHRASE: z.string().default("Test SDF Network ; September 2015"),
  USDC_SAC: z.string().regex(/^C[A-Z2-7]{55}$/),
  /** DeFindex vault for NEW shops (baked into each treasury at deploy). Shops created earlier keep the vault they were deployed with (merchants.vault_id, read from the chain). */
  DEFINDEX_VAULT: z.string().regex(/^C[A-Z2-7]{55}$/),
  /** Blend pool behind the vault's strategy, for the read-only rate shown next to the yield (default: TestnetV2, the pool of the DeFindex USDC Blend strategy). */
  BLEND_POOL: z.string().regex(/^C[A-Z2-7]{55}$/).default("CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF"),
  /** Keeper invests a vault's idle money when it is at least this many stroops (default 1000000 = 0.1 USDC). */
  VAULT_INVEST_MIN_IDLE: z.string().regex(/^\d+$/).default("1000000"),
  /** The keeper looks at each shop's vault at most this often (seconds), besides right after a sweep. */
  VAULT_INVEST_EVERY_SEC: z.coerce.number().int().positive().default(60),
  /** /yield/pool answers from a cache this many seconds old (chain reads are cheap but not free). */
  POOL_CACHE_SEC: z.coerce.number().int().positive().default(30),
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
  /** Reverse proxy addresses whose X-Forwarded-For is believed (comma separated, e.g. "loopback" for Caddy on the same host). Unset = every request is seen as coming from the socket's address. Only the per-IP rate limits read it. */
  TRUST_PROXY: opt(z.string()),
  NODE_ENV: z.string().optional(),
  MERCHANT_NAME: z.string().default("Kopi Nusantara"),
  WEEKLY_OUTFLOW_USDC: z.string().regex(/^\d+$/).default("500"),
  PRESET: z.enum(["conservative", "balanced", "aggressive", "custom"]).default("balanced"),
  INDEXER_START_LEDGER: z.coerce.number().int().positive(),
  KEEPER_INTERVAL_MS: z.coerce.number().int().positive().default(30000),
  /** Warn in the log and /health when the keeper account holds less XLM than this (whole XLM). */
  KEEPER_MIN_XLM: z.coerce.number().int().positive().default(20),
  /** Shortest span between the first and last vault snapshot before an APY estimate is shown (seconds, default 1 h). Shorter = earlier but noisier number; below it the estimate stays null. */
  APY_MIN_WINDOW_SEC: z.coerce.number().int().min(60).max(31_536_000).default(3600),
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
  /** Privy login (spec 8.6.2). Both unset = /auth/privy answers 503 and only wallet-signature login works. App secret: backend only, never sent to the web. */
  PRIVY_APP_ID: opt(z.string().min(5)),
  PRIVY_APP_SECRET: opt(z.string().min(10)),
  /** Testnet sponsor (spec 8.6.3): funds new wallets and deploys their treasury. Unset = POST /treasury/create answers 503. */
  SPONSOR_SECRET: opt(z.string().regex(/^S[A-Z2-7]{55}$/)),
  /** XLM given to a new wallet (account reserve + USDC trustline reserve + a few fees). */
  SPONSOR_FUND_XLM: z.string().regex(/^\d{1,6}(\.\d{1,7})?$/).default("2.5"),
  /** Most XLM the sponsor gives away in any rolling 24 h. */
  SPONSOR_DAILY_LIMIT_XLM: z.string().regex(/^\d{1,9}(\.\d{1,7})?$/).default("50"),
  /** Refuse to sponsor while the sponsor account holds less than this. */
  SPONSOR_MIN_BALANCE_XLM: z.string().regex(/^\d{1,9}(\.\d{1,7})?$/).default("20"),
  /** Max POST /treasury/create calls per wallet per minute. */
  CREATE_RATE_PER_MIN: z.coerce.number().int().positive().default(10),
  /** Treasury wasm already uploaded to testnet (hash only; the sponsor never uploads). */
  TREASURY_WASM_HASH: z.string().regex(/^[0-9a-f]{64}$/).default("95f96209e204fc88be76797b3dacde02accc743673af438cbc6844c843aaf3af"), // 95f96209: has set_vault + upgrade (180c51ac, the first registry wasm, has neither)
  /** Name registry contract (spec 7.12); its admin must be the sponsor. Unset = no on-chain name check and sponsor create is off (the treasury wasm needs it). */
  REGISTRY_ID: opt(z.string().regex(/^C[A-Z2-7]{55}$/)),
  HORIZON_URL: z.string().url().default("https://horizon-testnet.stellar.org"),
});
export type Config = z.infer<typeof Env>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => Env.parse(env);
