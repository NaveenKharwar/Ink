import { z } from "zod";

export const onboardingStoredStatus = z.enum(["completed", "skipped", "legacy"]);
export type OnboardingStoredStatus = z.infer<typeof onboardingStoredStatus>;

export const onboardingCompletionStatus = z.enum(["completed", "skipped"]);
export type OnboardingCompletionStatus = z.infer<typeof onboardingCompletionStatus>;

export const onboardingStateResponse = z.object({
  completed: z.boolean(),
  status: onboardingStoredStatus.nullable()
});
export type OnboardingStateResponse = z.infer<typeof onboardingStateResponse>;

export const completeOnboardingInput = z
  .object({
    status: onboardingCompletionStatus
  })
  .strict();
export type CompleteOnboardingInput = z.infer<typeof completeOnboardingInput>;
