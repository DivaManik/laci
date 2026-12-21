import { describe, expect, it } from "vitest";
import { Address, Transaction, scValToNative, xdr } from "@stellar/stellar-sdk";
import { buildApp } from "./routes.js";
import { ingestEvents } from "../indexer/ingest.js";
import { FakeChain, freshDb, testCfg, transferEvent, OWNER, PAYER, TREASURY, USDC, U, T0 } from "../testkit.js";
import { decodeW, encodeW } from "@laci/shared";

const H = { "x-api-key": "test-api-key-123" };
async function setup() {
  const { db } = freshDb(); const chain = new FakeChain(); let now = T0;
  const app = await buildApp({ db, cfg: testCfg(), chain, now: () => now, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 5, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
  return { app, db, chain, setNow: (n: number) => (now = n) };
}
const create = (app: any, amount: string | number, extra: object = {}) => app.inject({ method: "POST", url: "/invoices", headers: H, payload: { amount, ...extra } });

describe("invoices API", () => {
  it("T-INV-01 three invoices -> ids 1001,1002,1003, unique W-addresses decoding to (treasury,id)", async () => {
    const { app } = await setup();
    const rs = [await create(app, "300"), await create(app, "1200"), await create(app, "800", { description: "kopi" })];
    const bodies = rs.map((r) => r.json());
    expect(rs.map((r) => r.statusCode)).toEqual([201, 201, 201]);
    expect(bodies.map((b) => b.id)).toEqual([1001, 1002, 1003]);
    expect(new Set(bodies.map((b) => b.w_address)).size).toBe(3);
    bodies.forEach((b) => expect(decodeW(b.w_address)).toEqual({ contractId: TREASURY, id: BigInt(b.id) }));
    bodies.forEach((b) => expect(b.w_address).toBe(encodeW(TREASURY, BigInt(b.id)))); // offline demo-payer relies on this (spec 12.2)
    expect(bodies[0].pay_url).toBe("http://localhost:3000/pay/1001"); expect(bodies[0].qr_png_data_url).toMatch(/^data:image\/png;base64,/);
  });
  it.each([["0"], ["-5"], ["abc"], ["1.00000001"], [""], ["1e3"]])("T-INV-03 bad amount %j -> 400", async (a) => {
    const { app } = await setup(); expect((await create(app, a)).statusCode).toBe(400);
  });
  it("T-INV-03 float number 0.1+0.2 -> 400 (more than 7 decimals); missing amount -> 400", async () => {
    const { app } = await setup();
    expect((await create(app, 0.1 + 0.2)).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/invoices", headers: H, payload: {} })).statusCode).toBe(400);
  });
  it("T-DUE-04 due_at (epoch seconds): accepted from now+1h to now+30d (server clock), outside -> 400; due_hours still works; due_at wins when both are sent", async () => {
    const { app } = await setup(); const dueOf = async (r: any) => (await app.inject({ method: "GET", url: `/pay/${r.json().id}` })).json().due_at;
    expect(await dueOf(await create(app, "5", { due_at: T0 + 3600 }))).toBe(T0 + 3600);              // lower bound, inclusive
    expect(await dueOf(await create(app, "5", { due_at: T0 + 30 * 86400 }))).toBe(T0 + 30 * 86400); // upper bound, inclusive
    expect(await dueOf(await create(app, "5", { due_hours: 6 }))).toBe(T0 + 6 * 3600);
    expect(await dueOf(await create(app, "5"))).toBe(T0 + 86400);
    expect(await dueOf(await create(app, "5", { due_hours: 6, due_at: T0 + 2 * 86400 }))).toBe(T0 + 2 * 86400);
    for (const bad of [T0 + 3599, T0 + 30 * 86400 + 1, T0 - 86400, T0]) {
      const r = await create(app, "5", { due_at: bad }); expect(r.statusCode, String(bad)).toBe(400); expect(r.json().error).toBe("bad_due_at"); expect(r.json().detail).toMatch(/1 hour and 30 days/);
    }
    for (const bad of ["1900000000", 1.5, null, 1e30]) expect((await create(app, "5", { due_at: bad })).statusCode, String(bad)).toBe(400);
    expect((await create(app, "5", { due_hours: "6" })).statusCode).toBe(400);                         // a malformed due_hours is refused even next to a good due_at
    expect((await create(app, "5", { due_hours: "6", due_at: T0 + 7200 })).statusCode).toBe(400);
    expect((await create(app, "5", { due_hours: 721 })).statusCode).toBe(400);
  });
  it("T-INV-04 no / wrong API key -> 401 on private routes; /pay and /health stay public", async () => {
    const { app } = await setup();
    for (const [m, u] of [["POST", "/invoices"], ["GET", "/invoices"], ["GET", "/invoices/1001"], ["GET", "/treasury"], ["GET", "/activity"], ["POST", "/tx/submit"], ["POST", "/invoices/1001/refund"], ["POST", "/treasury/params"]] as const) {
      expect((await app.inject({ method: m, url: u })).statusCode, `${m} ${u}`).toBe(401);
      expect((await app.inject({ method: m, url: u, headers: { "x-api-key": "wrong" } })).statusCode).toBe(401);
    }
    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
  });
  it("T-API-01 /pay/:id exposes only public fields", async () => {
    const { app } = await setup(); await create(app, "300", { description: "secret note" });
    const r = await app.inject({ method: "GET", url: "/pay/1001" });
    expect(r.statusCode).toBe(200);
    expect(Object.keys(r.json()).sort()).toEqual(["amount_due", "due_at", "id", "merchant_name", "paid_total", "status", "usdc_sac", "w_address"]);
    expect(JSON.stringify(r.json())).not.toContain("secret note"); expect(JSON.stringify(r.json())).not.toContain(OWNER);
    expect((await app.inject({ method: "GET", url: "/pay/9999" })).statusCode).toBe(404);
    expect((await app.inject({ method: "GET", url: "/pay/abc" })).statusCode).toBe(404);
  });
  it("end-to-end in memory: create invoice -> event ingested -> status paid on /pay and /invoices/:id", async () => {
    const { app, db } = await setup(); await create(app, "300");
    ingestEvents(db, [transferEvent({ ledger: 10, amount: 300n * U, muxed: 1001n })], { usdc: USDC, treasury: TREASURY }, T0 + 5);
    expect((await app.inject({ method: "GET", url: "/pay/1001" })).json().status).toBe("paid");
    const d = (await app.inject({ method: "GET", url: "/invoices/1001", headers: H })).json();
    expect(d.status).toBe("paid"); expect(d.payments).toHaveLength(1);
    expect((await app.inject({ method: "GET", url: "/invoices?status=paid", headers: H })).json()).toHaveLength(1);
  });
});

describe("refund / params XDR (never signs; owner signs in wallet)", () => {
  it("T-API-02 refund XDR decodes to treasury.refund(to, amount, invoice_id)", async () => {
    const { app, db } = await setup(); await create(app, "400");
    ingestEvents(db, [transferEvent({ ledger: 10, amount: 450n * U, muxed: 1001n })], { usdc: USDC, treasury: TREASURY }, T0 + 5);
    const r = await app.inject({ method: "POST", url: "/invoices/1001/refund", headers: H });
    expect(r.statusCode).toBe(200);
    const tx = new Transaction(r.json().xdr, "Test SDF Network ; September 2015");
    expect(tx.source).toBe(OWNER); expect(tx.signatures).toHaveLength(0);
    const op: any = tx.operations[0];
    expect(op.type).toBe("invokeHostFunction");
    const inv = op.func.invokeContract;
    expect(Address.fromScAddress(inv.contractAddress).toString()).toBe(TREASURY);
    expect(String(inv.functionName)).toBe("refund");
    const args = inv.args.map((a: xdr.ScVal) => scValToNative(a));
    expect(args).toEqual([PAYER, 50n * U, 1001n]);
  });
  it("refund without a proposal -> 409", async () => {
    const { app } = await setup(); await create(app, "400");
    expect((await app.inject({ method: "POST", url: "/invoices/1001/refund", headers: H })).statusCode).toBe(409);
  });
  it("params XDR for preset balanced W=500 = 500/250/750/10/0 and invalid custom -> 400", async () => {
    const { app } = await setup();
    const r = await app.inject({ method: "POST", url: "/treasury/params", headers: H, payload: { preset: "balanced", weekly_outflow: "500" } });
    expect(r.statusCode).toBe(200);
    const op: any = new Transaction(r.json().xdr, "Test SDF Network ; September 2015").operations[0];
    const arg = scValToNative(op.func.invokeContract.args[0]);
    expect(arg).toEqual({ target_op: 500n * U, refill_below: 250n * U, sweep_above: 750n * U, min_action: 10n * U, max_in_vault: 0n });
    const bad = await app.inject({ method: "POST", url: "/treasury/params", headers: H, payload: { preset: "custom", custom: { target_op: "100", refill_below: "200", sweep_above: "300", min_action: "10", max_in_vault: "0" } } });
    expect(bad.statusCode).toBe(400);
  });
  it("tx/submit forwards to chain and reports failures as 502", async () => {
    const { app, chain } = await setup();
    expect((await app.inject({ method: "POST", url: "/tx/submit", headers: H, payload: { xdr: "AAAA-not-real-xdr" } })).json().hash).toBe("f".repeat(64));
    chain.failSubmit = true;
    expect((await app.inject({ method: "POST", url: "/tx/submit", headers: H, payload: { xdr: "AAAA-not-real-xdr" } })).statusCode).toBe(502);
  });
  it("/health reports indexer + keeper state", async () => {
    const { app } = await setup();
    expect((await app.inject({ method: "GET", url: "/health" })).json()).toMatchObject({ rpc_ok: true, lag_ledgers: 0, keeper_state: "idle", last_keeper_run: null });
  });
});

describe("web support endpoints", () => {
  it("/config is public and lists NO mocks", async () => {
    const { app } = await setup();
    const c = (await app.inject({ method: "GET", url: "/config" })).json();
    expect(c).toMatchObject({ network: "testnet", treasury_id: TREASURY, usdc_sac: USDC, demo_pay_enabled: false, mocks: [] });
  });
  it("pause + withdraw XDR are unsigned owner txs with the right function/args; demo pay is 404 unless enabled", async () => {
    const { app } = await setup();
    const p = await app.inject({ method: "POST", url: "/treasury/pause", headers: H, payload: { paused: true } });
    const opP: any = new Transaction(p.json().xdr, "Test SDF Network ; September 2015").operations[0];
    expect(String(opP.func.invokeContract.functionName)).toBe("set_paused"); expect(scValToNative(opP.func.invokeContract.args[0])).toBe(true);
    const w = await app.inject({ method: "POST", url: "/treasury/withdraw", headers: H, payload: { to: PAYER, amount: "1700", reference: 7 } });
    const opW: any = new Transaction(w.json().xdr, "Test SDF Network ; September 2015").operations[0];
    expect(String(opW.func.invokeContract.functionName)).toBe("withdraw"); expect(opW.func.invokeContract.args.map((a: xdr.ScVal) => scValToNative(a))).toEqual([PAYER, 1700n * U, 7n]);
    expect((await app.inject({ method: "POST", url: "/treasury/withdraw", headers: H, payload: { to: "nope", amount: "5" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/treasury/withdraw", headers: H, payload: { to: PAYER, amount: "0" } })).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: "/demo/pay/1001" })).statusCode).toBe(404);
  });
  it("GET /auth/check: 200 with the right key, 401 with a wrong/empty/missing key (web login gate)", async () => {
    const { app } = await setup();
    expect((await app.inject({ method: "GET", url: "/auth/check", headers: H })).json()).toEqual({ ok: true });
    for (const h of [{}, { "x-api-key": "" }, { "x-api-key": "nope" }]) expect((await app.inject({ method: "GET", url: "/auth/check", headers: h })).statusCode).toBe(401);
  });
  it("owner-action XDR that fails in simulation (e.g. withdraw more than held) -> 422 simulation_failed, not 500", async () => {
    const { app, chain } = await setup();
    (chain as any).buildUnsigned = async () => { throw new Error("HostError: Error(Contract, #5)"); };
    const r = await app.inject({ method: "POST", url: "/treasury/withdraw", headers: H, payload: { to: PAYER, amount: "999999" } });
    expect(r.statusCode).toBe(422); expect(r.json()).toMatchObject({ error: "simulation_failed" });
    expect((await app.inject({ method: "POST", url: "/treasury/withdraw", headers: H, payload: { to: "nope", amount: "5" } })).statusCode).toBe(400); // validation errors stay 400
  });
  it("T-IOP-05 /activity lists only invoice payments: a stray transfer is never stored, an old 'unmatched' row stays in the DB but is not returned (no 'unmatched' field)", async () => {
    const { app, db } = await setup(); await create(app, "300");
    ingestEvents(db, [transferEvent({ ledger: 10, amount: 300n * U, muxed: 1001n }), transferEvent({ ledger: 11, amount: 9n * U })], { usdc: USDC, treasury: TREASURY }, T0 + 5);
    db.prepare("INSERT INTO payments(event_id,merchant_id,ledger,tx_hash,from_addr,to_contract,amount,ts,match_status) VALUES('old-1',1,5,'oldtx',?,?,'50000000',1,'unmatched')").run(PAYER, TREASURY);
    const r = (await app.inject({ method: "GET", url: "/activity?limit=50", headers: H })).json();
    expect(r.unmatched).toBeUndefined();
    expect(r.items.filter((i: any) => i.source === "payment").map((i: any) => [i.detail, i.ref])).toEqual([["matched", "1001"]]);
    expect(JSON.stringify(r)).not.toContain("oldtx");
    expect((db.prepare("SELECT COUNT(*) c FROM payments").get() as any).c).toBe(2); // 1 matched + the old row, nothing deleted
  });
  it("demo pay (enabled) pays the remaining amount and is labelled", async () => {
    const { db } = freshDb(); const chain = new FakeChain(); let paid: any = null;
    const app = await buildApp({ db, cfg: testCfg({ DEMO_PAY_ENABLED: "1" }), chain, now: () => T0, demoPay: async (i) => { paid = i; return { hash: "d".repeat(64) }; }, indexerStatus: () => ({ rpc_ok: true, last_indexed_ledger: 1, lag_ledgers: 0 }), keeperStatus: () => ({ state: "idle", failures: 0 }) });
    await app.inject({ method: "POST", url: "/invoices", headers: H, payload: { amount: "300" } });
    const r = (await app.inject({ method: "POST", url: "/demo/pay/1001" })).json();
    expect(r.hash).toBe("d".repeat(64)); expect(r.label).toMatch(/DEMO/); expect(paid.amount).toBe(300n * U);
    expect((await app.inject({ method: "GET", url: "/config" })).json().demo_pay_enabled).toBe(true);
  });
});
