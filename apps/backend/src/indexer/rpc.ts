// Minimal raw JSON-RPC client for getEvents (we need the base64 XDR, not SDK-decoded values).
import type { RawEvent } from "./parse.js";

export interface EventsRequest { startLedger?: number; cursor?: string; filters: unknown[]; limit?: number }
export interface EventsResponse { events: RawEvent[]; cursor: string | null; latestLedger: number }
export interface EventsRpc {
  getEvents(req: EventsRequest): Promise<EventsResponse>;
  getLatestLedger(): Promise<number>;
}

export class HttpEventsRpc implements EventsRpc {
  constructor(private url: string, private timeoutMs = 15000) {}
  private async call(method: string, params?: unknown): Promise<any> {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), this.timeoutMs);
    try {
      const r = await fetch(this.url, { method: "POST", headers: { "content-type": "application/json" }, signal: ctl.signal, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const j: any = await r.json();
      if (j.error) throw new Error(`rpc ${method}: ${j.error.message ?? JSON.stringify(j.error)}`);
      return j.result;
    } finally { clearTimeout(t); }
  }
  async getEvents(req: EventsRequest): Promise<EventsResponse> {
    const { startLedger, cursor, filters, limit } = req;
    const pagination = { limit: limit ?? 200, ...(cursor ? { cursor } : {}) };
    const r = await this.call("getEvents", { ...(cursor ? {} : { startLedger }), filters, pagination });
    return { events: r.events ?? [], cursor: r.cursor ?? null, latestLedger: r.latestLedger };
  }
  async getLatestLedger() { return (await this.call("getLatestLedger")).sequence as number; }
}
