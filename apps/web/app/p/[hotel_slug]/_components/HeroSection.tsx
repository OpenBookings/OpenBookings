import Image from "next/image";
import type { HotelPageData } from "@/app/api/query/pr/route";

export function HeroSection({ hotel }: { hotel: HotelPageData }) {
  return (
    // svh, not vh: on phones 100vh is the height with the browser's toolbars
    // hidden, so the title and Book Now would start out underneath them.
    <section id="hero" className="relative h-svh min-h-[30rem] overflow-hidden bg-[#0a0a0a]">
      <div className="absolute inset-0">
        {hotel.hero_image_url && (
          <Image
            src={hotel.hero_image_url}
            alt=""
            fill
            preload
            sizes="100vw"
            className="object-cover object-center"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background:
              "linear-gradient(to top, rgba(0,0,0,0.88) 0%, rgba(0,0,0,0.6) 20%, rgba(0,0,0,0.2) 45%, rgba(0,0,0,0) 65%, rgba(0,0,0,0.3) 100%)",
          }}
        />
      </div>

      {/* Stacked on phones: name, subtitle, then a full-width Book Now. */}
      <div className="absolute bottom-0 left-0 right-0 flex flex-col items-stretch gap-6 sm:flex-row sm:items-end sm:justify-between px-4 sm:px-8 md:px-14 pb-10 sm:pb-16">
        <div className="min-w-0" style={{ textShadow: "0 2px 24px rgba(0,0,0,0.85), 0 1px 6px rgba(0,0,0,0.6)" }}>
          <h1 className="font-serif text-5xl sm:text-7xl md:text-8xl tracking-tight text-balance mb-2 select-none">
            {hotel.name}
          </h1>
          <p className="text-xl sm:text-4xl text-white/80 font-semibold text-balance select-none pl-0.5 sm:pl-3">
            {hotel.subtitle}
          </p>
        </div>

        <div className="flex flex-col items-center gap-3 sm:shrink-0">
          <a
            href="#rooms"
            className="w-full sm:min-w-44 sm:max-w-xs bg-black/30 backdrop-blur-2xl rounded-xl border border-white/20 shadow-2xl px-6 py-4 flex items-center justify-center hover:bg-black/50 transition-colors"
          >
            <span className="text-xl sm:text-2xl font-serif whitespace-nowrap text-white">
              Book Now
            </span>
          </a>

          <div className="hidden sm:flex flex-col items-center">
            <span className="text-base text-white/60 select-none">Scroll for more</span>
            <svg
              className="w-8 h-5 text-white/60"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 48 20"
              aria-hidden="true"
            >
              <path d="M8 6l16 8 16-8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
        </div>
      </div>
    </section>
  );
}
