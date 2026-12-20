// Spike (2026-12-20): buat akun sponsor testnet, danai lewat friendbot, tulis SPONSOR_SECRET ke .env.
// TESTNET SAJA. Tidak pernah mencetak secret. Jalankan: pnpm tsx scripts/spike/create-sponsor.ts
import { appendFileSync, readFileSync } from 'node:fs';
import { Keypair } from '@stellar/stellar-sdk';

const ENV_PATH = process.env.LACI_ENV_PATH ?? 'E:/Hackaton/Laci/.env';
const HORIZON = 'https://horizon-testnet.stellar.org';

const envText = readFileSync(ENV_PATH, 'utf8');
const m = /^SPONSOR_SECRET=(.*)$/m.exec(envText);
let pub: string;
if (m && m[1]!.trim() !== '') {
  pub = Keypair.fromSecret(m[1]!.trim()).publicKey();
  console.log('SPONSOR_SECRET sudah ada di .env; tidak diubah. Alamat:', pub);
} else {
  const kp = Keypair.random();
  pub = kp.publicKey();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${pub}`);
  console.log('friendbot status:', fb.status);
  if (!fb.ok) throw new Error('friendbot gagal');
  const prefix = envText.endsWith('\n') ? '' : '\n';
  appendFileSync(ENV_PATH, `${prefix}SPONSOR_SECRET=${kp.secret()}\n`);
  console.log('SPONSOR_SECRET ditulis ke .env (nilai tidak dicetak)');
}
const acc = (await (await fetch(`${HORIZON}/accounts/${pub}`)).json()) as {
  balances: { asset_type: string; balance: string }[];
};
console.log('Sponsor G-address:', pub);
console.log('Saldo XLM:', acc.balances.find((b) => b.asset_type === 'native')?.balance);
