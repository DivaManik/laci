import type { FastifyReply, FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";

/** MVP "demo auth": header x-api-key == MERCHANT_API_KEY (labelled as demo auth in README). SEP-10 is P2. */
export function apiKeyGuard(expected: string) {
  const exp = Buffer.from(expected);
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const got = Buffer.from(String(req.headers["x-api-key"] ?? ""));
    if (got.length !== exp.length || !timingSafeEqual(got, exp)) return reply.code(401).send({ error: "unauthorized" });
  };
}
