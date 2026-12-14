import type { FeedbackInput, FeedbackTopic } from "@ink/schemas";
import type { Mail } from "../account/mail.js";
import { escape, header, page, text, title } from "../emails/layout.js";

/** Fixed server-side recipient for all in-app feedback and research contact requests. */
export const FEEDBACK_RECIPIENT = "hello@withink.app";

const TOPIC_LABELS: Record<FeedbackTopic, { subject: string; label: string }> = {
  general: { subject: "[Ink Feedback · General]", label: "General feedback" },
  bug: { subject: "[Ink Feedback · Bug]", label: "Bug report" },
  feature: { subject: "[Ink Feedback · Feature]", label: "Feature suggestion" },
  echoes: { subject: "[Ink Feedback · Echoes]", label: "Echoes feedback" }
};

const RESEARCH_SUBJECT = "[Ink Research Volunteer]";

const REPLY_EMAIL_RE = /^[^\s@<>",;\\]+@[^\s@<>",;\\]+\.[^\s@<>",;\\]+$/;

/**
 * Validates a server-retrieved account email before placing it in Reply-To or the email body.
 * Rejects header-injection characters (CR, LF, NUL) and malformed addresses.
 */
export function normalizeReplyEmail(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  if (/[\r\n\0]/.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return null;
  if (!REPLY_EMAIL_RE.test(trimmed)) return null;
  return trimmed;
}

const escapeHtml = (value: string) => escape(value).replace(/'/g, "&#39;");
const toHtmlParagraphs = (value: string) => escapeHtml(value.replace(/\r\n?/g, "\n")).replace(/\n/g, "<br>");
const toPlainText = (value: string) => value.replace(/\r\n?/g, "\n");

/**
 * Builds the founder-bound email for authenticated feedback or voluntary research interest.
 * Never includes userId, pen name, writing, or diagnostic metadata.
 * Includes the registered email ONLY when explicit contact permission was granted.
 */
export function buildFeedbackEmail(input: FeedbackInput, replyEmail: string | null): Mail {
  const contactLine = replyEmail
    ? `Contact permission: Granted (${replyEmail})`
    : "Contact permission: Not granted (no email or account details included).";

  if (input.kind === "research") {
    const note = input.note?.trim() ?? "";
    const bodyLines = [
      "A signed-in Ink writer volunteered to hear about optional writer research.",
      "",
      ...(note ? ["Optional note:", toPlainText(note), ""] : []),
      contactLine,
      "Note: This is an expression of interest to be contacted, not informed study consent. Send the writer study packet and obtain separate informed consent before any study begins."
    ];
    const htmlRows = [
      header(),
      title("Writer research volunteer"),
      text("A signed-in Ink writer volunteered to hear about optional writer research.", { padding: "12px 32px 16px 32px" }),
      ...(note
        ? [
            text("<strong>Optional note</strong>", { padding: "0 32px 4px 32px", size: 15, quiet: true }),
            text(toHtmlParagraphs(note), { padding: "0 32px 20px 32px" })
          ]
        : []),
      text(escapeHtml(contactLine), { padding: "0 32px 12px 32px", size: 15, quiet: true }),
      text(
        "Note: This is an expression of interest to be contacted, not informed study consent. Send the writer study packet and obtain separate informed consent before any study begins.",
        { padding: "0 32px 24px 32px", size: 15, quiet: true }
      )
    ];
    return {
      to: FEEDBACK_RECIPIENT,
      subject: RESEARCH_SUBJECT,
      text: bodyLines.join("\n"),
      html: page(htmlRows),
      ...(replyEmail ? { replyTo: replyEmail } : {})
    };
  }

  const meta = TOPIC_LABELS[input.topic];
  const bodyLines = [
    `Topic: ${meta.label}`,
    "",
    toPlainText(input.message),
    "",
    contactLine
  ];
  const htmlRows = [
    header(),
    title(escapeHtml(meta.label)),
    text(toHtmlParagraphs(input.message), { padding: "14px 32px 20px 32px" }),
    text(escapeHtml(contactLine), { padding: "0 32px 24px 32px", size: 15, quiet: true })
  ];
  return {
    to: FEEDBACK_RECIPIENT,
    subject: meta.subject,
    text: bodyLines.join("\n"),
    html: page(htmlRows),
    ...(replyEmail ? { replyTo: replyEmail } : {})
  };
}
