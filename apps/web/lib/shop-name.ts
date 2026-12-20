// Business-name rules shared by Register and Settings (2–50 characters after collapsing spaces; same limit as the contract UI).
export const cleanName = (s: string) => s.replace(/\s+/g, " ").trim();
export function nameError(raw: string): string {
  const n = cleanName(raw);
  return !n ? "Enter your business name." : n.length < 2 ? "Use at least 2 characters." : n.length > 50 ? "Use 50 characters or fewer." : "";
}
export const PENDING_NAME = "laci_pending_name";
