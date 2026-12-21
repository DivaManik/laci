// Test helpers (no production use): synthetic raw events, fake RPC, fake chain.
import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { openDb, type Db } from "./db/migrate.js";
import { upsertMerchant, createInvoice, type Merchant } from "./db/repo.js";
import type { RawEvent } from "./indexer/parse.js";
import type { EventsRpc, EventsRequest, EventsResponse } from "./indexer/rpc.js";
import type { Chain } from "./chain.js";
import { buildInvokeTx } from "./chain.js";
import type { Config } from "./config.js";

export const USDC = "CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU";
export const TREASURY = "CA75GOLIE4Q7UHQNOY65PGAIZYHUF2C7MT47CHHB3NO5YQ7NRNJJLGS2"; // spike contract used in gate G2 (real fixture)
export const OWNER = "GCXUBGS7DDSXRO232BOG3LOILC4MRGIGKK4KF4I3OPI6VUJST3KVYE4Z";
export const PAYER = "GBKJPRX4DUU3TGXFJJSRRGRJCS6VFGBRZQXIMHLUZN6EB6AYDYW6TRXW";
export const OTHER = "CBMVK2JK6NTOT2O4HNQAIQFJY232BHKGLIMXDVQVHIIZKDACXDFZDWHN"; // some other contract address
export const ASSET = "USDC:GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
export const U = 10_000_000n;
export const T0 = 1_800_000_000;

const b64 = (v: xdr.ScVal) => v.toXDR("base64");
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
const addr = (a: string) => new Address(a).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
const u64 = (n: bigint) => nativeToScVal(n, { type: "u64" });
const mapv = (e: [string, xdr.ScVal][]) => xdr.ScVal.scvMap(e.map(([k, v]) => new xdr.ScMapEntry({ key: sym(k), val: v })));

let seq = 0;
export const eid = (ledger: number, n = 0) => `${String(ledger).padStart(19, "0")}-${String(n).padStart(10, "0")}`;
const iso = (ts: number) => new Date(ts * 1000).toISOString();

/** USDC SAC transfer event. `muxed` undefined => legacy i128 data; otherwise map{amount,to_muxed_id}. */
export function transferEvent(o: { ledger: number; n?: number; from?: string; to?: string; amount: bigint; muxed?: bigint; ts?: number; contract?: string; tx?: string }): RawEvent {
  return {
    type: "contract", ledger: o.ledger, ledgerClosedAt: iso(o.ts ?? T0 + o.ledger), contractId: o.contract ?? USDC, id: eid(o.ledger, o.n ?? 0),
    txHash: o.tx ?? (`${(++seq).toString(16)}`.padStart(64, "a")),
    topic: [b64(sym("transfer")), b64(addr(o.from ?? PAYER)), b64(addr(o.to ?? TREASURY)), b64(xdr.ScVal.scvString(ASSET))].map((x) => x),
    value: o.muxed === undefined ? b64(i128(o.amount)) : b64(mapv([["amount", i128(o.amount)], ["to_muxed_id", u64(o.muxed)]])),
  };
}
export function treasuryEvent(o: { ledger: number; kind: string; topic1?: bigint; data: [string, xdr.ScVal][]; ts?: number; contract?: string; n?: number }): RawEvent {
  return {
    type: "contract", ledger: o.ledger, ledgerClosedAt: iso(o.ts ?? T0 + o.ledger), contractId: o.contract ?? TREASURY, id: eid(o.ledger, o.n ?? 1), txHash: `${(++seq).toString(16)}`.padStart(64, "b"),
    topic: [b64(sym(o.kind)), ...(o.topic1 !== undefined ? [b64(u64(o.topic1))] : [])], value: b64(mapv(o.data)),
  };
}
export const refundEvent = (ledger: number, invoiceId: bigint, amount: bigint) =>
  treasuryEvent({ ledger, kind: "refund", topic1: invoiceId, data: [["amount", i128(amount)], ["pulled_from_vault", i128(0n)], ["to", addr(PAYER)]] });

const flowEvent = (kind: string, ledger: number, nonce: bigint, data: [string, xdr.ScVal][], contract?: string) => treasuryEvent({ ledger, kind, topic1: nonce, data, contract });
export const sweptEvent = (ledger: number, nonce: bigint, amount: bigint, contract?: string) =>
  flowEvent("swept", ledger, nonce, [["amount", i128(amount)], ["op_after", i128(0n)], ["op_before", i128(amount)], ["vault_value_after", i128(amount)]], contract);
export const refilledEvent = (ledger: number, nonce: bigint, amount: bigint, contract?: string) =>
  flowEvent("refilled", ledger, nonce, [["amount", i128(amount)], ["op_after", i128(amount)], ["op_before", i128(0n)], ["shares_burned", i128(amount)]], contract);
export const withdrawEvent = (ledger: number, reference: bigint, amount: bigint, pulled: bigint, contract?: string) =>
  treasuryEvent({ ledger, kind: "withdraw", topic1: reference, contract, data: [["amount", i128(amount)], ["pulled_from_vault", i128(pulled)], ["to", addr(PAYER)]] });
/** NameChanged (contract event `name`, topic nonce, data {name}). */
export const nameEvent = (ledger: number, nonce: bigint, name: string, contract?: string) =>
  flowEvent("name", ledger, nonce, [["name", xdr.ScVal.scvString(name)]], contract);

export class FakeRpc implements EventsRpc {
  calls = 0; failAfter: number | undefined; failAlways = false;
  constructor(public events: RawEvent[], public latest = 100_000) {}
  async getEvents(req: EventsRequest): Promise<EventsResponse> {
    this.calls++;
    if (this.failAlways || (this.failAfter !== undefined && this.calls > this.failAfter)) throw new Error("boom: rpc timeout");
    let start = 0;
    if (req.cursor) start = this.events.findIndex((e) => e.id === req.cursor) + 1;
    else { start = this.events.findIndex((e) => e.ledger >= req.startLedger!); if (start < 0) start = this.events.length; }
    const page = this.events.slice(start, start + (req.limit ?? 200));
    return { events: page, cursor: page.length ? page[page.length - 1].id : req.cursor ?? null, latestLedger: this.latest };
  }
  async getLatestLedger() { if (this.failAlways) throw new Error("rpc down"); return this.latest; }
}

export class FakeChain implements Chain {
  reads: Record<string, unknown> = {}; submitted: string[] = []; failSubmit = false; ledger = 5000; readCalls = 0; failReads = false;
  async read(_c: string, fn: string) { this.readCalls++; if (this.failReads) throw new Error("rpc down"); if (fn === "name" && !("name" in this.reads)) throw new Error("simulate: HostError: no such function name"); return this.reads[fn]; }
  async readWithLedger(c: string, fn: string) { return { value: await this.read(c, fn), ledger: this.ledger }; }
  async buildUnsigned(sourcePk: string, contractId: string, fn: string, args: xdr.ScVal[]) {
    return buildInvokeTx(sourcePk, "100", contractId, fn, args, "Test SDF Network ; September 2015").toXDR();
  }
  async submitSigned(x: string) { if (this.failSubmit) throw new Error("nope"); this.submitted.push(x); return { hash: "f".repeat(64) }; }
  async invokeSigned(): Promise<any> { throw new Error("not used"); }
}

export const testCfg = (over: Partial<Config> = {}): Config => ({
  RPC_URL: "http://localhost:1", NETWORK_PASSPHRASE: "Test SDF Network ; September 2015", USDC_SAC: USDC, DEFINDEX_VAULT: OTHER, TREASURY_ID: TREASURY,
  BLEND_POOL: "CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF", VAULT_INVEST_MIN_IDLE: "1000000", VAULT_INVEST_EVERY_SEC: 60, POOL_CACHE_SEC: 30,
  OWNER_PUBLIC: OWNER, MERCHANT_API_KEY: "test-api-key-123", SESSION_SECRET: "test-session-secret-0123456789abcdef-xyz", SESSION_TTL_SEC: 604800, MERCHANT_NAME: "Kopi Nusantara", WEEKLY_OUTFLOW_USDC: "500", PRESET: "balanced",
  INDEXER_START_LEDGER: 1, KEEPER_INTERVAL_MS: 30000, KEEPER_MIN_XLM: 20, APY_MIN_WINDOW_SEC: 3600, INVOICE_ID_START: 1001, PUBLIC_BASE_URL: "http://localhost:3000", PORT: 0, DB_PATH: ":memory:", INDEXER_POLL_MS: 5000, STATE_REFRESH_SEC: 300, TREASURY_CACHE_MAX_AGE_SEC: 120, DEMO_PAY_ENABLED: "0",
  SPONSOR_FUND_XLM: "2.5", SPONSOR_DAILY_LIMIT_XLM: "50", SPONSOR_MIN_BALANCE_XLM: "20", CREATE_RATE_PER_MIN: 10, HORIZON_URL: "http://localhost:1",
  TREASURY_WASM_HASH: "180c51ac21d3ade6dc9eca10b3d056bd4f3f2b3c167b62a7f48a66a29fa2ca8a", REGISTRY_ID: "CA2RNJ27KW53QRBHEYOZMBLQC6TPRGSCGYMLJYO6OQJVHYEHWM26SQSB", ...over,
});

export function freshDb(): { db: Db; merchant: Merchant } {
  const db = openDb(":memory:");
  const merchant = upsertMerchant(db, { name: "Kopi Nusantara", owner_pk: OWNER, treasury_id: TREASURY, weekly_outflow: "500", preset: "balanced", start_ledger: 1 });
  return { db, merchant };
}
export const mkInvoice = (db: Db, merchant: Merchant, amount: bigint, now = T0, dueHours = 24) => createInvoice(db, { merchant, amount_due: amount, now, due_hours: dueHours, startId: 1001 });
