export const AUTH_RESEND_SECONDS = 60;

/** Minutes and seconds for the code and password-link resend countdowns. */
export function formatAuthWait(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
