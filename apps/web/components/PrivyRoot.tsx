"use client";
// Privy login (Google / email). Mounted only when NEXT_PUBLIC_PRIVY_APP_ID is set. Wallets are created on the Stellar chain after login
// (createOnLogin only exists for Ethereum/Solana) and are USER-owned: signing happens in the browser through Privy's iframe, never on our server.
import { useEffect, useRef, type ReactNode } from "react";
import { PrivyProvider, useLogin, usePrivy } from "@privy-io/react-auth";
import { useCreateWallet, useSignRawHash } from "@privy-io/react-auth/extended-chains";
import { setPrivyApi } from "@/lib/wallet/privy-bridge";

type LinkedWallet = { type?: string; chainType?: string; address?: string };
const stellarOf = (user: { linkedAccounts?: unknown[] } | null | undefined): string | null =>
  ((user?.linkedAccounts ?? []) as LinkedWallet[]).find((a) => a.type === "wallet" && a.chainType === "stellar")?.address ?? null;

function Bridge() {
  const { ready, authenticated, user, logout, getAccessToken } = usePrivy();
  // login() has no promise of its own: settle one from the onComplete / onError callbacks (onError fires when the user closes the modal)
  const pending = useRef<{ resolve: () => void; reject: (e: unknown) => void } | null>(null);
  const { login } = useLogin({ onComplete: () => { pending.current?.resolve(); pending.current = null; }, onError: (e) => { pending.current?.reject(e); pending.current = null; } });
  const { createWallet } = useCreateWallet();
  const { signRawHash } = useSignRawHash();
  useEffect(() => {
    setPrivyApi({
      ready, authenticated,
      login: () => new Promise<void>((resolve, reject) => { pending.current = { resolve, reject }; login({ loginMethods: ["google", "email"] }); }),
      logout: () => logout(),
      getAccessToken: () => getAccessToken(),
      stellarAddress: () => stellarOf(user),
      createStellarWallet: async () => {
        const { user: u, wallet } = await createWallet({ chainType: "stellar" });
        return stellarOf(u) ?? (wallet as { address: string }).address;
      },
      signRawHash: async (address, hash) => (await signRawHash({ address, chainType: "stellar", hash })).signature,
    });
  }, [ready, authenticated, user, login, logout, getAccessToken, createWallet, signRawHash]);
  return null;
}

export function PrivyRoot({ appId, children }: { appId: string; children: ReactNode }) {
  return (
    <PrivyProvider appId={appId} config={{
      loginMethods: ["google", "email"],
      appearance: { theme: "light", accentColor: "#B4F03C", showWalletLoginFirst: false },
      embeddedWallets: { showWalletUIs: false }, // Laci's own review dialog is the only confirmation screen
    }}>
      <Bridge />
      {children}
    </PrivyProvider>
  );
}
