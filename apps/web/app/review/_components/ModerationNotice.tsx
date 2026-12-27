import { SUPPORT_EMAIL } from '@openbookings/site-config';
import Link from 'next/link';
import type { GuestNotice } from '@/app/review/_lib/author-notice';

const LINK = 'underline underline-offset-4 hover:text-white';

/**
 * The statement of reasons (DSA art. 17): what we did, how it came up,
 * whether automated means were used, the ground with the rules' wording, and
 * how to object, court included. The same words as the notice email.
 */
function Statement({ notice }: { notice: GuestNotice }) {
  const { statement, rules } = notice;
  return (
    <>
      <p className="leading-relaxed font-medium text-white">{statement.restriction}</p>
      <dl className="flex flex-col gap-1.5 text-[13px] leading-relaxed text-white/70">
        <div>
          <dt className="inline font-semibold text-white/85">How it came up: </dt>
          <dd className="inline">{statement.facts}</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-white/85">Automated means: </dt>
          <dd className="inline">{statement.automation}</dd>
        </div>
      </dl>
      <p className="leading-relaxed">
        {statement.ground}{' '}
        {rules.length === 0 ? (
          <Link href="/legal/review-rules" className={`${LINK} text-[13px] text-white/60`}>
            Read the review rules
          </Link>
        ) : null}
      </p>
      {rules.length > 0 ? (
        <ul className="list-disc space-y-1.5 pl-5 leading-relaxed">
          {rules.map((rule) => (
            <li key={rule.title}>
              <strong className="font-semibold text-white">{rule.title}</strong>: {rule.description}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** How to object, with support's address as a link (its subject names the booking), and court. */
function Objection({ notice }: { notice: GuestNotice }) {
  const [before, after] = notice.statement.redress.split(SUPPORT_EMAIL);
  return (
    <p className="text-[13px] leading-normal text-white/65">
      {before}
      <a href={notice.objection.href} className={LINK}>
        {SUPPORT_EMAIL}
      </a>
      {after}
    </p>
  );
}

/**
 * What happened to the guest's own review or answer: held (being checked),
 * removed (who, when, why, the note, how to object) or published with parts
 * removed (automatic, why, what was published and what they wrote). Each
 * with the statement of reasons. The rewrite offer is the page's: it is only
 * for a review.
 */
export function ModerationNotice({ notice }: { notice: GuestNotice }) {
  if (notice.state === 'held') {
    return (
      <section className="flex flex-col gap-2.5 rounded-xl border border-white/15 bg-white/4 px-4 py-4 text-[15px] text-white/90 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="rounded-full bg-white/85 px-2.5 py-0.5 text-xs font-bold text-black">Being checked</span>
          <span className="text-[13px] text-white/60">{notice.text}</span>
        </div>
        <Statement notice={notice} />
        <Objection notice={notice} />
      </section>
    );
  }

  if (notice.state === 'removed') {
    return (
      <section className="flex flex-col gap-2.5 rounded-xl border border-red-400/35 bg-red-950/30 px-4 py-4 text-[15px] text-white/90 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="rounded-full bg-red-200 px-2.5 py-0.5 text-xs font-bold text-red-900">{notice.pill}</span>
          <span className="text-[13px] text-white/60">{notice.byline}</span>
        </div>
        <Statement notice={notice} />
        {notice.note ? (
          <div className="flex flex-col gap-1 rounded-lg bg-black/25 px-3 py-2.5">
            <span className="text-xs text-white/55">Note from our team</span>
            <span className="leading-relaxed whitespace-pre-line">{notice.note}</span>
          </div>
        ) : null}
        <details className="rounded-lg bg-black/25 px-3 py-2.5">
          <summary className="cursor-pointer text-xs text-white/55 hover:text-white/80">What you wrote (not public)</summary>
          <p className={`mt-1.5 leading-relaxed whitespace-pre-line ${notice.written.placeholder ? 'text-white/55' : 'text-white/75'}`}>
            {notice.written.text}
          </p>
        </details>
        <Objection notice={notice} />
      </section>
    );
  }

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-amber-300/35 bg-amber-950/30 px-4 py-4 text-[15px] text-white/90 sm:px-5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-xs font-bold text-amber-900">{notice.pill}</span>
      </div>
      <Statement notice={notice} />
      {notice.written !== null ? (
        <div className="flex flex-col gap-1 rounded-lg bg-black/25 px-3 py-2.5">
          <span className="text-xs text-white/55">What you wrote</span>
          <span className="leading-relaxed whitespace-pre-line text-white/75">{notice.written}</span>
        </div>
      ) : null}
      <Objection notice={notice} />
    </section>
  );
}
