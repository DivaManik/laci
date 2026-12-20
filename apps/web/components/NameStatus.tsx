import { Ico } from "@/components/ui";
import type { NameState } from "@/lib/name-check";

/** One short line under the name input: checking / available / taken. Nothing for idle and error (the server still refuses duplicates). */
export function NameStatus({ state, id }: { state: NameState; id: string }) {
  return (
    <p className={`name-status${state === "taken" ? " taken" : ""}`} id={id} data-testid="name-status" data-state={state} role="status" aria-live="polite">
      {state === "checking" ? "Checking…" : state === "available" ? <><span className="ok-ico"><Ico name="tick" /></span>Available</> : state === "taken" ? "Name already taken" : null}
    </p>
  );
}
