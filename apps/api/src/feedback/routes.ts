import { feedbackInput } from "@ink/schemas";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Mailer } from "../account/mail.js";
import { tooMany, type RateLimits } from "../rate-limit.js";
import { buildFeedbackEmail, normalizeReplyEmail } from "./emails.js";
import { createFeedbackGuard, feedbackDedupeKey, type DeliveryResult, type FeedbackGuard } from "./guard.js";

export type FeedbackDeps = {
  mailer: Mailer;
  /** Server-side lookup of the signed-in writer's registered email. Called ONLY when allowContact is true. */
  emailOf: (userId: string) => Promise<string | null>;
  /** Safe operational kill switch to disable feedback delivery without touching auth or deletion. */
  enabled?: boolean;
  /** Optional custom guard (defaults to 30/day global safeguard and 5-minute bounded dedupe). */
  guard?: FeedbackGuard;
};

const unavailable = (reply: FastifyReply) =>
  reply.code(503).send({ error: "feedback_unavailable", message: "Ink can't accept feedback right now. Try again later." });

const quotaReached = (reply: FastifyReply) =>
  reply.header("Retry-After", "3600").code(429).send({ error: "feedback_quota_reached", message: "Ink has reached its daily feedback limit. Try again tomorrow." });

export function registerFeedbackRoutes(app: FastifyInstance, deps: FeedbackDeps, limits: RateLimits) {
  const guard = deps.guard ?? createFeedbackGuard();

  app.post("/api/feedback", async (request, reply) => {
    if (deps.enabled === false) return unavailable(reply);

    const parsed = feedbackInput.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_input", message: "Check your feedback and try again." });
    }
    const input = parsed.data;
    const dedupeKey = feedbackDedupeKey(request.userId, input);

    if (guard.isDelivered(dedupeKey)) {
      return reply.code(204).send();
    }

    let pending = guard.getInFlight(dedupeKey);
    if (!pending) {
      if (!guard.canTrackInFlight(dedupeKey)) return unavailable(reply);
      pending = (async (): Promise<DeliveryResult> => {
        if (!(await limits.allow(request.userId, "feedback"))) return { status: "rate-limited" };
        if (!guard.reserveGlobal()) return { status: "quota-reached" };

        let replyEmail: string | null = null;
        if (input.allowContact) {
          const rawEmail = await deps.emailOf(request.userId);
          if (!rawEmail) {
            guard.releaseGlobal();
            return { status: "failed", code: 404, error: "not_found", message: "This account doesn't exist." };
          }
          replyEmail = normalizeReplyEmail(rawEmail);
          if (!replyEmail) {
            guard.releaseGlobal();
            request.log.warn({ code: "feedback_contact_email_invalid" }, "Feedback contact email rejected");
            return { status: "failed", code: 503, error: "contact_email_invalid", message: "Ink couldn't use your account email for follow-up." };
          }
        }

        const mail = buildFeedbackEmail(input, replyEmail);
        try {
          await deps.mailer.send(mail);
        } catch {
          guard.releaseGlobal();
          // Sanitized operational error code only: never log request body, message hash, email, or arbitrary provider error text.
          request.log.error({ code: "feedback_delivery_failed" }, "Feedback email delivery failed");
          return { status: "failed", code: 503, error: "email_unavailable", message: "Ink can't send feedback right now. Try again later." };
        }

        guard.markDelivered(dedupeKey);
        return { status: "delivered" };
      })();
      guard.trackInFlight(dedupeKey, pending);
    }

    const outcome = await pending;
    if (outcome.status === "rate-limited") return tooMany(reply);
    if (outcome.status === "quota-reached") return quotaReached(reply);
    if (outcome.status === "delivered") return reply.code(204).send();
    return reply.code(outcome.code).send({ error: outcome.error, message: outcome.message });
  });
}
