import { BRAND_LOGO_URL, BRAND_NAME } from "@openbookings/site-config";
import Image from "next/image";
import type { HotelPageData } from "@/app/api/query/pr/route";

export function FootnoteSection({ hotel }: { hotel: HotelPageData }) {
  return (
    <section id="book" className="bg-[#0a0a0a] border-t border-white/6">
      <div className="px-4 sm:px-8 md:px-20 py-28 max-w-7xl mx-auto">
        {/* Logos */}
        <div className="flex items-center justify-center gap-8 mb-8">
          {hotel.logo_image_url ? (
            <Image
              src={hotel.logo_image_url}
              alt={`${hotel.name} logo`}
              width={112}
              height={112}
              className="h-auto w-28 object-contain"
            />
          ) : (
            <span className="text-white/70 text-base font-medium tracking-wide">{hotel.name}</span>
          )}
          <span className="flex items-center justify-center h-14 text-white/20 text-3xl font-thin select-none leading-none">
            ×
          </span>
          <Image
            src={BRAND_LOGO_URL}
            alt={BRAND_NAME}
            width={112}
            height={84}
            className="h-auto w-28 object-contain"
          />
        </div>

        <div className="max-w-xl mx-auto mt-10 pb-10 border-t border-white/6" />

        {/* CTA */}
        <div className="text-center">
          <h2 className="font-serif text-5xl sm:text-6xl md:text-7xl mb-6">{hotel.cta_headline}</h2>
          <p className="text-white/70 text-xl mb-12 max-w-lg mx-auto">{hotel.cta_body}</p>
          <a
            href="#rooms"
            className="inline-block bg-white text-black font-semibold text-lg px-10 py-4 rounded-xl hover:bg-white/90 transition-colors"
          >
            Book Now
          </a>
        </div>
      </div>
    </section>
  );
}
