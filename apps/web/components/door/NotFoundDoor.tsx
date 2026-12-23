import { DoorFrame } from './DoorFrame';
import { DoorMessage, type DoorAction, type DoorWayOut } from './DoorMessage';

/**
 * A not-found page: the puzzled face behind door 404, and what went missing.
 *
 * Next renders a not-found.tsx along with every page under it, so nothing here
 * may read the request: that makes cached pages fail (app/not-found.test.ts).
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
  return (
    <DoorFrame state="puzzled" room="404">
      <DoorMessage title={title} body={body} action={action} secondary={secondary} />
    </DoorFrame>
  );
}
