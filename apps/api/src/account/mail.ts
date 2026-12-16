export type Mail = { to: string; subject: string; text: string; html: string; replyTo?: string };

/** Sends account and operator emails. */
export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export const SENDER = "Ink <hello@withink.app>";

const hasLineBreak = (value: string) => /[\r\n\0]/.test(value);

/** Resend, the same service and sender as the sign-in emails. */
export function resendMailer(apiKey: string, from = SENDER): Mailer {
  return {
    async send(mail) {
      if (hasLineBreak(mail.to) || hasLineBreak(mail.subject) || (mail.replyTo && hasLineBreak(mail.replyTo))) {
        throw new Error("Refused email with unsafe header characters");
      }
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [mail.to],
          subject: mail.subject,
          text: mail.text,
          html: mail.html,
          ...(mail.replyTo ? { reply_to: mail.replyTo } : {})
        })
      });
      if (!res.ok) throw new Error(`The email service refused the email (${res.status})`);
    }
  };
}

/** Captures local development mail in the inbox provided by Supabase CLI. */
export function mailpitMailer(): Mailer {
  return {
    async send({ to, subject, text, html, replyTo }) {
      const response = await fetch("http://127.0.0.1:54324/api/v1/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
        body: JSON.stringify({
          From: { Email: "ink@local.test", Name: "Ink" },
          To: [{ Email: to }],
          Subject: subject,
          Text: text,
          HTML: html,
          ...(replyTo ? { ReplyTo: [{ Email: replyTo }] } : {})
        })
      });
      if (!response.ok) throw new Error(`Mailpit could not capture the email (${response.status})`);
    }
  };
}

/**
 * Development without an email key: the email is printed in the terminal that runs the API, never
 * written to the log file. Only `pnpm dev` uses it.
 */
export function terminalMailer(): Mailer {
  return {
    async send(mail) {
      const replyHeader = mail.replyTo ? `Reply-To: ${mail.replyTo}\n` : "";
      process.stdout.write(`\n--- Email to ${mail.to}: ${mail.subject} ---\n${replyHeader}${mail.text}\n--- End of email ---\n\n`);
    }
  };
}

/** Kept in memory: for tests. */
export function memoryMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    async send(mail) {
      sent.push(mail);
    }
  };
}

/** No way to send email: asking for the link answers that Ink can't send email right now. */
export const noMailer: Mailer = {
  async send() {
    throw new Error("No email service is set up");
  }
};
