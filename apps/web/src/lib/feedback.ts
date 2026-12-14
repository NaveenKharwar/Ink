import {
  FEEDBACK_MESSAGE_MAX,
  FEEDBACK_MESSAGE_MIN,
  RESEARCH_NOTE_MAX,
  feedbackInput,
  type FeedbackInput,
  type FeedbackTopic
} from "@ink/schemas";

type StatusError = { status: number; code: string };
const isStatusError = (err: unknown): err is StatusError =>
  typeof err === "object" &&
  err !== null &&
  typeof (err as Partial<StatusError>).status === "number" &&
  typeof (err as Partial<StatusError>).code === "string";

export type FeedbackTab = "feedback" | "research";

export const FEEDBACK_TOPIC_OPTIONS: ReadonlyArray<{ value: FeedbackTopic; label: string; sub?: string }> = [
  { value: "general", label: "General feedback" },
  { value: "bug", label: "Bug report" },
  { value: "feature", label: "Feature suggestion" },
  { value: "echoes", label: "Echoes feedback", sub: "Related, Forgotten, and Loose lines" }
];

export type FeedbackDraft = {
  topic: FeedbackTopic;
  message: string;
  allowContact: boolean;
};

export type ResearchDraft = {
  note: string;
  allowContact: boolean;
};

export const INITIAL_FEEDBACK_DRAFT: FeedbackDraft = {
  topic: "general",
  message: "",
  allowContact: false
};

export const INITIAL_RESEARCH_DRAFT: ResearchDraft = {
  note: "",
  allowContact: false
};

export type DraftValidation =
  | { ok: true; payload: FeedbackInput }
  | { ok: false; message: string };

/**
 * Validates the active tab's draft against the shared strict Zod schema.
 * Keeps feedback and research consent strictly separate and never includes email or account data.
 */
export function buildFeedbackPayload(tab: "feedback", draft: FeedbackDraft): DraftValidation;
export function buildFeedbackPayload(tab: "research", draft: ResearchDraft): DraftValidation;
export function buildFeedbackPayload(tab: FeedbackTab, draft: FeedbackDraft | ResearchDraft): DraftValidation {
  if (tab === "feedback") {
    const d = draft as FeedbackDraft;
    const trimmed = d.message.trim();
    if (trimmed.length < FEEDBACK_MESSAGE_MIN) {
      return { ok: false, message: `Write at least ${FEEDBACK_MESSAGE_MIN} characters so Ink knows how to help.` };
    }
    if (trimmed.length > FEEDBACK_MESSAGE_MAX) {
      return { ok: false, message: `Keep your message under ${FEEDBACK_MESSAGE_MAX} characters.` };
    }
    const parsed = feedbackInput.safeParse({
      kind: "feedback",
      topic: d.topic,
      message: trimmed,
      allowContact: d.allowContact
    });
    if (!parsed.success) return { ok: false, message: "Check your feedback and try again." };
    return { ok: true, payload: parsed.data };
  }

  const d = draft as ResearchDraft;
  if (!d.allowContact) {
    return { ok: false, message: "Please allow contact by email so Naveen can send the study details." };
  }
  const trimmed = d.note.trim();
  if (trimmed.length > RESEARCH_NOTE_MAX) {
    return { ok: false, message: `Keep your note under ${RESEARCH_NOTE_MAX} characters.` };
  }
  const parsed = feedbackInput.safeParse({
    kind: "research",
    ...(trimmed ? { note: trimmed } : {}),
    allowContact: true
  });
  if (!parsed.success) return { ok: false, message: "Check your note and try again." };
  return { ok: true, payload: parsed.data };
}

/**
 * Maps API and network errors to calm, actionable copy while preserving the writer's draft.
 */
export function feedbackErrorMessage(err: unknown): string {
  if (isStatusError(err)) {
    if (err.status === 401) return "Your session has expired. Sign in again to send feedback.";
    if (err.status === 429 && err.code === "feedback_quota_reached") {
      return "Ink has reached its daily feedback limit. Try again tomorrow.";
    }
    if (err.status === 429) return "You’ve sent a few notes recently. Wait a while and try again.";
    if (err.status === 404) {
      return "Ink couldn’t find your account email for follow-up. Try again later or leave contact unchecked.";
    }
    if (err.status === 503 && err.code === "contact_email_invalid") {
      return "Ink couldn’t use your account email for follow-up. Try leaving contact unchecked.";
    }
    if (err.status === 503) return "Ink can’t send feedback right now. Try again later.";
    if (err.status === 400) return "Check your message and try again.";
    return "Something went wrong on our side. Your note is still here—try again in a moment.";
  }
  return "You seem to be offline. Check your connection and try again.";
}
