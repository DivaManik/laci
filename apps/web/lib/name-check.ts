// Live "is this business name free?" for Register and Settings (spec 8.7). Debounced; a late answer for an older text is dropped.
// "error" (registry/API unreachable) does not block the form: the backend and the contract refuse a duplicate anyway.
import { useEffect, useState } from "react";
import { normalizeName } from "@laci/shared";
import { api, ApiError } from "./api";
import { cleanName, nameError } from "./shop-name";

export type NameState = "idle" | "checking" | "available" | "taken" | "error";

/** `skipIf`: the typed name is already ours (e.g. the current name of the shop being renamed): nothing to check. */
export function useNameAvailability(raw: string, skipIf?: (cleaned: string) => boolean, delayMs = 350): NameState {
  const key = cleanName(raw);
  const skip = nameError(raw) !== "" || normalizeName(key) === null || (skipIf?.(key) ?? false);
  const [res, setRes] = useState<{ key: string; state: NameState } | null>(null);
  useEffect(() => {
    if (skip) return;
    let live = true;
    const t = setTimeout(() => {
      api.nameAvailable(key)
        .then((available) => live && setRes({ key, state: available ? "available" : "taken" }))
        .catch((e) => { if (live) setRes({ key, state: e instanceof ApiError && e.status === 400 ? "idle" : "error" }); });
    }, delayMs);
    return () => { live = false; clearTimeout(t); };
  }, [key, skip, delayMs]);
  if (skip) return "idle";
  return res && res.key === key ? res.state : "checking";
}
