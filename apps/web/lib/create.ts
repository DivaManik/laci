// Progress of the create-treasury call: one line per backend step.
import type { CreateStep } from "./api";

export const CREATE_STEPS = ["Fund your account", "Add USDC to your account", "Deploy your treasury", "Open your store"];
type S = "todo" | "active" | "done" | "error";
const ORDER: CreateStep["id"][] = ["account", "trustline", "deploy", "register"];

/** null = the first call is running (the account step is active). Otherwise: done steps are done, the first unfinished one is active. */
export function createStates(steps: CreateStep[] | null): S[] {
  if (!steps) return ["active", "todo", "todo", "todo"];
  const st = ORDER.map((id) => steps.find((s) => s.id === id)?.state ?? "todo");
  let active = false;
  return st.map((s): S => { if (s === "done") return "done"; if (!active) { active = true; return "active"; } return "todo"; });
}
