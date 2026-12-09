import { cookies } from 'next/headers';
import { BACKDROP_COOKIE } from '@openbookings/images';
import { getBackdrop } from '@openbookings/images/server';
import { GlassBackdrop } from '@/components/GlassBackdrop';
import { Nav } from '@/components/nav';
import { PeepholeDoor } from './PeepholeDoor';

/** The sign-in confirm page: the Glass backdrop, one centred card with the door on top. */
export async function ConfirmShell({ vacant = false, children }: { vacant?: boolean; children: React.ReactNode }) {
  const { backdrop } = await cookies().then((c) => getBackdrop(c.get(BACKDROP_COOKIE)?.value));
  return (
    <div className="relative min-h-dvh font-sans text-white">
      <GlassBackdrop backdrop={backdrop} />
      <Nav />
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
