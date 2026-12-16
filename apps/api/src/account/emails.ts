import { BUTTON, button, escape, letter, letterNote, letterSignature, letterText, letterTitle } from "../emails/layout.js";
import type { Mail } from "./mail.js";

/** The email with the link that opens the page where the writer deletes their account. */
export function deleteLinkEmail(to: string, link: string): Mail {
  const html = letter([
    letterTitle("Delete your Ink account"),
    letterText(`You asked to delete the Ink account for ${escape(to)}. Open the link below, on any device, to finish.`, "0 32px 20px"),
    button(escape(link), "Delete my account", BUTTON.danger),
    letterNote("Nothing is deleted until you confirm on that page. The link works for 1 hour and only once."),
    letterNote("If this wasn't you, ignore this email. Your account stays as it is.", "0 32px 24px"),
    letterSignature()
  ]);
  const plain = [
    "Delete your Ink account",
    "",
    `You asked to delete the Ink account for ${to}. Open this link, on any device, to finish:`,
    link,
    "",
    "Nothing is deleted until you confirm on that page. The link works for 1 hour and only once.",
    "If this wasn't you, ignore this email. Your account stays as it is.",
    "",
    "Naveen, Ink"
  ].join("\n");
  return { to, subject: "Delete your Ink account", text: plain, html };
}

/** The note sent once the account is gone. */
export function deletedEmail(to: string): Mail {
  const html = letter([
    letterTitle("Your account is deleted"),
    letterText("Your writing, your pictures and everything Ink remembered about them are gone, on every device.", "0 32px 20px"),
    letterText("Thank you for writing with Ink.", "0 32px 24px"),
    letterSignature()
  ]);
  const plain = [
    "Your account is deleted",
    "",
    "Your writing, your pictures and everything Ink remembered about them are gone, on every device.",
    "",
    "Thank you for writing with Ink.",
    "",
    "Naveen, Ink"
  ].join("\n");
  return { to, subject: "Your Ink account is deleted", text: plain, html };
}
