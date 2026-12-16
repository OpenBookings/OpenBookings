import { cookies } from 'next/headers';
import { BACKDROP_COOKIE } from '@openbookings/images';
import { getBackdrop } from '@openbookings/images/server';
import { DoorFrame } from './DoorFrame';
import { DoorMessage, type DoorAction, type DoorWayOut } from './DoorMessage';
import type { DoorState } from './PeepholeDoor';

/** A door page rendered on the server: the visitor's own backdrop photo, from their cookie. */
export async function DoorShell({ state, room, children }: { state?: DoorState; room?: string; children: React.ReactNode }) {
  const { backdrop } = await cookies().then((c) => getBackdrop(c.get(BACKDROP_COOKIE)?.value));
  return (
    <DoorFrame backdrop={backdrop} state={state} room={room}>
      {children}
    </DoorFrame>
  );
}

/** A not-found page: the puzzled face behind door 404, and what went missing. */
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
  return (
    <DoorShell state="puzzled" room="404">
      <DoorMessage title={title} body={body} action={action} secondary={secondary} />
    </DoorShell>
  );
}
