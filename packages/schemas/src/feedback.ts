import { z } from "zod";

export const FEEDBACK_TOPICS = ["general", "bug", "feature", "echoes"] as const;
export type FeedbackTopic = (typeof FEEDBACK_TOPICS)[number];

export const FEEDBACK_MESSAGE_MIN = 5;
export const FEEDBACK_MESSAGE_MAX = 3000;
export const RESEARCH_NOTE_MAX = 1000;

/**
 * Authenticated in-app feedback or voluntary research contact request.
 * Strict object validation rejects unexpected fields so private writing or account
 * metadata cannot slip through the API boundary.
 */
export const feedbackInput = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("feedback"),
      topic: z.enum(FEEDBACK_TOPICS),
      message: z.string().trim().min(FEEDBACK_MESSAGE_MIN).max(FEEDBACK_MESSAGE_MAX),
      allowContact: z.boolean()
    })
    .strict(),
  z
    .object({
      kind: z.literal("research"),
      note: z.string().trim().max(RESEARCH_NOTE_MAX).optional(),
      allowContact: z.literal(true)
    })
    .strict()
]);

export type FeedbackInput = z.infer<typeof feedbackInput>;
