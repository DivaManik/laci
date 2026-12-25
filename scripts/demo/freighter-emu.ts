// Recording-script ONLY: answers the browser-wallet message protocol (what @stellar/freighter-api posts to window) from a key the SCRIPT holds,
// so the real, unmodified web app can be driven through its normal "Connect wallet -> Sign" screens on a live site.
// The key stays in Node (page.exposeFunction); the page only ever gets public addresses, signatures and signed XDRs.
// This is an emulation of the wallet, not a wallet: the video says so on screen. Nothing in the product code is changed or loosened.
import { createHash } from "node:crypto";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import type { Page } from "@playwright/test";

const PASSPHRASE = "Test SDF Network ; September 2015";

/** Installs the emulated wallet on a page (call before the first goto). `kp` never leaves Node. */
export async function installWalletEmulation(page: Page, kp: Keypair, log: (m: string) => void = () => {}) {
  await page.exposeFunction("__emuSignTx", (xdr: string) => {
    const tx = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
    tx.sign(kp);
    log("wallet emulation: signed a transaction");
    return tx.toXDR();
  });
  await page.exposeFunction("__emuSignMsg", (message: string) => {
    // SEP-53: sign sha256("Stellar Signed Message:\n" + message)
    const digest = createHash("sha256").update("Stellar Signed Message:\n" + message).digest();
    log("wallet emulation: signed a sign-in message");
    return Buffer.from(kp.sign(digest)).toString("base64");
  });
  // A plain string, not a function: tsx/esbuild would add helpers (__name) that do not exist in the page.
  await page.addInitScript(`(() => {
    const pk = ${JSON.stringify(kp.publicKey())};
    const reply = (id, body) => window.postMessage({ source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: id, ...body }, window.location.origin); // (sic) the wallet API's field name
    window.addEventListener("message", async (ev) => {
      const d = ev.data;
      if (ev.source !== window || !d || d.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      switch (d.type) {
        case "REQUEST_CONNECTION_STATUS": return reply(d.messageId, { isConnected: true });
        case "REQUEST_ALLOWED_STATUS": return reply(d.messageId, { isAllowed: true });
        case "REQUEST_ACCESS":
        case "REQUEST_PUBLIC_KEY": return reply(d.messageId, { publicKey: pk });
        case "REQUEST_NETWORK_DETAILS":
        case "REQUEST_NETWORK":
          return reply(d.messageId, { networkDetails: { network: "TESTNET", networkName: "Test Net", networkUrl: "https://horizon-testnet.stellar.org", networkPassphrase: ${JSON.stringify(PASSPHRASE)}, sorobanRpcUrl: "https://soroban-testnet.stellar.org" } });
        case "SUBMIT_TRANSACTION": return reply(d.messageId, { signedTransaction: await window.__emuSignTx(d.transactionXdr), signerAddress: pk });
        case "SUBMIT_BLOB": return reply(d.messageId, { signedBlob: await window.__emuSignMsg(d.blob), signerAddress: pk });
        default: return reply(d.messageId, { apiError: { code: -3, message: "not supported by the recording emulation: " + d.type } });
      }
    });
  })();`);
}
