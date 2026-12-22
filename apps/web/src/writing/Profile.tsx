import type { LibraryItem, PieceLanguage } from "@ink/schemas";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { currentAppVersion } from "../lib/appVersion";
import { PEN_NAME_MAX, saveCoverStyle, savePenName, saveSeasons, sendPasswordLink, type Account } from "../lib/account";
import type { PasswordProblem } from "../lib/password";
import { deviceTimeZone, resolveSeasonSet, seasonPlace, seasonSetFor, type SeasonChoice, type SeasonSet } from "../lib/seasons";
import { Button } from "../ui/Button";
import { MenuLabel, MenuRow } from "../ui/MenuRow";
import { RadioMark } from "../ui/RadioMark";
import { AccountFoot } from "./AccountFoot";
import { ColourSchemes } from "./ColourSchemes";
import { CoverStyles } from "./CoverStyles";
import { FeedbackDialog } from "./FeedbackDialog";
import { ChevronIcon, MenuIcon } from "./icons";
import { SeasonPainting } from "./SeasonPainting";
import { SideColumn } from "./SideColumn";
import { Signature } from "./Signature";
import { FadeScroll } from "../ui/FadeScroll";
import { PRIVACY_URL } from "../lib/site";
import { AUTH_RESEND_SECONDS, formatAuthWait } from "../lib/authTiming";

type Props = {
  account: Account;
  userId: string;
  /** The writer's pieces, for the few quiet facts beside the page (null while loading). */
  items: LibraryItem[] | null;
  wide: boolean;
  /** ☰: on every screen in the same corner; on desktop hidden while the menu is open. */
  showMenuButton: boolean;
  onMenu: () => void;
  onBack: () => void;
  onTour: () => void;
  onSignOut: () => Promise<boolean>;
};

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

const SET_NAMES: Record<SeasonSet, string> = { "south-asia": "South Asia", north: "North of the equator", south: "South of the equator" };
const SEASON_OPTIONS: Array<{ value: SeasonChoice; label: string; sub: string }> = [
  { value: "auto", label: "Automatic", sub: `From this device’s time zone: ${SET_NAMES[seasonSetFor(deviceTimeZone())]}.` },
  { value: "south-asia", label: "South Asia", sub: "Winter, Spring, Summer, Monsoon, Autumn" },
  { value: "north", label: "North of the equator", sub: "Winter, Spring, Summer, Autumn" },
  { value: "south", label: "South of the equator", sub: "Summer, Autumn, Winter, Spring" }
];

const PASSWORD_TEXT: Record<PasswordProblem, string> = {
  "link-expired": "That link has expired or was already used. Ask for a new one.",
  same: "That’s already your password. Choose a new one.",
  "rate-limited": "Ink can’t send another email just yet. Try again in a minute.",
  offline: "You seem to be offline. Check your connection and try again.",
  unknown: "Something went wrong on our side. Your writing is safe. Try again in a moment."
};

const SAVE_FAILED = "Ink couldn’t save that. Check your connection and try again.";

// The writer's account: pen name, seasons, how they sign in, an optional password, sign out.
// A password is a way back in, never a security score: no nagging, no progress bars.
export function Profile({ account, userId, items, wide, showMenuButton, onMenu, onBack, onTour, onSignOut }: Props) {
  // The seasons choice lives here so the painting beside the page follows it as it changes.
  const [seasons, setSeasons] = useState(account.seasons);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const timeZone = deviceTimeZone();
  const set = resolveSeasonSet(seasons, timeZone);
  const now = seasonPlace(new Date(), timeZone, set);
  const seasonCaption = `${now.name} · ${SET_NAMES[set]}`;

  return (
    <>
      <div className={`flex shrink-0 items-center gap-1 border-b border-line ${wide ? "h-14 pr-4 pl-4" : "h-[52px] pr-1.5 pl-1"}`}>
        {showMenuButton && (
          <button
            type="button"
            onClick={onMenu}
            aria-label="Open menu"
            className={`touch-44 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0 text-ink ${focusRing}`}
          >
            <MenuIcon />
          </button>
        )}
        <button
          type="button"
          onClick={onBack}
          className={`touch-44 flex h-10 cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 text-ink/75 transition-colors duration-150 hover:text-ink motion-reduce:transition-none ${focusRing}`}
        >
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M15 6l-6 6 6 6" />
          </svg>
          Back to writing
        </button>
      </div>

      <FadeScroll scrollbar="scrolling" className="grow">
        <div className={`mx-auto max-w-[560px] box-content px-[var(--page-gutter)] ${wide ? "pt-12 pb-12" : "pt-6 pb-14"}`}>
          <h1 tabIndex={-1} className={`m-0 w-fit rounded-sm font-display font-normal leading-[1.2] ${wide ? "text-[30px]" : "text-[26px]"} ${focusRing}`}>Profile</h1>
          <PenName initial={account.penName ?? ""} />
          <Section>
            <ColourSchemes />
          </Section>
          <Section>
            <CoverSection initial={account.coverStyle} />
          </Section>
          <Section>
            <Seasons initial={account.seasons} onChange={setSeasons} preview={wide ? undefined : seasonCaption} />
          </Section>
          <Section>
            <MenuLabel>Notebook</MenuLabel>
            <MenuRow tall onClick={onTour} trailing={<span className="-rotate-90 text-ink-muted"><ChevronIcon size={16} /></span>}>
              <span className="block text-[14.5px] font-medium text-ink">Take a quick tour</span>
              <span className="block text-[12.5px] text-ink-muted">Walk through styles, Seasons, Search, Echoes, and Focus mode</span>
            </MenuRow>
          </Section>
          <Section>
            <Memory />
          </Section>
          <Section>
            <SigningIn userId={userId} email={account.email} google={account.via === "google"} hasPassword={account.hasPassword} />
          </Section>
          <Section>
            <SignOutButton onSignOut={onSignOut} />
          </Section>
          <Section>
            <AccountFoot email={account.email} items={items} wide={wide} timeZone={timeZone} set={set} />
          </Section>
          <Section>
            <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Help improve Ink</h2>
            <div className="-mx-3 mt-2">
              <MenuRow
                tall
                className="py-2.5 hover:bg-surface-hover"
                icon={
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M21 12a8 8 0 0 1-8 8H7l-4 2 1.5-4.5A8 8 0 1 1 21 12Z" />
                  </svg>
                }
                onClick={() => setFeedbackOpen(true)}
              >
                <span className="block font-medium">Send feedback or join writer research</span>
                <span className="block text-[13px] leading-[18px] text-ink-muted">Share a bug, a suggestion, or how Echoes feels.</span>
              </MenuRow>
            </div>
            {feedbackOpen && <FeedbackDialog wide={wide} onClose={() => setFeedbackOpen(false)} />}
          </Section>
          <Section>
            <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Early release</h2>
            <p className="mt-2 text-[13px] leading-[18px] text-ink-muted">Ink is in early release. All current features are free to use.</p>
          </Section>
          <Section>
            <div className="flex flex-wrap items-center gap-x-3 text-[12px] text-ink-muted">
              <span>Ink {currentAppVersion()}</span>
              <a href="https://github.com/NaveenKharwar/Ink/blob/main/docs/accessibility.md" target="_blank" rel="noopener noreferrer" className={`inline-flex min-h-11 max-w-full items-center rounded-md ${focusRing}`}>
                <img src="/accessibility-target.svg" width={224} height={22} alt="Accessibility: WCAG 2.2 AA target" className="block h-auto max-w-full" />
                <span className="sr-only"> (accessibility evaluation, opens in a new tab)</span>
              </a>
            </div>
          </Section>
        </div>
      </FadeScroll>

      {/* Beside the paper: the painting of the season you're in (it changes with the Seasons
          choice, so the setting shows what it does), with a short note signed over its lower part. */}
      {wide && (
        <SideColumn>
          <SeasonPainting reading={`${now.year}-${now.name}`} frame="aspect-[4/5] max-h-[calc(100vh-80px)]">
            <About account={account} items={items} timeZone={timeZone} set={set} />
          </SeasonPainting>
          <div className="mt-2 shrink-0 text-[13px] text-ink-muted">
            {seasonCaption}
          </div>
        </SideColumn>
      )}
    </>
  );
}

const LANGUAGE_NAMES: Partial<Record<PieceLanguage, string>> = { en: "English", hi: "हिन्दी", "hi-Latn": "Hinglish" };

// Who is writing, in a few plain lines: name, email, since when, how many pieces, in which
// languages. Facts only: no charts, no "this month", nothing that reads like a score.
function About({ account, items, timeZone, set }: { account: Account; items: LibraryItem[] | null; timeZone: string; set: SeasonSet }) {
  const oldest = items?.reduce<string | null>((min, i) => (!min || i.createdAt < min ? i.createdAt : min), null) ?? null;
  const now = seasonPlace(new Date(), timeZone, set);
  const since = oldest ? seasonPlace(new Date(oldest), timeZone, set) : null;
  const byUse = new Map<string, number>();
  for (const i of items ?? []) {
    const name = i.language ? LANGUAGE_NAMES[i.language] : undefined;
    if (name) byUse.set(name, (byUse.get(name) ?? 0) + 1);
  }
  const languages = [...byUse.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);

  const sinceText = since
    ? since.year === now.year && since.name === now.name
      ? { before: "Your oldest saved piece is from this ", fact: now.name, after: "." }
      : { before: "Your oldest saved piece is from ", fact: `${since.name} ${since.year}`, after: "." }
    : { before: "Your first piece is ", fact: "one blank page away", after: "." };
  const count = items?.length ? (items.length === 1 ? "1 piece" : `${items.length} pieces`) : null;

  // A short note written over the lower part of the painting, on a soft shade that rises from
  // the bottom, then the pen name signed in white below it.
  return (
    <div className="absolute inset-x-0 bottom-0 bg-[linear-gradient(to_top,rgba(16,18,34,0.78)_0%,rgba(16,18,34,0.55)_55%,rgba(16,18,34,0)_100%)] px-7 pt-24 pb-6 text-white [text-shadow:0_1px_8px_rgba(10,12,28,0.45)]">
      {items ? (
        <div className="flex flex-col gap-3 font-serif text-[15px] leading-[24px] text-white/85">
          <p className="m-0">
            {sinceText.before}
            <span className="whitespace-nowrap text-white">{sinceText.fact}</span>
            {sinceText.after}
          </p>
          {count && (
            <p className="m-0">
              <span className="whitespace-nowrap text-white">{count}</span>
              {languages.length > 0 && <>, in {listOf(languages)}</>}.
            </p>
          )}
        </div>
      ) : (
        <div role="status" aria-label="Loading your writing summary" className="flex flex-col gap-2.5">
          <div className="h-3.5 w-4/5 animate-pulse rounded bg-white/20 motion-reduce:animate-none" />
          <div className="h-3.5 w-2/3 animate-pulse rounded bg-white/20 motion-reduce:animate-none" />
        </div>
      )}
      {account.penName ? (
        <div className="mt-5">
          <Signature name={account.penName} tone="light" align="left" size={24} />
        </div>
      ) : (
        <div className="mt-3 text-[13px] text-white/85 [overflow-wrap:anywhere]">{account.email}</div>
      )}
    </div>
  );
}

// "English", "English and हिन्दी", "English, हिन्दी and Hinglish".
function listOf(names: string[]): string {
  return names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function Section({ children }: { children: ReactNode }) {
  return <section className="mt-7 border-t border-line pt-6">{children}</section>;
}

function Note({ children }: { children: ReactNode }) {
  return (
    <div className="mt-2.5 flex items-start gap-2 text-[13px] leading-[18px]">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className="mt-px shrink-0" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.01" />
      </svg>
      <span>{children}</span>
    </div>
  );
}

type SaveState = "idle" | "saving" | "saved" | "failed";

// A quiet line under a setting: "Saving…", then a check and "Saved"; a plain message if it failed.
function SaveStatus({ state, onRetry }: { state: SaveState; onRetry?: () => void }) {
  return (
    <>
      <div role="status" className="mt-2 min-h-[18px]">
        {state === "saving" && <div className="text-[13px] leading-[18px] text-ink-muted">Saving…</div>}
        {state === "saved" && (
          <div className="flex items-center gap-1.5 text-[13px] leading-[18px] text-ink-muted">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" />
              <path d="M8 12.5l2.7 2.7L16 9.8" />
            </svg>
            Saved
          </div>
        )}
        {state === "failed" && <Note>{SAVE_FAILED}</Note>}
      </div>
      {state === "failed" && onRetry && <button type="button" onClick={onRetry} className={linkButton}>Try again</button>}
    </>
  );
}

// Serialize writes and apply feedback only to the most recent value requested.
function useSettingSave<T>(initial: T, write: (value: T) => Promise<boolean>) {
  const confirmed = useRef(initial);
  const pending = useRef<{ value: T } | null>(null);
  const queue = useRef(Promise.resolve());
  const [status, setStatus] = useState<{ value: T; state: SaveState }>({ value: initial, state: "idle" });

  const save = (value: T, onFailure?: (confirmed: T) => void) => {
    if (pending.current ? pending.current.value === value : confirmed.current === value) return;
    const request = { value };
    pending.current = request;
    setStatus({ value, state: "saving" });
    queue.current = queue.current.then(async () => {
      if (pending.current !== request) return;
      const ok = confirmed.current === value || await write(value).catch(() => false);
      if (ok) confirmed.current = value;
      if (pending.current !== request) return;
      pending.current = null;
      if (!ok) onFailure?.(confirmed.current);
      setStatus({ value, state: ok ? "saved" : "failed" });
    });
  };
  return { status, save };
}

// Saved quietly a moment after typing stops, and when the field loses focus.
function PenName({ initial }: { initial: string }) {
  const [value, setValue] = useState(initial);
  const { save, status } = useSettingSave(initial.trim(), savePenName);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const field = useRef<HTMLInputElement>(null);

  const submit = (next: string) => {
    clearTimeout(timer.current);
    timer.current = undefined;
    save(next.trim());
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <section className="mt-6">
      <label htmlFor="pen-name" className="block font-semibold">
        Pen name <span className="font-normal text-ink-muted">(optional)</span>
      </label>
      <p id="pen-name-help" className="mt-1 mb-0 leading-snug text-ink-muted">Your pen name appears in your Ink menu.</p>
      <input
        ref={field}
        id="pen-name"
        type="text"
        autoComplete="nickname"
        maxLength={PEN_NAME_MAX}
        placeholder="The name you write under"
        value={value}
        aria-describedby="pen-name-help"
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => submit(next), 800);
        }}
        onBlur={() => {
          if (timer.current !== undefined) submit(value);
        }}
        className={`mt-2 box-border h-12 w-full rounded-md border border-ink-subtle bg-surface px-3.5 font-serif text-[18px] text-ink placeholder:text-ink-muted ${focusRing}`}
      />
      <SaveStatus state={status.value === value.trim() ? status.state : "idle"} onRetry={() => {
        field.current?.focus({ preventScroll: true });
        submit(value);
      }} />
    </section>
  );
}

function CoverSection({ initial }: { initial: Account["coverStyle"] }) {
  const { save, status } = useSettingSave(initial, saveCoverStyle);
  return <CoverStyles initial={initial} save={save} status={<SaveStatus state={status.state} />} />;
}

function Seasons({ initial, onChange, preview }: { initial: SeasonChoice; onChange: (choice: SeasonChoice) => void; preview?: string }) {
  const [choice, setChoice] = useState(initial);
  const { save, status } = useSettingSave(initial, saveSeasons);

  const pick = (next: SeasonChoice) => {
    setChoice(next);
    onChange(next);
    save(next, (confirmed) => {
      setChoice(confirmed);
      onChange(confirmed);
    });
  };

  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby="seasons-help">
      <legend className="p-0">
        <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Seasons</h2>
      </legend>
      <p id="seasons-help" className="mt-2 mb-0 max-w-[440px] text-ink-muted">
        Ink groups your writing by season. This choice follows your account. Automatic uses each device’s time zone.
      </p>
      <div className="mt-3 flex flex-col gap-1.5">
        {SEASON_OPTIONS.map((o) => (
          <ChoiceRow key={o.value} name="seasons" value={o.value} label={o.label} sub={o.sub} checked={choice === o.value} onChoose={() => pick(o.value)} />
        ))}
      </div>
      {preview && <p className="mt-2 mb-0 text-[13px] leading-[18px] text-ink-muted">Current season: {preview}</p>}
      <SaveStatus state={status.state} />
    </fieldset>
  );
}

// One choice among several (Seasons): a radio, its name and one line of what it means.
function ChoiceRow({ name, value, label, sub, checked, onChoose }: { name: string; value: string; label: string; sub: string; checked: boolean; onChoose: () => void }) {
  return (
    <label className={`relative -mx-3 flex min-h-12 cursor-pointer items-start gap-3 rounded-md px-3 py-3 transition-colors duration-150 hover:bg-row-hover has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent motion-reduce:transition-none ${checked ? "bg-surface-hover" : ""}`}>
      <input type="radio" name={name} value={value} checked={checked} onChange={onChoose} className="peer sr-only top-1/2 left-3" />
      <span className="mt-[3px]">
        <RadioMark checked={checked} />
      </span>
      <span>
        <span className="block font-medium">{label}</span>
        <span className="block text-[13px] leading-[18px] text-ink-muted">{sub}</span>
      </span>
    </label>
  );
}

// A plain note on what Ink does with the writing. No switches, no counts: the writer's choices
// are elsewhere or not needed yet; the privacy page has the full detail.
function Memory() {
  return (
    <>
      <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Memory</h2>
      <p className="mt-2 mb-0 max-w-[440px] text-ink-muted">
        Ink uses what you write to find related pieces and bring old lines back. Your writing is private in Ink and is never
        used to train models. To keep a piece out of these suggestions, open its Echoes panel and turn off “Ink remembers this”
        when the option is available.{" "}
        <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer" className={`touch-44 inline-block font-medium text-ink underline underline-offset-2 ${focusRing}`}>
          Privacy<span className="sr-only"> (opens in a new tab)</span>
        </a>
      </p>
    </>
  );
}

// The ways this writer can get in (not how they signed in this time, which Ink can't tell):
// Google once linked; a password once set; otherwise the email code. Adding or changing the
// password starts with an emailed link that works for 10 minutes, once, on any device.
function SigningIn({ userId, email, google, hasPassword }: { userId: string; email: string; google: boolean; hasPassword: boolean }) {
  const waitKey = `ink:password-link-wait:${userId}`;
  const [sent, setSent] = useState(false);
  const [deadline, setDeadline] = useState(() => {
    try {
      return Number(sessionStorage.getItem(waitKey)) || 0;
    } catch {
      return 0;
    }
  });
  const [clock, setClock] = useState(Date.now);
  const left = Math.max(0, Math.ceil((deadline - clock) / 1000));
  const coolingDown = left > 0;
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const action = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLParagraphElement>(null);
  const restoreAction = useRef(false);

  useEffect(() => {
    if (!coolingDown) return;
    const tick = () => setClock(Date.now());
    const timer = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [coolingDown]);

  useEffect(() => {
    if (!sending && sent && !message) confirmation.current?.focus({ preventScroll: true });
    if (!sent && restoreAction.current) {
      action.current?.focus({ preventScroll: true });
      restoreAction.current = false;
    }
  }, [sent, sending, message]);

  // One email per click.
  const send = async () => {
    if (sending || deadline > Date.now()) return;
    setSending(true);
    setMessage(null);
    const result = await sendPasswordLink(email).catch(() => ({ ok: false, problem: "unknown" } as const));
    setSending(false);
    if (result.ok || result.problem === "rate-limited") {
      const now = Date.now();
      const until = now + AUTH_RESEND_SECONDS * 1000;
      setClock(now);
      setDeadline(until);
      try {
        sessionStorage.setItem(waitKey, String(until));
      } catch {
        // The countdown still works for this visit.
      }
    }
    if (!result.ok) return setMessage(PASSWORD_TEXT[result.problem]);
    setSent(true);
  };
  const waiting = sending || left > 0;

  return (
    <>
      <h2 className="m-0 text-[16px] leading-[22px] font-semibold">Signing in</h2>
      <div className="mt-1.5 font-medium [overflow-wrap:anywhere]">{email}</div>
      <p className="mt-1 mb-0 text-ink-muted">You can sign in with a code from your email.</p>
      {(google || hasPassword) && <ul className="m-0 mt-3 list-none p-0">
        {google && <WayIn>Google</WayIn>}
        {hasPassword && (
          <WayIn
            action={
              !sent && (
                <button ref={action} type="button" aria-disabled={waiting || undefined} aria-busy={sending || undefined} onClick={() => void send()} className={linkButton}>
                  {sending ? "Sending…" : "Change password"}
                </button>
              )
            }
          >
            Password
          </WayIn>
        )}
      </ul>}
      {!hasPassword && !sent && (
        <Button ref={action} onClick={() => void send()} aria-disabled={waiting || undefined} aria-busy={sending || undefined} className="mt-3 min-h-11">
          {sending ? "Sending…" : "Add a password"}
        </Button>
      )}
      <p className="mt-2 mb-0 text-[13px] leading-[18px] text-ink-muted">Setting a password signs you out on your other devices.</p>
      <p ref={confirmation} tabIndex={-1} role="status" className={sent ? "mt-4 mb-0 max-w-[440px] [overflow-wrap:anywhere]" : "m-0"}>
        {sent && <>Check your email. We sent a link to <span className="font-medium">{email}</span>.</>}
      </p>
      {sent && (
        <>
          <p className="mt-1 mb-0 text-[13px] leading-[18px] text-ink-muted">It works once, for 10 minutes, on any device.</p>
          <div className="mt-1 flex flex-wrap items-center gap-x-4 text-[13px] leading-[18px] text-ink-muted">
            {left > 0 ? (
              <span>Send again in {formatAuthWait(left)}</span>
            ) : (
              <button type="button" aria-disabled={sending || undefined} aria-busy={sending || undefined} onClick={() => void send()} className={linkButton}>
                {sending ? "Sending…" : "Send again"}
              </button>
            )}
            <button
              type="button"
              aria-disabled={sending || undefined}
              onClick={() => {
                if (sending) return;
                restoreAction.current = true;
                setSent(false);
                setMessage(null);
              }}
              className={`min-h-11 min-w-11 cursor-pointer border-0 bg-transparent p-0 text-ink/75 hover:text-ink ${focusRing}`}
            >
              Close
            </button>
          </div>
        </>
      )}
      {!sent && left > 0 && <p className="mt-2 mb-0 text-[13px] leading-[18px] text-ink-muted">Send again in {formatAuthWait(left)}</p>}
      <div role="status">{message && <Note>{message}</Note>}</div>
    </>
  );
}

function SignOutButton({ onSignOut }: { onSignOut: () => Promise<boolean> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const signOut = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    const ok = await onSignOut().catch(() => false);
    setFailed(!ok);
    setBusy(false);
  };
  return (
    <>
      <Button aria-busy={busy || undefined} aria-disabled={busy || undefined} onClick={() => void signOut()}>
        {busy ? "Signing out…" : "Sign out"}
      </Button>
      <p className="mt-2 mb-0 text-[13px] leading-[18px] text-ink-muted">Signs you out on this device. Writing waiting to sync stays here.</p>
      <div role="status">{failed && <Note>Ink couldn’t sign you out. Check your connection and try again.</Note>}</div>
    </>
  );
}

const linkButton = `min-h-11 min-w-11 max-w-full shrink-0 cursor-pointer border-0 bg-transparent p-0 text-[13px] font-medium text-ink underline underline-offset-2 hover:decoration-2 aria-disabled:cursor-default ${focusRing}`;

function WayIn({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <li className="flex min-h-11 flex-wrap items-center gap-x-2.5">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-ink-muted" aria-hidden="true">
        <path d="M5 12.5l4.5 4.5L19 7.5" />
      </svg>
      <span className="grow">{children}</span>
      {action}
    </li>
  );
}
