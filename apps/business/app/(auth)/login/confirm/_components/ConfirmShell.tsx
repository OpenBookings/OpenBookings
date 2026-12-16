import Image from "next/image";
import { cookies } from "next/headers";
import { BACKDROP_COOKIE } from "@openbookings/images";
import { getBackdrop } from "@openbookings/images/server";
import { PeepholeDoor } from "./PeepholeDoor";

/**
 * The sign-in confirm page, as on the guest site (apps/web/app/auth/confirm):
 * one centred card with the door on top. It sits on the host login's
 * backdrop, and the logo takes the corner the guest site's nav has.
 */
export async function ConfirmShell({ vacant = false, children }: { vacant?: boolean; children: React.ReactNode }) {
  const { backdrop } = await cookies().then((jar) => getBackdrop(jar.get(BACKDROP_COOKIE)?.value));
  return (
    <div className="fixed inset-0 overflow-y-auto bg-background font-sans text-white">
      {/* The login page's backdrop (login-client.tsx). */}
      <div aria-hidden className="fixed inset-0 bg-black">
        {backdrop && <Image src={backdrop.url} alt="" fill sizes="100vw" preload className="object-cover object-center" />}
        <div
          className="absolute inset-0"
          style={{ background: "linear-gradient(to right, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.15) 35%, rgba(0,0,0,0) 100%)" }}
        />
        <div className="absolute inset-0 backdrop-blur-xl" />
      </div>
      <div className="fixed top-0 left-0 z-20 p-4 select-none sm:p-6 md:p-8">
        <Image
          src="https://cdn.openbookings.co/Public/Openbookings-logo-v2.png"
          width={96}
          height={72}
          preload
          alt="OpenBookings"
          className="pointer-events-none h-8 w-auto select-none sm:h-10 md:h-16"
          draggable={false}
        />
      </div>
      <main className="relative z-10 mx-auto flex max-w-[420px] flex-col px-4 pt-28 pb-20 sm:pt-32 md:pt-36">
        <section className="peephole-card flex flex-col items-center rounded-[28px] border border-white/15 bg-black/45 px-6 pt-9 pb-7 text-center shadow-2xl backdrop-blur-md sm:px-8">
          <div className="relative mb-5 flex h-[140px] items-center justify-center">
            {/* A soft halo of the logo's colours behind the door: light through glass. */}
            <div
              aria-hidden
              className="absolute inset-0 m-auto size-32 rounded-full bg-[conic-gradient(from_200deg,#ed705c,#eea15b,#f3d25f,#c8dc5f,#82c387,#64b2c4,#5799de,#6d75ba,#8e5696,#ed705c)] blur-[34px]"
              style={{ opacity: vacant ? 0.08 : 0.22 }}
            />
            <PeepholeDoor vacant={vacant} className="relative h-[140px] w-auto" />
          </div>
          {children}
        </section>
      </main>
    </div>
  );
}
