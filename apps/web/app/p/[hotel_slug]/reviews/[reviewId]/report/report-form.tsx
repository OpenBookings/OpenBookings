'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { ChevronDown, Loader2 } from 'lucide-react';
import {
  ILLEGAL_CONTENT,
  ILLEGAL_CONTENT_LABEL,
  REPORT_EXPLANATION_MIN,
  REPORT_GOOD_FAITH_STATEMENT,
  REPORTER_NAME_MAX,
  REVIEW_RULE_IDS,
  REVIEW_RULES,
} from '@openbookings/pricing';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { reportReviewPublic } from '@/lib/reviews/report-actions';
import { runAction } from '@/lib/run-action';
import { TURNSTILE_ACTIONS } from '@openbookings/turnstile/actions';
import { useTurnstileToken } from '@openbookings/turnstile/react';

const NOTE_MAX = 1000;

const FIELD = 'w-full rounded-[10px] border border-white/18 bg-white/5 px-3 text-[15px] text-white outline-none focus-visible:ring-2 focus-visible:ring-white/40';

/**
 * The public report form: a notice under the EU Digital Services Act
 * (art. 16). A reason (a review rule, or illegal content with an explanation
 * of why), the good-faith statement, an optional name, and an email for the receipt and the
 * outcome: the account's when signed in (shown, not editable), else one they
 * may type. Turnstile runs invisibly (it only draws a box when Cloudflare
 * wants a click); every attempt spends its token, so a refused one mints a
 * fresh token before the next try. The server checks all of it again.
 */
export function ReportForm({
  item,
  email,
  signInHref,
  backHref,
  backLabel,
}: {
  item: { kind: 'review' | 'reply'; id: string };
  /** The signed-in reader's account email; null when signed out. */
  email: string | null;
  signInHref: string;
  backHref: string;
  backLabel: string;
}) {
  const [rule, setRule] = useState('');
  const [note, setNote] = useState('');
  const [typedEmail, setTypedEmail] = useState('');
  const [name, setName] = useState('');
  const [goodFaith, setGoodFaith] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Sent; `emailedTo`: where the receipt and the outcome go, if anywhere. */
  const [done, setDone] = useState<{ emailedTo: string | null } | null>(null);
  const [pending, startTransition] = useTransition();
  const {
    token,
    failed: turnstileFailed,
    containerRef: turnstileRef,
    reset: resetTurnstile,
  } = useTurnstileToken({ enabled: done === null, action: TURNSTILE_ACTIONS.reviewReport });
  const illegal = rule === ILLEGAL_CONTENT;

  if (done) {
    return (
      <div className="flex flex-col gap-3 text-[15px]">
        <p className="font-medium">Thanks. A person will check what you reported.</p>
        <p className="text-white/65">
          {done.emailedTo
            ? `We've sent a confirmation to ${done.emailedTo}, and we'll email you the outcome there.`
            : 'It stays on the page while we check it.'}
        </p>
        <Link href={backHref} className="text-sm text-white/80 underline underline-offset-4 hover:text-white">
          {backLabel}
        </Link>
      </div>
    );
  }

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!rule) return setError('Choose what is wrong with it.');
    if (illegal && note.trim().length < REPORT_EXPLANATION_MIN) {
      return setError(`Explain why it's illegal, in at least ${REPORT_EXPLANATION_MIN} characters.`);
    }
    if (!goodFaith) return setError('Confirm that your report is accurate and complete.');
    startTransition(async () => {
      setError(null);
      const outcome = await runAction(() =>
        reportReviewPublic({
          item,
          rule,
          note,
          goodFaith,
          email: email ? null : typedEmail,
          name,
          turnstileToken: token,
        }),
      );
      const result = outcome.ok ? outcome.value : { ok: false as const, message: outcome.message };
      if (result.ok) setDone({ emailedTo: result.emailStored ? (email ?? typedEmail.trim()) : null });
      else {
        setError(result.message);
        // The token was spent at Cloudflare either way.
        resetTurnstile();
      }
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium">What&apos;s wrong with it?</span>
        <span className="relative">
          <select value={rule} onChange={(e) => setRule(e.target.value)} required className={`${FIELD} h-11 appearance-none pr-9`}>
            <option value="" disabled className="bg-[#111]">
              Choose a rule…
            </option>
            {REVIEW_RULE_IDS.map((id) => (
              <option key={id} value={id} className="bg-[#111]">
                {REVIEW_RULES[id].title}
              </option>
            ))}
            <option value={ILLEGAL_CONTENT} className="bg-[#111]">
              {ILLEGAL_CONTENT_LABEL.title}
            </option>
          </select>
          <ChevronDown aria-hidden className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-white/50" />
        </span>
        {illegal ? <span className="text-[13px] text-white/55">{ILLEGAL_CONTENT_LABEL.description}</span> : null}
      </label>

      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium">
          {illegal ? (
            <>
              Why is it illegal? <span className="font-normal text-white/50">(at least {REPORT_EXPLANATION_MIN} characters)</span>
            </>
          ) : (
            <>
              Anything we should know? <span className="font-normal text-white/50">(optional)</span>
            </>
          )}
        </span>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={NOTE_MAX}
          minLength={illegal ? REPORT_EXPLANATION_MIN : undefined}
          required={illegal}
          rows={illegal ? 5 : 3}
          className="border-white/15 bg-white/5 text-white placeholder:text-white/40 dark:bg-white/5"
        />
      </label>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="report-name" className="text-sm font-medium">
          Your name <span className="font-normal text-white/50">(optional)</span>
        </label>
        <input
          id="report-name"
          type="text"
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={REPORTER_NAME_MAX}
          className={`${FIELD} h-11`}
        />
      </div>

      {email ? (
        <p className="text-[13px] text-white/65">
          We&apos;ll confirm we got your report, and email you the outcome, at <span className="text-white/85">{email}</span>.
        </p>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="report-email" className="text-sm font-medium">
            Your email <span className="font-normal text-white/50">(optional)</span>
          </label>
          <input
            id="report-email"
            type="email"
            autoComplete="email"
            value={typedEmail}
            onChange={(e) => setTypedEmail(e.target.value)}
            maxLength={254}
            className={`${FIELD} h-11`}
          />
          <span className="text-xs text-white/50">
            To confirm we got your report and tell you the outcome. Leave it empty to report without it, or{' '}
            <Link href={signInHref} className="underline underline-offset-4 hover:text-white">
              sign in
            </Link>{' '}
            to use your account&apos;s address.
          </span>
        </div>
      )}

      <label className="flex items-start gap-2.5">
        <input
          type="checkbox"
          required
          checked={goodFaith}
          onChange={(e) => setGoodFaith(e.target.checked)}
          className="mt-1 size-4 accent-white"
        />
        <span className="text-sm">{REPORT_GOOD_FAITH_STATEMENT}</span>
      </label>

      {/* Turnstile draws here only when Cloudflare wants a click. */}
      <div ref={turnstileRef} />

      {error ? (
        <p role="alert" className="text-sm text-(--red-9)">
          {error}
        </p>
      ) : turnstileFailed ? (
        <p role="alert" className="text-sm text-(--red-9)">
          We couldn&apos;t load the check that keeps out spam. Reload the page and try again.
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs text-white/45">Protected by Cloudflare</span>
        <Button type="submit" disabled={pending || !token} className="ml-auto h-11 bg-white text-black hover:bg-white/90">
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Send report
        </Button>
      </div>
    </form>
  );
}
