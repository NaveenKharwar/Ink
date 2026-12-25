import { FEEDBACK_MESSAGE_MAX, RESEARCH_NOTE_MAX, type FeedbackInput } from "@ink/schemas";
import { useRef, useState } from "react";
import { feedback as feedbackApi } from "../lib/api";
import {
  FEEDBACK_TOPIC_OPTIONS,
  INITIAL_FEEDBACK_DRAFT,
  INITIAL_RESEARCH_DRAFT,
  buildFeedbackPayload,
  feedbackErrorMessage,
  type FeedbackDraft,
  type FeedbackTab,
  type ResearchDraft
} from "../lib/feedback";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { MenuRow } from "../ui/MenuRow";
import { RadioMark } from "../ui/RadioMark";
import { CheckCircleIcon } from "./icons";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

type Props = {
  wide: boolean;
  onClose: () => void;
  /** Optional injection for tests; defaults to the authenticated API client. */
  send?: (input: FeedbackInput) => Promise<void>;
};

type SubmitState =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "sent"; tab: FeedbackTab }
  | { kind: "failed"; message: string };

/**
 * Quiet, native dialog opened from Profile -> "Help improve Ink".
 * Keeps ordinary feedback and optional writer research volunteering strictly separate,
 * never asks for manual email input, and preserves the writer's text on failure.
 */
export function FeedbackDialog({ wide, onClose, send = feedbackApi.send }: Props) {
  const [tab, setTab] = useState<FeedbackTab>("feedback");
  const [feedbackDraft, setFeedbackDraft] = useState<FeedbackDraft>(INITIAL_FEEDBACK_DRAFT);
  const [researchDraft, setResearchDraft] = useState<ResearchDraft>(INITIAL_RESEARCH_DRAFT);
  const [status, setStatus] = useState<SubmitState>({ kind: "idle" });
  const inFlight = useRef(false);

  const switchTab = (next: FeedbackTab) => {
    if (inFlight.current || next === tab) return;
    setTab(next);
    if (status.kind === "failed") setStatus({ kind: "idle" });
  };

  const submit = async () => {
    if (inFlight.current || status.kind === "sent") return;
    const validated =
      tab === "feedback"
        ? buildFeedbackPayload("feedback", feedbackDraft)
        : buildFeedbackPayload("research", researchDraft);
    if (!validated.ok) {
      setStatus({ kind: "failed", message: validated.message });
      return;
    }

    inFlight.current = true;
    setStatus({ kind: "sending" });
    try {
      await send(validated.payload);
      setStatus({ kind: "sent", tab });
    } catch (err) {
      setStatus({ kind: "failed", message: feedbackErrorMessage(err) });
    } finally {
      inFlight.current = false;
    }
  };

  const sending = status.kind === "sending";

  return (
    <Dialog
      title={status.kind === "sent" ? "Thank you" : "Help improve Ink"}
      focusTitle
      native
      wide={wide}
      onClose={onClose}
      className="w-[520px] h-auto"
    >
      <div className="min-h-0 overflow-y-auto px-[var(--page-gutter)] pt-5 pb-6 text-[14px] leading-[21px] wide:px-6">
        {status.kind === "sent" ? (
          <div>
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 shrink-0 text-accent">
                <CheckCircleIcon size={18} />
              </span>
              <p className="m-0">
                {status.tab === "feedback"
                  ? "Your feedback has been sent. Thank you for taking the time to share it."
                  : "Your interest has been sent. Naveen will email you the study details and separate informed consent before anything begins."}
              </p>
            </div>
            <Button look="main" className="mt-5" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <div role="tablist" aria-label="Feedback options" className="flex gap-1.5 border-b border-line pb-3">
              <TabButton id="tab-feedback" panelId="panel-feedback" selected={tab === "feedback"} disabled={sending} onClick={() => switchTab("feedback")}>
                Send feedback
              </TabButton>
              <TabButton id="tab-research" panelId="panel-research" selected={tab === "research"} disabled={sending} onClick={() => switchTab("research")}>
                Writer research
              </TabButton>
            </div>

            {tab === "feedback" ? (
              <div id="panel-feedback" role="tabpanel" aria-labelledby="tab-feedback" className="mt-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  <fieldset className="m-0 min-w-0 border-0 p-0">
                    <legend className="p-0 font-semibold">Topic</legend>
                    <div className="mt-2 flex flex-col gap-1">
                      {FEEDBACK_TOPIC_OPTIONS.map((option) => {
                        const checked = feedbackDraft.topic === option.value;
                        return (
                          <label
                            key={option.value}
                            className={`relative -mx-2.5 flex min-h-11 cursor-pointer items-start gap-3 rounded-md px-2.5 py-2 transition-colors duration-150 hover:bg-row-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent motion-reduce:transition-none ${checked ? "bg-surface-hover" : ""}`}
                          >
                            <input
                              type="radio"
                              name="feedback-topic"
                              value={option.value}
                              checked={checked}
                              disabled={sending}
                              onChange={() => setFeedbackDraft((d) => ({ ...d, topic: option.value }))}
                              className="peer sr-only top-1/2 left-2.5"
                            />
                            <span className="mt-[2px]">
                              <RadioMark checked={checked} />
                            </span>
                            <span>
                              <span className="block font-medium">{option.label}</span>
                              {option.sub && <span className="block text-[13px] leading-[18px] text-ink-muted">{option.sub}</span>}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>

                  <div className="mt-4">
                    <label htmlFor="feedback-message" className="block font-semibold">
                      Message
                    </label>
                    <p id="feedback-message-help" className="mt-1 mb-0 text-[13px] leading-[18px] text-ink-muted">
                      Write in any language. Please don’t paste private writing you don’t want to share.
                    </p>
                    <textarea
                      id="feedback-message"
                      rows={4}
                      maxLength={FEEDBACK_MESSAGE_MAX}
                      disabled={sending}
                      value={feedbackDraft.message}
                      aria-describedby="feedback-message-help"
                      placeholder="What happened, or what would help?"
                      onChange={(e) => {
                        const next = e.target.value;
                        setFeedbackDraft((d) => ({ ...d, message: next }));
                        if (status.kind === "failed") setStatus({ kind: "idle" });
                      }}
                      className={`mt-2 box-border w-full resize-y rounded-md border border-ink-subtle bg-surface px-3 py-2.5 font-sans text-[14px] leading-[21px] text-ink placeholder:text-ink-muted ${focusRing}`}
                    />
                  </div>

                  <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-2.5 py-1">
                    <input
                      type="checkbox"
                      checked={feedbackDraft.allowContact}
                      disabled={sending}
                      onChange={(e) => setFeedbackDraft((d) => ({ ...d, allowContact: e.target.checked }))}
                      className={`mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)] ${focusRing}`}
                    />
                    <span>
                      <span className="block font-medium">You may contact me about this feedback.</span>
                      <span className="block text-[13px] leading-[18px] text-ink-muted">
                        Optional. If checked, Ink includes your registered email so Naveen can reply. Otherwise no email or account details are included.
                      </span>
                    </span>
                  </label>

                  <div role="alert" className={status.kind === "failed" ? "mt-3 text-[13px] leading-[18px] text-danger" : undefined}>
                    {status.kind === "failed" && status.message}
                  </div>

                  <div className="mt-5 flex items-center gap-3">
                    <Button type="submit" look="main" busy={sending}>
                      Send feedback
                    </Button>
                  </div>
                </form>
              </div>
            ) : (
              <div id="panel-research" role="tabpanel" aria-labelledby="tab-research" className="mt-4">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submit();
                  }}
                >
                  <p className="m-0 text-ink-muted">
                    Help evaluate how Related, Forgotten, and Loose lines feel in real writing. There are no tools to install and nothing from your archive is shared here.
                  </p>
                  <p className="mt-2.5 mb-0 text-ink-muted">
                    Volunteering does not enrol you automatically. Naveen will email you the study details, and any participation requires separate informed consent.
                  </p>

                  <div className="mt-4">
                    <label htmlFor="research-note" className="block font-semibold">
                      Note <span className="font-normal text-ink-muted">(optional)</span>
                    </label>
                    <textarea
                      id="research-note"
                      rows={3}
                      maxLength={RESEARCH_NOTE_MAX}
                      disabled={sending}
                      value={researchDraft.note}
                      placeholder="Optional — what you write, or the languages you write in."
                      onChange={(e) => {
                        const next = e.target.value;
                        setResearchDraft((d) => ({ ...d, note: next }));
                        if (status.kind === "failed") setStatus({ kind: "idle" });
                      }}
                      className={`mt-2 box-border w-full resize-y rounded-md border border-ink-subtle bg-surface px-3 py-2.5 font-sans text-[14px] leading-[21px] text-ink placeholder:text-ink-muted ${focusRing}`}
                    />
                  </div>

                  <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-2.5 py-1">
                    <input
                      type="checkbox"
                      checked={researchDraft.allowContact}
                      disabled={sending}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setResearchDraft((d) => ({ ...d, allowContact: checked }));
                        if (status.kind === "failed") setStatus({ kind: "idle" });
                      }}
                      className={`mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)] ${focusRing}`}
                    />
                    <span>
                      <span className="block font-medium">You may contact me by email about optional writer research.</span>
                      <span className="block text-[13px] leading-[18px] text-ink-muted">
                        Required to volunteer. Ink shares your registered email with Naveen only so he can send the study details.
                      </span>
                    </span>
                  </label>

                  <div role="alert" className={status.kind === "failed" ? "mt-3 text-[13px] leading-[18px] text-danger" : undefined}>
                    {status.kind === "failed" && status.message}
                  </div>

                  <div className="mt-5 flex items-center gap-3">
                    <Button type="submit" look="main" busy={sending}>
                      Express interest
                    </Button>
                  </div>
                </form>
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function TabButton({
  id,
  panelId,
  selected,
  disabled,
  onClick,
  children
}: {
  id: string;
  panelId: string;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
  children: string;
}) {
  return (
    <MenuRow
      id={id}
      inline
      selected={selected}
      tone={selected ? "ink" : "muted"}
      role="tab"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      aria-controls={panelId}
      aria-current={undefined}
      disabled={disabled}
      onClick={onClick}
      onKeyDown={(event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        const tabs = Array.from(event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]:not(:disabled)') ?? []);
        const current = tabs.indexOf(event.currentTarget);
        let next = 0;
        if (event.key === "End") next = tabs.length - 1;
        if (event.key === "ArrowRight") next = (current + 1) % tabs.length;
        if (event.key === "ArrowLeft") next = (current - 1 + tabs.length) % tabs.length;
        event.preventDefault();
        tabs[next]?.click();
        tabs[next]?.focus();
      }}
      className="min-h-11 px-3 py-2"
    >
      {children}
    </MenuRow>
  );
}
