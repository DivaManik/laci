// Browser API client. Private routes use the wallet-login session cookie (spec 8.6.2); the web never sees an API key.
export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
export const RPC = process.env.NEXT_PUBLIC_RPC_URL ?? "https://soroban-testnet.stellar.org";

export class ApiError extends Error {
  constructor(public status: number, public body: any) { super(`API ${status}: ${JSON.stringify(body)}`); }
}

async function req<T>(path: string, o: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method: o.method ?? "GET", cache: "no-store", credentials: "include",
    headers: o.body === undefined ? undefined : { "content-type": "application/json" },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j);
  return j as T;
}

export interface Config { network: string; treasury_id: string; usdc_sac: string; vault: string; owner: string; merchant_name: string; demo_pay_enabled: boolean; mocks: string[]; explorer: string }
export interface PayView { id: number; merchant_name: string; w_address: string; amount_due: string; paid_total: string; status: string; due_at: number; usdc_sac: string }
export interface Invoice { id: number; w_address: string; amount_due: string; amount_due_usdc: string; paid_total: string; paid_total_usdc: string; status: string; description: string | null; created_at: number; due_at: number; paid_at: number | null }
export interface PaymentRow { event_id: string; tx_hash: string; from_addr: string; amount: string; ts: number; match_status: string; muxed_id: string | null; ledger?: number }
export interface Shop { id: number; name: string; name_source: "chain" | "off-chain"; treasury_id: string }
export interface Me { address: string | null; merchant: Shop | null; move?: { id: number; step: string; kind: string } | null }
/** GET /treasury/vault-change (spec 8.8.3). */
export interface VaultMoveInfo {
  mode: "none" | "set_vault" | "migrate"; needed: boolean; can_move?: boolean; current_vault?: string | null; target_vault?: string;
  steps: { id: string; state: "done" | "current" | "todo" }[];
  migration?: { id: number; step: string; error: string | null; new_treasury: string | null; amount: string | null } | null;
}
export type VaultMoveStep =
  | { status: "needs_signature"; mode: string; step: string; xdr: string; amount?: string; steps: VaultMoveInfo["steps"] }
  | { status: "done"; mode: string; steps: VaultMoveInfo["steps"]; new_treasury: string | null };
export interface Params { target_op: string; refill_below: string; sweep_above: string; min_action: string; max_in_vault: string }
export interface TreasuryView {
  treasury_id: string; preset: string; weekly_outflow: string; preview: [string, string?];
  balances: { op: string; vault_shares: string; vault_value: string; total: string };
  config: { owner: string; usdc: string; vault: string; paused: boolean; params: Params };
  name: string | null; name_source: string; cached: boolean; stale: boolean; as_of_ledger: number; updated_at: number;
}
export interface ActivityItem { source: "payment" | "treasury" | "keeper"; id: string; ts: number; tx_hash: string | null; amount: string | null; detail: string; reason: string | null; ref: string | null; data_json: string | null; ledger: number | null; from_addr: string | null }
export interface YieldView {
  vault_value: string | null; put_in: string; earned: string | null; earned_usdc: string | null; as_of_ledger: number | null;
  series: { ts: number; ledger: number; vault_shares: string; vault_value: string; op: string; put_in: string; earned: string }[];
  apy_estimate: { apy_percent: string; from_ts: number; to_ts: number; window_seconds: number } | null;
}
/** GET /yield/pool: where the shop's vault money sits + the Blend pool's current rates (read from the chain; percent strings). */
export interface YieldPoolView {
  vault: { id: string; idle: string; invested: string; total: string; strategies: { address: string; amount: string; paused: boolean }[] } | null;
  shop: { value: string; idle: string; in_blend: string } | null;
  pool: { id: string; utilization_percent: string; lender_apr_percent: string; borrow_apr_percent: string } | null;
  as_of: number;
}
export interface Health { rpc_ok: boolean; last_indexed_ledger: number; lag_ledgers: number; keeper_state: string; last_keeper_run: { ts: number; decision: string; ok: boolean } | null }
export interface InvoiceDetail extends Invoice { payments: PaymentRow[]; refund: { status: string; amount: string; to_addr: string; tx_hash: string | null } | null }

export type CreateStep = { id: "account" | "trustline" | "deploy" | "register" | "pause"; state: "done" | "todo" | "needs_signature" };
/** Cash rules + Autopilot picked on the create screen (autopilot false = the store starts paused). */
export type CreateRules = { preset: "conservative" | "balanced" | "aggressive"; weekly_outflow: string; autopilot: boolean };
export type CreateResult =
  | { status: "needs_signature"; step: "trustline"; xdr: string; steps: CreateStep[]; fund_tx: string | null }
  | { status: "needs_signature"; step: "pause"; xdr: string; steps: CreateStep[]; deploy_tx: string | null; fund_tx: string | null }
  | { status: "done"; steps: CreateStep[]; shop: Shop | null; deploy_tx: string | null; fund_tx: string | null };

/** GET /reports/summary: one shop, one period [from, to). Money = stroops as decimal strings. */
export interface ReportRow { ts: number; ledger: number; type: string; direction: "in" | "out" | "internal" | null; invoice_id: number | null; description: string | null; amount: string | null; from: string | null; to: string | null; tx_hash: string }
export interface ReportBalance { ts: number; ledger: number; op: string; vault_value: string; total: string }
export interface ReportView {
  shop: { name: string; treasury_id: string; vault_id: string | null }; period: { from: number; to: number; tz: string }; generated_at: number; filename: string;
  income: { count: number; total: string }; invoices: { created: number; paid: number; pending: number; expired: number; needs_review: number };
  refunds: { count: number; total: string }; withdrawals: { count: number; total: string }; to_vault: { count: number; total: string }; from_vault: { count: number; total: string };
  yield: { earned: string | null; from_ts: number | null; to_ts: number | null }; apy: { percent: string | null; window_seconds: number | null };
  balance_start: ReportBalance | null; balance_end: ReportBalance | null; position: { op: string; vault_value: string; total: string; ledger: number } | null;
  check: { needs_check: boolean; reasons: string[]; other_change: string | null }; by_type: { type: string; count: number; total: string }[];
  rows_total: number; rows: ReportRow[]; offset: number;
}

export const api = {
  config: () => req<Config>("/config"),
  health: () => req<Health>("/health"),
  pay: (id: string) => req<PayView>(`/pay/${id}`),
  demoPay: (id: string) => req<{ hash: string; label: string }>(`/demo/pay/${id}`, { method: "POST", body: {} }),
  // wallet login
  nonce: (address: string) => req<{ nonce: string; message: string; expires_at: number }>("/auth/nonce", { method: "POST", body: { address } }),
  verify: (address: string, message: string, signature: string) => req<Me>("/auth/verify", { method: "POST", body: { address, message, signature } }),
  /** Google / email: the Privy access token + the G address of the user's Privy Stellar wallet (the backend verifies both). */
  privyLogin: (access_token: string, address: string) => req<Me>("/auth/privy", { method: "POST", body: { access_token, address } }),
  logout: () => req<{ ok: true }>("/auth/logout", { method: "POST" }),
  me: () => req<Me>("/auth/me"),
  // shop (session)
  treasury: () => req<TreasuryView>("/treasury"),
  yield: () => req<YieldView>("/yield?limit=1000"),
  yieldPool: () => req<YieldPoolView>("/yield/pool"),
  invoices: () => req<Invoice[]>("/invoices"),
  invoice: (id: string) => req<InvoiceDetail>(`/invoices/${id}`),
  createInvoice: (amount: string, description?: string, due: { due_hours: number } | { due_at: number } = { due_hours: 24 }) => req<{ id: number; w_address: string; amount_due: string; pay_url: string }>("/invoices", { method: "POST", body: { amount, description, ...due } }),
  activity: (limit = 200) => req<{ items: ActivityItem[] }>(`/activity?limit=${limit}`),
  refundXdr: (id: number) => req<{ xdr: string }>(`/invoices/${id}/refund`, { method: "POST" }),
  paramsXdr: (body: unknown) => req<{ xdr: string; params: Record<string, string> }>("/treasury/params", { method: "POST", body }),
  pauseXdr: (paused: boolean) => req<{ xdr: string }>("/treasury/pause", { method: "POST", body: { paused } }),
  withdrawXdr: (to: string, amount: string) => req<{ xdr: string }>("/treasury/withdraw", { method: "POST", body: { to, amount } }),
  /** Public. true = the name is free (checked against our shops and the on-chain registry). */
  nameAvailable: async (name: string) => (await req<{ available: boolean }>(`/names/check?name=${encodeURIComponent(name)}`)).available,
  vaultInfo: () => req<VaultMoveInfo>("/treasury/vault-change"),
  vaultChange: () => req<VaultMoveStep>("/treasury/vault-change", { method: "POST", body: {} }),
  vaultWithdrawXdr: () => req<{ xdr: string; vault_value: string | null }>("/treasury/vault-withdraw", { method: "POST", body: {} }),
  nameXdr: (name: string) => req<{ xdr: string; name: string }>("/treasury/name", { method: "POST", body: { name } }),
  /** Create the caller's treasury (testnet sponsor). Repeat until status is "done"; "needs_signature" returns the USDC trustline XDR for the wallet to sign. */
  createTreasury: (name: string, rules?: CreateRules, signed_xdr?: string) => req<CreateResult>("/treasury/create", { method: "POST", body: { name, ...(rules ?? {}), ...(signed_xdr ? { signed_xdr } : {}) } }),
  report: (from: number, to: number, tz: string, limit: number, offset: number) => req<ReportView>(`/reports/summary?from=${from}&to=${to}&tz=${encodeURIComponent(tz)}&limit=${limit}&offset=${offset}`),
  /** The CSV file as a Blob (session cookie; the browser saves it). */
  reportCsv: async (from: number, to: number, tz: string) => {
    const r = await fetch(`${API}/reports/export.csv?from=${from}&to=${to}&tz=${encodeURIComponent(tz)}`, { cache: "no-store", credentials: "include" });
    if (!r.ok) throw new ApiError(r.status, await r.json().catch(() => ({})));
    return r.blob();
  },
  submit: (xdr: string) => req<{ hash: string; ledger?: number }>("/tx/submit", { method: "POST", body: { xdr } }),
};

/** Readable text from an API failure, never raw JSON. */
export function errText(e: unknown): string {
  const b = (e as any)?.body;
  if (b?.detail && typeof b.detail === "string") return b.detail;
  if (b?.error) return String(b.error).replace(/_/g, " ");
  return (e as Error)?.message ?? String(e);
}
