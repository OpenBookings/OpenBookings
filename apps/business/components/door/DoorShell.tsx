import { BRAND_LOGO_URL, BRAND_NAME } from "@openbookings/site-config";
import Image from "next/image";
import { cookies } from "next/headers";
import { BACKDROP_COOKIE } from "@openbookings/images";
import { getBackdrop } from "@openbookings/images/server";
import { DoorMessage, type DoorAction } from "./DoorMessage";
import { DoorArt, type DoorState } from "./PeepholeDoor";

/**
 * The door pages (sign-in confirm, not-found), as on the guest site
 * (apps/web/components/door): one centred card with the door on top. It sits
 * on the host login's backdrop, and the logo takes the corner the guest
 * site's nav has.
 */
export async function DoorShell({
  state,
  room,
  art,
  children,
}: {
  state?: DoorState;
  room?: string;
  /** Replaces the door on top; `null` when the children draw it themselves (a card whose door changes state). */
  art?: React.ReactNode;
  children: React.ReactNode;
}) {
  const { backdrop } = await cookies().then((jar) => getBackdrop(jar.get(BACKDROP_COOKIE)?.value));
  return (
    <div className="fixed inset-0 overflow-y-auto bg-background font-sans text-white">
      {/* The login page's backdrop (login-client.tsx). */}
      <div
        aria-hidden
        className="fixed inset-0 bg-black"
        style={backdrop?.preview ? { background: `center / cover url("${backdrop.preview}")` } : undefined}
      >
        {backdrop && <Image src={backdrop.url} alt="" fill sizes="100vw" preload className="object-cover object-center" />}
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to right, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.15) 35%, rgba(0,0,0,0) 100%)" }}
        />
        <div className="absolute inset-0 backdrop-blur-xl" />
      </div>
      <div className="fixed top-0 left-0 z-20 p-4 select-none sm:p-6 md:p-8">
        <Image
          src={BRAND_LOGO_URL}
          width={96}
          height={72}
          preload
          alt={BRAND_NAME}
          className="pointer-events-none h-8 w-auto select-none sm:h-10 md:h-16"
          draggable={false}
        />
      </div>
      <main className="relative z-10 mx-auto flex max-w-[420px] flex-col px-4 pt-28 pb-20 sm:pt-32 md:pt-36">
        <section className="peephole-card flex flex-col items-center rounded-[28px] border border-white/15 bg-black/45 px-6 pt-9 pb-7 text-center shadow-2xl backdrop-blur-md sm:px-8">
          {art === undefined ? <DoorArt state={state} room={room} /> : art}
          {children}
        </section>
      </main>
    </div>
  );
}

/** A not-found page: the puzzled face behind door 404, and what went missing. */
export function NotFoundDoor({ title, body, action }: { title: string; body: string; action: DoorAction }) {
  return (
    <DoorShell state="puzzled" room="404">
      <DoorMessage title={title} body={body} action={action} />
    </DoorShell>
  );
}
