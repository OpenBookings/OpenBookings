import Link from 'next/link';
import { Button } from '@/components/ui/button';

/** The confirm page's white button, without its hover smile (that one is for "Yes, sign me in"). */
export const DOOR_BUTTON = 'mt-6 h-12 w-full rounded-xl bg-white text-[15px] font-semibold text-black hover:bg-white/90';

export type DoorAction = { label: string; href: string } | { label: string; onClick: () => void };
export type DoorWayOut = { lead: string; label: string; href: string };

/** The quiet way out under the button. */
export const HOME_WAY_OUT: DoorWayOut = { lead: 'or go to the', label: 'home page', href: '/' };

/** What the card says: a heading, a line, one button, an optional quiet way out and an error reference. */
export function DoorMessage({
  title,
  body,
  action,
  secondary,
  reference,
}: {
  title: string;
  body: string;
  action: DoorAction;
  secondary?: DoorWayOut;
  reference?: string;
}) {
  return (
    <>
      <h1 className="font-serif text-4xl leading-[1.05]">{title}</h1>
      <p className="mt-3 text-[15px] text-white/70">{body}</p>
      {'href' in action ? (
        <Button asChild className={DOOR_BUTTON}>
          <Link href={action.href}>{action.label}</Link>
        </Button>
      ) : (
        <Button type="button" className={DOOR_BUTTON} onClick={action.onClick}>
          {action.label}
        </Button>
      )}
      {secondary ? (
        <p className="mt-4 text-[13.5px] text-white/65">
          {secondary.lead}{' '}
          <Link href={secondary.href} className="underline underline-offset-4 hover:text-white">
            {secondary.label}
          </Link>
        </p>
      ) : null}
      {reference ? <p className="mt-4 text-xs text-white/60 tabular-nums">Reference {reference}</p> : null}
    </>
  );
}

/** The error's digest, the id in the server logs and Sentry, for the guest to quote to support. */
export function errorReference(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('digest' in error)) return undefined;
  return typeof error.digest === 'string' && error.digest !== '' ? error.digest : undefined;
}
