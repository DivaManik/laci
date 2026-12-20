// Spike (2026-12-20): uji kecil Privy + Stellar (TESTNET SAJA). Bukan fitur produk.
// B1 buat wallet chain_type=stellar | B2 payment + raw_sign | B3 Soroban invokeHostFunction (view name()) + raw_sign.
// Membaca secret dari E:/Hackaton/Laci/.env (override: LACI_ENV_PATH). Tidak pernah mencetak secret.
// Jalankan: pnpm tsx scripts/spike/privy-stellar.ts
import dotenv from 'dotenv';
import {
  BASE_FEE,
  Contract,
  Horizon,
  Keypair,
  Networks,
  Operation,
  Asset,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
  type Transaction,
} from '@stellar/stellar-sdk';

dotenv.config({ path: process.env.LACI_ENV_PATH ?? 'E:/Hackaton/Laci/.env' });

const need = (k: string): string => {
  const v = process.env[k];
  if (!v) throw new Error(`env ${k} kosong`);
  return v;
};
const PRIVY_APP_ID = need('PRIVY_APP_ID');
const PRIVY_APP_SECRET = need('PRIVY_APP_SECRET');
const sponsor = Keypair.fromSecret(need('SPONSOR_SECRET'));
const TREASURY = process.env.TREASURY_ID ?? 'CATQCMZBILECNLEA52GB7SVR5GHETMCVTRQUETHARVSKE7OWFL7CMCVB';
const PASSPHRASE = Networks.TESTNET;
if (process.env.NETWORK_PASSPHRASE && process.env.NETWORK_PASSPHRASE !== PASSPHRASE) {
  throw new Error('NETWORK_PASSPHRASE bukan testnet; spike ini testnet saja');
}
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const sorobanRpc = new rpc.Server(process.env.RPC_URL ?? 'https://soroban-testnet.stellar.org');

// ---- Privy REST (tanpa SDK; sama dengan yang dibungkus @privy-io/node) ----
async function privy<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`https://api.privy.io${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'privy-app-id': PRIVY_APP_ID,
      authorization: `Basic ${Buffer.from(`${PRIVY_APP_ID}:${PRIVY_APP_SECRET}`).toString('base64')}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Privy ${path} -> ${res.status}: ${text}`);
  return JSON.parse(text) as T;
}

interface PrivyWallet {
  id: string;
  address: string;
  public_key: string;
  chain_type: string;
}

/** raw_sign atas hash 32-byte tx Stellar. Mengembalikan 64 byte tanda tangan Ed25519. */
async function rawSignHash(walletId: string, hash: Buffer): Promise<Buffer> {
  const out = await privy<{ method: string; data: { signature: string; encoding: string } }>(
    `/v1/wallets/${walletId}/raw_sign`,
    { params: { hash: `0x${hash.toString('hex')}` } },
  );
  const sig = Buffer.from(out.data.signature.replace(/^0x/, ''), 'hex');
  if (sig.length !== 64) throw new Error(`panjang tanda tangan ${sig.length}, harapan 64`);
  return sig;
}

/** Pasang tanda tangan Privy sebagai DecoratedSignature (hint = 4 byte terakhir public key). */
function attach(tx: Transaction, kp: Keypair, sig: Buffer): void {
  if (!kp.verify(Buffer.from(tx.hash()), sig)) throw new Error('tanda tangan Privy tidak valid untuk tx.hash()');
  tx.addDecoratedSignature(new xdr.DecoratedSignature({ hint: kp.signatureHint(), signature: sig }));
}

// ---- B1: buat wallet ----
console.log('== B1: buat wallet Stellar lewat API Privy (app-owned, hanya uji)');
const wallet = await privy<PrivyWallet>('/v1/wallets', {
  chain_type: 'stellar',
  display_name: 'laci-spike-2026-12-20',
});
const walletKp = Keypair.fromPublicKey(wallet.address); // melempar bila bukan G... valid
const rawPub = Buffer.from(wallet.public_key, 'hex');
console.log('chain_type  :', wallet.chain_type);
console.log('wallet id   :', wallet.id);
console.log('alamat      :', wallet.address, '(G..., valid strkey ed25519)');
console.log('public_key  :', wallet.public_key, `(${rawPub.length} byte; prefiks 0x${rawPub[0]!.toString(16).padStart(2, '0')} + 32 byte kunci)`);
console.log('pub cocok alamat:', Buffer.compare(rawPub.subarray(1), walletKp.rawPublicKey()) === 0);

// ---- B2: danai + payment, ditandatangani Privy ----
console.log('\n== B2: CreateAccount dari sponsor, lalu payment 1 XLM wallet -> sponsor (tanda tangan Privy)');
{
  const sp = await horizon.loadAccount(sponsor.publicKey());
  const tx = new TransactionBuilder(sp, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.createAccount({ destination: wallet.address, startingBalance: '5' }))
    .setTimeout(60)
    .build();
  tx.sign(sponsor);
  const r = await horizon.submitTransaction(tx);
  console.log('fund (sponsor) tx:', r.hash, 'ok=', r.successful);
}
{
  const acc = await horizon.loadAccount(wallet.address);
  const tx = new TransactionBuilder(acc, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.payment({ destination: sponsor.publicKey(), asset: Asset.native(), amount: '1' }))
    .setTimeout(60)
    .build();
  const hash = Buffer.from(tx.hash());
  console.log('tx.hash() lokal   :', hash.toString('hex'));
  attach(tx, walletKp, await rawSignHash(wallet.id, hash));
  const r = await horizon.submitTransaction(tx);
  console.log('payment tx (Privy):', r.hash, 'ok=', r.successful, 'cocok hash lokal=', r.hash === hash.toString('hex'));
  console.log('Horizon:', `https://horizon-testnet.stellar.org/transactions/${r.hash}`);
}

// ---- B3: Soroban invokeHostFunction, sumber = wallet Privy ----
console.log(`\n== B3: Soroban ${TREASURY}.name() dengan sumber akun wallet Privy`);
{
  const acc = await sorobanRpc.getAccount(wallet.address);
  const built = new TransactionBuilder(acc, { fee: '1000000', networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(TREASURY).call('name'))
    .setTimeout(60)
    .build();
  const sim = await sorobanRpc.simulateTransaction(built);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulasi gagal: ${sim.error}`);
  const retval = sim.result?.retval;
  console.log('hasil simulasi name():', retval ? JSON.stringify(String(scValToNative(retval))) : '(kosong)');
  const tx = rpc.assembleTransaction(built, sim).build();
  attach(tx, walletKp, await rawSignHash(wallet.id, Buffer.from(tx.hash())));
  const sent = await sorobanRpc.sendTransaction(tx);
  console.log('sendTransaction status:', sent.status, 'hash:', sent.hash);
  if (sent.status === 'ERROR') throw new Error('node menolak tx');
  const fin = await sorobanRpc.pollTransaction(sent.hash, { attempts: 30 });
  console.log('status akhir:', fin.status, fin.status === 'SUCCESS' ? `ledger ${fin.ledger}` : '');
}

console.log('\nSELESAI. Wallet uji:', wallet.id, wallet.address);
