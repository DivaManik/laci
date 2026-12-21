// Progress of the create-treasury call: one line per backend step, plus the Cash rules picked on the create screen.
import { STROOPS, presetParams, type PresetName } from "@laci/shared";
import type { CreateStep } from "./api";
import { fmtNum } from "./format";

export const CREATE_STEPS = ["Fund your account", "Add USDC to your account", "Deploy your treasury", "Open your store"];
/** Only when Autopilot is Off: the owner signs set_paused(true) so the store starts paused. */
export const PAUSE_STEP = "Pause autopilot";
type S = "todo" | "active" | "done" | "error";
const ORDER: CreateStep["id"][] = ["account", "trustline", "deploy", "register", "pause"];

/** null = the first call is running (the account step is active). Otherwise: done steps are done, the first unfinished one is active. `withPause` adds the 5th step. */
export function createStates(steps: CreateStep[] | null, withPause = false): S[] {
  const order = withPause ? ORDER : ORDER.slice(0, 4);
  if (!steps) return order.map((_, i): S => (i === 0 ? "active" : "todo"));
  const st = order.map((id) => steps.find((s) => s.id === id)?.state ?? "todo");
  let active = false;
  return st.map((s): S => { if (s === "done") return "done"; if (!active) { active = true; return "active"; } return "todo"; });
}

/** Presets offered when creating a store (Custom stays in Settings). */
export const CREATE_PRESETS: { value: PresetName; label: string }[] = [
  { value: "conservative", label: "Conservative" }, { value: "balanced", label: "Balanced" }, { value: "aggressive", label: "Aggressive" },
];
export const DEFAULT_CREATE_PRESET: PresetName = "balanced";
export const DEFAULT_CREATE_WEEKLY = "500";
export const WEEKLY_ERROR = "Whole USDC, 1 to 999,999,999.";

/** Weekly spending text -> the whole-USDC string the backend takes ("1,000" -> "1000"), or null. Same rule as POST /treasury/create: digits only, 1..999,999,999. */
export function parseWeeklyWhole(s: string): string | null {
  const t = s.replace(/[,\s]/g, "");
  if (!/^\d{1,9}$/.test(t)) return null;
  const n = BigInt(t);
  return n > 0n ? n.toString() : null;
}

/** One line under the inputs, from the shared preset maths (the same numbers the contract gets): "Keep 500 · Save above 750". */
export function rulesLine(preset: PresetName, weeklyWhole: string | null): string {
  if (weeklyWhole === null) return "";
  const p = presetParams(preset, BigInt(weeklyWhole) * STROOPS);
  return `Keep ${fmtNum(p.target_op)} · Save above ${fmtNum(p.sweep_above)}`;
}
