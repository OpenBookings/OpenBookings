'use client';

import { DoorFrame } from './DoorFrame';
import { DoorMessage, type DoorAction, type DoorWayOut } from './DoorMessage';
import { useSavedBackdrop } from './use-saved-backdrop';

/**
 * A not-found page: the puzzled face behind door 404, and what went missing.
 *
 * The backdrop is read in the browser, not with DoorShell: Next renders a
 * not-found.tsx along with every page under it, so reading the cookie on the
 * server makes cached pages fail (app/not-found.test.ts).
 */
export function NotFoundDoor({
  title,
  body,
  action,
  secondary,
}: {
  title: string;
  body: string;
  action: DoorAction;
  secondary?: DoorWayOut;
}) {
  const backdrop = useSavedBackdrop();
  return (
    <DoorFrame backdrop={backdrop} state="puzzled" room="404">
      <DoorMessage title={title} body={body} action={action} secondary={secondary} />
    </DoorFrame>
  );
}
