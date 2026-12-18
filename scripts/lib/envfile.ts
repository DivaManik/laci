// Tiny .env helpers for local setup scripts (the .env is gitignored; secrets never printed).
import { existsSync, readFileSync, writeFileSync } from "node:fs";

export const ENV_PATH = new URL("../../.env", import.meta.url);
export const readEnvFile = () => (existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "");
export function setEnvVar(name: string, value: string) {
  let env = readEnvFile(); const re = new RegExp(`^${name}=.*$`, "m");
  env = re.test(env) ? env.replace(re, `${name}=${value}`) : env + (env.endsWith("\n") || env === "" ? "" : "\n") + `${name}=${value}\n`;
  writeFileSync(ENV_PATH, env);
}
/** Value of NAME in the .env file ("" if missing/blank; inline "# comment" ignored). */
export function getEnvVar(name: string): string {
  return readEnvFile().match(new RegExp(`^${name}=([^#\\s]*)`, "m"))?.[1] ?? "";
}
