// Browser API client. Owner endpoints need the demo API key (spec 8.6: "demo auth"), kept in localStorage.
export const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8787";
export const RPC = process.env.NEXT_PUBLIC_RPC_URL ?? "https://soroban-testnet.stellar.org";
export const KEY_NAME = "laci_api_key";
export const getKey = () => (typeof window === "undefined" ? "" : window.localStorage.getItem(KEY_NAME) ?? "");
export const setKey = (k: string) => window.localStorage.setItem(KEY_NAME, k);

export class ApiError extends Error { constructor(public status: number, public body: any) { super(`API ${status}: ${JSON.stringify(body)}`); } }

async function req<T>(path: string, o: { method?: string; body?: unknown; auth?: boolean } = {}): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    method: o.method ?? "GET", cache: "no-store",
    headers: { "content-type": "application/json", ...(o.auth ? { "x-api-key": getKey() } : {}) },
    body: o.body === undefined ? undefined : JSON.stringify(o.body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, j);
  return j as T;
}

export interface Config { network: string; treasury_id: string; usdc_sac: string; vault: string; owner: string; merchant_name: string; demo_pay_enabled: boolean; mocks: string[]; explorer: string }
export interface PayView { id: number; merchant_name: string; w_address: string; amount_due: string; paid_total: string; status: string; due_at: number; usdc_sac: string }
export interface Invoice { id: number; w_address: string; amount_due: string; amount_due_usdc: string; paid_total: string; paid_total_usdc: string; status: string; description: string | null; created_at: number; due_at: number; paid_at: number | null }
export interface PaymentRow { event_id: string; tx_hash: string; from_addr: string; amount: string; ts: number; match_status: string; muxed_id: string | null }
export interface TreasuryView {
  treasury_id: string; preset: string; weekly_outflow: string; preview: [string, string?];
  balances: { op: string; vault_shares: string; vault_value: string; total: string };
  config: { owner: string; usdc: string; vault: string; paused: boolean; params: { target_op: string; refill_below: string; sweep_above: string; min_action: string; max_in_vault: string } };
}
export interface ActivityItem { source: "payment" | "treasury" | "keeper"; id: string; ts: number; tx_hash: string | null; amount: string | null; detail: string; reason: string | null; ref: string | null; data_json: string | null }

/** Validate an API key against the backend without storing it: "ok" | "invalid" (401) | "unreachable" (network / server error). */
export async function checkKey(key: string): Promise<"ok" | "invalid" | "unreachable"> {
  try {
    const r = await fetch(`${API}/auth/check`, { headers: { "x-api-key": key }, cache: "no-store" });
    return r.ok ? "ok" : r.status === 401 ? "invalid" : "unreachable";
  } catch { return "unreachable"; }
}

export const api = {
  config: () => req<Config>("/config"),
  health: () => req<{ rpc_ok: boolean; last_indexed_ledger: number; lag_ledgers: number; keeper_state: string; last_keeper_run: { ts: number; decision: string; ok: boolean } | null }>("/health"),
  pay: (id: string) => req<PayView>(`/pay/${id}`),
  demoPay: (id: string) => req<{ hash: string; label: string }>(`/demo/pay/${id}`, { method: "POST", body: {} }),
  treasury: () => req<TreasuryView>("/treasury", { auth: true }),
  invoices: () => req<Invoice[]>("/invoices", { auth: true }),
  invoice: (id: string) => req<Invoice & { payments: PaymentRow[]; refund: { status: string; amount: string; to_addr: string; tx_hash: string | null } | null }>(`/invoices/${id}`, { auth: true }),
  createInvoice: (amount: string, description?: string, due_hours?: number) => req<{ id: number; w_address: string; amount_due: string; pay_url: string; qr_png_data_url: string }>("/invoices", { method: "POST", body: { amount, description, due_hours }, auth: true }),
  activity: (limit = 200) => req<{ items: ActivityItem[]; unmatched: PaymentRow[] }>(`/activity?limit=${limit}`, { auth: true }),
  refundXdr: (id: number) => req<{ xdr: string }>(`/invoices/${id}/refund`, { method: "POST", auth: true }),
  paramsXdr: (body: unknown) => req<{ xdr: string; params: Record<string, string> }>("/treasury/params", { method: "POST", body, auth: true }),
  pauseXdr: (paused: boolean) => req<{ xdr: string }>("/treasury/pause", { method: "POST", body: { paused }, auth: true }),
  withdrawXdr: (to: string, amount: string) => req<{ xdr: string }>("/treasury/withdraw", { method: "POST", body: { to, amount }, auth: true }),
  submit: (xdr: string) => req<{ hash: string }>("/tx/submit", { method: "POST", body: { xdr }, auth: true }),
};
