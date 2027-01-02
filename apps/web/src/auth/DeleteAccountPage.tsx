import type { PendingDeletionResponse } from "@ink/schemas";
import { useEffect, useRef, useState } from "react";
import { accountOf } from "../lib/account";
import { deletion } from "../lib/api";
import { readDeleteLink } from "../lib/deleteLink";
import { downloadAllWriting, exportDownloadMessage } from "../lib/export/downloadAll";
import { buffer } from "../lib/localSave";
import { deviceTimeZone, resolveSeasonSet } from "../lib/seasons";
import { supabase } from "../lib/supabase";
import { useDocumentTitle } from "../lib/useDocumentTitle";
import { Heading, InkHeader, LinkButton, MainButton, Message } from "./parts";

type Step = { kind: "checking" } | { kind: "check-error"; message: string } | { kind: "confirm"; pending: PendingDeletionResponse } | { kind: "done" } | { kind: "expired" };

const PROBLEMS = {
  offline: "You seem to be offline. Check your connection and try again.",
  unknown: "Something went wrong on our side. Nothing was deleted. Try again in a moment."
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// Where the link in the delete-account email lands, on any device, signed in or not. Opening it only
// shows what will go; deletion requires explicit confirmation.
export function DeleteAccountPage() {
  useDocumentTitle("Delete your account");
  // Read once from the #fragment (never sent to a server), then taken out of the address bar.
  const [token] = useState(() => readDeleteLink(window.location.hash));
  useEffect(() => {
    window.history.replaceState(null, "", window.location.pathname);
  }, []);

  const [step, setStep] = useState<Step>(token ? { kind: "checking" } : { kind: "expired" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // Signed in on this device as the same writer: the download is offered here too.
  const [signedInAs, setSignedInAs] = useState<{ userId: string; email: string; seasons: ReturnType<typeof accountOf>["seasons"] } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadMessage, setDownloadMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!token || step.kind !== "checking") return;
    let live = true;
    void deletion.check(token).then((answer) => {
      if (!live) return;
      if (answer.ok) return setStep({ kind: "confirm", pending: answer.value });
      if (answer.problem === "link-expired") return setStep({ kind: "expired" });
      setStep({ kind: "check-error", message: PROBLEMS[answer.problem] });
    });
    return () => { live = false; };
  }, [token, step.kind]);

  useEffect(() => {
    if (!token) return;
    let live = true;
    void supabase.auth.getSession().then(({ data }) => {
      const user = data.session?.user;
      if (live && user) setSignedInAs({ userId: user.id, email: user.email ?? "", seasons: accountOf(user).seasons });
    });
    return () => {
      live = false;
    };
  }, [token]);

  useEffect(() => {
    heading.current?.focus();
  }, [step.kind]);

  async function confirm() {
    if (busy || !token) return;
    setBusy(true);
    setMessage(null);
    const answer = await deletion.confirm(token);
    if (!answer.ok) {
      setBusy(false);
      if (answer.problem === "link-expired") return setStep({ kind: "expired" });
      return setMessage(PROBLEMS[answer.problem]);
    }
    if (pending) {
      const { data } = await supabase.auth.getSession();
      const user = data.session?.user;
      if (user?.email && user.email.toLowerCase() === pending.email.toLowerCase()) {
        const left = await buffer.unsynced(user.id).catch(() => []);
        await Promise.all(left.map((piece) => buffer.remove(piece.key).catch(() => undefined)));
        const current = await supabase.auth.getSession();
        if (current.data.session?.user.id === user.id) {
          await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        }
      }
    }
    setBusy(false);
    setStep({ kind: "done" });
  }

  async function downloadHere() {
    if (!signedInAs || downloading) return;
    setDownloading(true);
    setDownloadMessage("");
    try {
      const timeZone = deviceTimeZone();
      const result = await downloadAllWriting(timeZone, resolveSeasonSet(signedInAs.seasons, timeZone));
      setDownloadMessage(exportDownloadMessage(result));
    } catch {
      setDownloadMessage("Ink couldn’t make the download. Check your connection and try again.");
    } finally {
      setDownloading(false);
    }
  }

  const toInk = () => window.location.assign("/");
  const pending = step.kind === "confirm" ? step.pending : null;
  const sameWriter = !!pending && !!signedInAs && signedInAs.email.toLowerCase() === pending.email.toLowerCase();

  return (
    <div className="auth flex min-h-dvh flex-col items-center bg-auth-cream px-5 pt-8 pb-16 text-auth-ink">
      <main className="w-full max-w-[420px]">
        <InkHeader />
        <div aria-hidden="true" className="mb-6 mt-8 h-px w-full bg-auth-line">
          <div className={`h-0.5 w-9 ${step.kind === "done" ? "bg-auth-muted" : "bg-auth-accent"}`} />
        </div>
        {(step.kind === "checking" || step.kind === "check-error") && (
          <>
            <Heading ref={heading} tabIndex={-1}>Delete your Ink account</Heading>
            <div role="status">
              {step.kind === "check-error" ? <Message>{step.message}</Message> : <p className="mt-2.5 mb-0 text-auth-muted">Checking the link…</p>}
            </div>
            {step.kind === "check-error" && (
              <MainButton type="button" className="mt-6" onClick={() => setStep({ kind: "checking" })}>
                Try again
              </MainButton>
            )}
          </>
        )}
        {pending && (
          <>
            <Heading ref={heading} tabIndex={-1}>Delete your Ink account</Heading>
            <p className="mt-2.5 mb-0 font-medium [overflow-wrap:anywhere]">{pending.email}</p>
            <p className="mt-2 mb-0 text-auth-muted">
              {count(pending.pieces, "piece", "pieces")}
              {pending.pictures > 0 ? ` and ${count(pending.pictures, "picture", "pictures")}` : ""}, plus any saved PDFs and everything Ink remembers about your writing, go on
              every device. This can’t be undone.
            </p>
            {sameWriter && (
              <div className="mt-4">
                <LinkButton type="button" onClick={() => void downloadHere()} aria-disabled={downloading || undefined} aria-busy={downloading || undefined}>
                  {downloading ? "Getting your writing ready…" : "Download all my writing first"}
                </LinkButton>
                <div role="status" className="text-[13px] text-auth-muted">{downloadMessage}</div>
              </div>
            )}
            {message && <Message>{message}</Message>}
            <MainButton type="button" danger className="mt-6" busy={busy} onClick={() => void confirm()}>
              Permanently delete account
            </MainButton>
            <div className="mt-5">
              <LinkButton onClick={toInk} className="min-h-11 min-w-11">
                Keep my account
              </LinkButton>
            </div>
          </>
        )}
        {step.kind === "done" && (
          <>
            <Heading ref={heading} tabIndex={-1}>Your account is deleted</Heading>
            <p className="mt-3 mb-0 max-w-[34ch] text-[15px] leading-6 text-auth-muted">Everything you wrote here is gone, on every device. Thank you for writing with Ink.</p>
          </>
        )}
        {step.kind === "expired" && (
          <>
            <Heading ref={heading} tabIndex={-1}>This link can’t be used</Heading>
            <p className="mt-2.5 mb-0 text-auth-muted">A link works for 1 hour and only once. Nothing was deleted. Ask for a new one in Profile.</p>
            <MainButton type="button" className="mt-6" onClick={toInk}>
              Go to Ink
            </MainButton>
          </>
        )}
      </main>
    </div>
  );
}
