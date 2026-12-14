import assert from "node:assert/strict";
import { test } from "node:test";
import {
  INITIAL_FEEDBACK_DRAFT,
  INITIAL_RESEARCH_DRAFT,
  buildFeedbackPayload,
  feedbackErrorMessage
} from "./feedback";

test("feedback and research defaults start with contact permission unchecked", () => {
  assert.equal(INITIAL_FEEDBACK_DRAFT.allowContact, false);
  assert.equal(INITIAL_RESEARCH_DRAFT.allowContact, false);
});

test("buildFeedbackPayload accepts Unicode scripts and omits email or account fields", () => {
  const result = buildFeedbackPayload("feedback", {
    topic: "echoes",
    message: "  बारिश वाली कविता के साथ पुरानी पंक्तियाँ मिलीं।  ",
    allowContact: false
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.payload, {
    kind: "feedback",
    topic: "echoes",
    message: "बारिश वाली कविता के साथ पुरानी पंक्तियाँ मिलीं।",
    allowContact: false
  });
  assert.equal("email" in result.payload, false);
});

test("buildFeedbackPayload validates message bounds and keeps research consent mandatory", () => {
  assert.equal(buildFeedbackPayload("feedback", { topic: "general", message: "Hi", allowContact: false }).ok, false);
  assert.equal(buildFeedbackPayload("feedback", { topic: "general", message: "a".repeat(3001), allowContact: false }).ok, false);

  const researchDenied = buildFeedbackPayload("research", { note: "Hindi and English", allowContact: false });
  assert.equal(researchDenied.ok, false);

  const researchOk = buildFeedbackPayload("research", { note: "  Hindi and English  ", allowContact: true });
  assert.equal(researchOk.ok, true);
  if (researchOk.ok) {
    assert.deepEqual(researchOk.payload, { kind: "research", note: "Hindi and English", allowContact: true });
  }

  const researchEmptyNote = buildFeedbackPayload("research", { note: "   ", allowContact: true });
  assert.equal(researchEmptyNote.ok, true);
  if (researchEmptyNote.ok) {
    assert.deepEqual(researchEmptyNote.payload, { kind: "research", allowContact: true });
  }
});

test("feedbackErrorMessage maps auth, rate-limit, quota, email, mailer, and offline failures", () => {
  assert.match(feedbackErrorMessage({ status: 401, code: "unauthorized" }), /session has expired/i);
  assert.match(feedbackErrorMessage({ status: 429, code: "feedback_quota_reached" }), /daily feedback limit/i);
  assert.match(feedbackErrorMessage({ status: 429, code: "too_many_requests" }), /Wait a while/i);
  assert.match(feedbackErrorMessage({ status: 404, code: "not_found" }), /account email/i);
  assert.match(feedbackErrorMessage({ status: 503, code: "contact_email_invalid" }), /account email/i);
  assert.match(feedbackErrorMessage({ status: 503, code: "email_unavailable" }), /can’t send feedback right now/i);
  assert.match(feedbackErrorMessage({ status: 400, code: "invalid_input" }), /Check your message/i);
  assert.match(feedbackErrorMessage(new TypeError("Failed to fetch")), /offline/i);
});
