// Network side of the testnet sponsor (spec 8.6.3). The creator (create.ts) only talks to this interface, so its rules are testable with a fake.
// The sponsor key signs ONLY: the funding payment (CreateAccount) and the treasury deploy. Anything that needs the user (the USDC trustline) is returned unsigned.
import { Address, nativeToScVal, BASE_FEE, Asset, Horizon, Keypair, Operation, Transaction, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";
import { predictContractId, treasuryConstructorArgs, treasurySalt, type Params } from "@laci/shared";
import type { Chain } from "../chain.js";

export interface UsdcAsset { code: string; issuer: string }
export interface AccountInfo { xlm: bigint; hasUsdcTrust: boolean }
export interface DeployResult { contractId: string; hash: string; ledger: number }
export interface OnChainTreasury { owner: string; name: string; ledger: number }

export interface CreateNet {
  readonly sponsorAddress: string;
  sponsorBalance(): Promise<bigint>;
  usdcAsset(): Promise<UsdcAsset>;
  /** null = the account does not exist yet. */
  account(address: string, usdc: UsdcAsset): Promise<AccountInfo | null>;
  fundAccount(dest: string, stroops: bigint): Promise<{ hash: string }>;
  /** Unsigned changeTrust(USDC) with `address` as source. The USER signs it. */
  trustlineXdr(address: string, usdc: UsdcAsset): Promise<string>;
  submitClassic(signedXdr: string): Promise<{ hash: string }>;
  /** The contract id the deploy for this owner will have. */
  predictId(owner: string, generation?: number): string;
  /** null = nothing deployed at that id. */
  treasuryAt(contractId: string): Promise<OnChainTreasury | null>;
  deploy(a: { owner: string; usdc: string; vault: string; params: Params; name: string; registry: string; generation?: number }): Promise<DeployResult>;
  latestLedger(): Promise<number>;
  /** Unsigned `set_paused(true)` with the owner as source: only the owner may call it, so the OWNER signs (a new shop that starts with Autopilot off). */
  pauseXdr?(owner: string, treasuryId: string): Promise<string>;
  isPaused?(treasuryId: string): Promise<boolean>;
  /** Registry admin call (the sponsor is the admin): free a shop name whose treasury is empty and retired. */
  release?(name: string): Promise<{ hash: string }>;
}

/** "9999.9999900" -> stroops (BigInt, never a float). */
export const xlmToStroops = (s: string): bigint => { const [w, f = ""] = s.split("."); return BigInt(w) * 10_000_000n + BigInt(f.padEnd(7, "0").slice(0, 7) || "0"); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class StellarCreateNet implements CreateNet {
  private horizon: Horizon.Server; private rpcServer: rpc.Server; private kp: Keypair; private wasm: Buffer;
  constructor(private o: { sponsorSecret: string; passphrase: string; horizonUrl: string; rpcUrl: string; wasmHash: string; usdcSac: string; chain: Chain; registryId?: string }) {
    this.horizon = new Horizon.Server(o.horizonUrl); this.rpcServer = new rpc.Server(o.rpcUrl);
    this.kp = Keypair.fromSecret(o.sponsorSecret); this.wasm = Buffer.from(o.wasmHash, "hex");
  }
  get sponsorAddress() { return this.kp.publicKey(); }

  async sponsorBalance() { const a = await this.horizon.loadAccount(this.sponsorAddress); return xlmToStroops(a.balances.find((b) => b.asset_type === "native")!.balance); }

  async usdcAsset(): Promise<UsdcAsset> {
    const n = String(await this.o.chain.read(this.o.usdcSac, "name")); // a classic-asset SAC names itself "CODE:ISSUER"
    const [code, issuer] = n.split(":");
    if (!code || !issuer) throw new Error(`USDC contract name is not CODE:ISSUER: ${n}`);
    return { code, issuer };
  }

  async account(address: string, usdc: UsdcAsset): Promise<AccountInfo | null> {
    try {
      const a = await this.horizon.loadAccount(address);
      return {
        xlm: xlmToStroops(a.balances.find((b) => b.asset_type === "native")!.balance),
        hasUsdcTrust: a.balances.some((b) => (b.asset_type === "credit_alphanum4" || b.asset_type === "credit_alphanum12") && (b as { asset_code: string }).asset_code === usdc.code && (b as { asset_issuer: string }).asset_issuer === usdc.issuer),
      };
    } catch (e: any) { if (e?.response?.status === 404 || e?.name === "NotFoundError") return null; throw e; }
  }

  async fundAccount(dest: string, stroops: bigint) {
    const sp = await this.horizon.loadAccount(this.sponsorAddress);
    const tx = new TransactionBuilder(sp, { fee: BASE_FEE, networkPassphrase: this.o.passphrase })
      .addOperation(Operation.createAccount({ destination: dest, startingBalance: `${stroops / 10_000_000n}.${(stroops % 10_000_000n).toString().padStart(7, "0")}` })).setTimeout(60).build();
    tx.sign(this.kp);
    const r = await this.horizon.submitTransaction(tx);
    return { hash: r.hash };
  }

  async trustlineXdr(address: string, usdc: UsdcAsset) {
    const acct = await this.horizon.loadAccount(address);
    return new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: this.o.passphrase })
      .addOperation(Operation.changeTrust({ asset: new Asset(usdc.code, usdc.issuer) })).setTimeout(600).build().toXDR();
  }

  async submitClassic(signedXdr: string) {
    const r = await this.horizon.submitTransaction(new Transaction(signedXdr, this.o.passphrase));
    return { hash: r.hash };
  }

  predictId(owner: string, generation = 0) { return predictContractId(this.sponsorAddress, treasurySalt(owner, generation), this.o.passphrase); }

  async treasuryAt(contractId: string): Promise<OnChainTreasury | null> {
    const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: new Address(contractId).toScAddress(), key: xdr.ScVal.scvLedgerKeyContractInstance(), durability: xdr.ContractDataDurability.persistent }));
    const r = await this.rpcServer.getLedgerEntries(key);
    if (!r.entries.length) return null;
    const [owner, name] = await Promise.all([this.o.chain.read(contractId, "owner"), this.o.chain.read(contractId, "name")]);
    return { owner: String(owner), name: String(name), ledger: r.entries[0].lastModifiedLedgerSeq ?? r.latestLedger };
  }

  async deploy(a: { owner: string; usdc: string; vault: string; params: Params; name: string; registry: string; generation?: number }): Promise<DeployResult> {
    const src = await this.rpcServer.getAccount(this.sponsorAddress);
    const op = Operation.createCustomContract({ address: new Address(this.sponsorAddress), wasmHash: this.wasm, salt: treasurySalt(a.owner, a.generation ?? 0), constructorArgs: treasuryConstructorArgs(a) });
    const built = new TransactionBuilder(src, { fee: "1000000", networkPassphrase: this.o.passphrase }).addOperation(op).setTimeout(120).build();
    const prepared = await this.rpcServer.prepareTransaction(built); // simulation fails here (HostError) when the wasm hash is not on the network
    prepared.sign(this.kp);
    const sent = await this.rpcServer.sendTransaction(prepared);
    if (sent.status === "ERROR") throw new Error("deploy rejected by the network");
    for (let i = 0; i < 40; i++) {
      const r = await this.rpcServer.getTransaction(sent.hash);
      if (r.status === "SUCCESS") {
        const predicted = this.predictId(a.owner, a.generation ?? 0);
        const got = r.returnValue ? Address.fromScVal(r.returnValue).toString() : predicted;
        if (got !== predicted) throw new Error(`deployed contract ${got} differs from predicted ${predicted}`);
        return { contractId: got, hash: sent.hash, ledger: r.ledger };
      }
      if (r.status === "FAILED") throw new Error(`deploy transaction failed ${sent.hash}`);
      await sleep(1500);
    }
    throw new Error(`deploy not confirmed in 60 s ${sent.hash}`);
  }

  async release(name: string) {
    if (!this.o.registryId) throw new Error("registry id not configured");
    const r = await this.o.chain.invokeSigned(this.kp, this.o.registryId, "release", [nativeToScVal(name, { type: "string" })]);
    return { hash: r.hash };
  }

  async latestLedger() { return (await this.rpcServer.getLatestLedger()).sequence; }

  pauseXdr(owner: string, treasuryId: string) { return this.o.chain.buildUnsigned(owner, treasuryId, "set_paused", [nativeToScVal(true, { type: "bool" })]); }
  async isPaused(treasuryId: string) { return Boolean(((await this.o.chain.read(treasuryId, "config")) as { paused?: unknown } | undefined)?.paused); }
}
