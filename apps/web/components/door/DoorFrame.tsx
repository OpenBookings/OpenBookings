import type { Backdrop } from '@openbookings/images';
import { GlassBackdrop } from '@/components/GlassBackdrop';
import { Nav } from '@/components/nav';
import { DoorArt, type DoorState } from './PeepholeDoor';

/**
 * The door pages: sign-in confirm, not-found and error. A plain component, so
 * the server pages (DoorShell) and the client error boundary (app/error.tsx)
 * draw the same card.
 */

/** The Glass backdrop and nav, one centred card with the door on top. */
export function DoorFrame({
  backdrop,
  state,
  room,
  children,
}: {
  backdrop: Backdrop | null;
  state?: DoorState;
  room?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="relative min-h-dvh font-sans text-white">
      <GlassBackdrop backdrop={backdrop} />
      <Nav />
      <main className="relative z-10 mx-auto flex max-w-[420px] flex-col px-4 pt-28 pb-20 sm:pt-32 md:pt-36">
        <section className="peephole-card flex flex-col items-center rounded-[28px] border border-white/15 bg-black/45 px-6 pt-9 pb-7 text-center shadow-2xl backdrop-blur-md sm:px-8">
          <DoorArt state={state} room={room} />
          {children}
        </section>
      </main>
    </div>
  );
}
