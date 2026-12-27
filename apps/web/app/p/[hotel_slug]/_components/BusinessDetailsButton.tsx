"use client";

import { BRAND_NAME, SUPPORT_EMAIL } from "@openbookings/site-config";
import { useState } from "react";
import { X } from "lucide-react";
import FocusOverlay from "@/components/plug-in/FocusOverlay";
import type { HotelPageData } from "@/app/api/query/pr/route";
import { businessDetails } from "@/lib/business-details";

export function BusinessDetailsButton({ hotel }: { hotel: HotelPageData }) {
  const [open, setOpen] = useState(false);
  const details = businessDetails(hotel);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-white/45 hover:text-white/70 transition-colors underline underline-offset-3 decoration-white/20 hover:decoration-white/45"
      >
        View business details →
      </button>

      <FocusOverlay open={open} onClose={() => setOpen(false)} label="Business details">
        <div className="bg-[#111] border border-white/10 rounded-2xl p-8 max-h-[80vh] overflow-y-auto [&::-webkit-scrollbar]:w-px [&::-webkit-scrollbar-thumb]:bg-white/10]">
          <div className="flex items-start justify-between gap-4 mb-6">
            <div>
              <p className="text-xs uppercase tracking-[0.2em] text-white/55 mb-2">Business Details</p>
              <h2 className="font-serif text-3xl sm:text-4xl text-white leading-tight">{hotel.name}</h2>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => setOpen(false)}
              className="size-9 flex items-center justify-center rounded-full bg-white/6 border border-white/10 text-white/40 hover:text-white/70 transition-colors shrink-0 mt-1"
            >
              <X className="size-4" strokeWidth={1.8} />
            </button>
          </div>

          <p className="text-sm text-white/60 leading-relaxed mb-8 border-b border-white/8 pb-8">
            {BRAND_NAME} acts as Online Travel Agent and payment intermediary on behalf of this
            property. Your reservation is a direct contract with the property operator listed below.
            The operator is responsible for the delivery of services described on this listing and is
            registered with the relevant local trade authority.
          </p>

          <div className="relative group mb-8">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 transition-[filter] duration-300 group-hover:blur-none blur-sm select-none group-hover:select-auto">
              <div className="flex flex-col gap-1">
                <p className="text-xs uppercase tracking-[0.15em] text-white/50 mb-2">Legal name</p>
                <p className="text-sm text-white/80 font-medium">{details.legalName}</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs uppercase tracking-[0.15em] text-white/50 mb-2">Registered address</p>
                {details.addressLines.map((line) => (
                  <p key={line} className="text-sm text-white/80">{line}</p>
                ))}
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs uppercase tracking-[0.15em] text-white/50 mb-2">Email</p>
                <p className="text-sm text-white/80">{hotel.contact_email}</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs uppercase tracking-[0.15em] text-white/50 mb-2">Phone</p>
                <p className="text-sm text-white/80">{hotel.contact_phone}</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs uppercase tracking-[0.15em] text-white/50 mb-2">Company registration</p>
                <p className="text-sm text-white/80 font-mono tracking-wide">{details.registration}</p>
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-xs uppercase tracking-[0.15em] text-white/50 mb-2">VAT number</p>
                <p className="text-sm text-white/80 font-mono tracking-wide">{hotel.vat_number}</p>
              </div>
            </div>
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none transition-opacity duration-300 group-hover:opacity-0">
              <span className="text-xs uppercase tracking-[0.18em] text-white/45">Hover to show</span>
            </div>
          </div>

          <div className="border-t border-white/8 pt-6">
            <p className="text-xs text-white/50 leading-relaxed">
              These details come from the hotel&apos;s operator and are shown for transparency. {BRAND_NAME}{" "}
              doesn&apos;t verify them; you can check the VAT number on the European Commission&apos;s
              VIES service. For disputes or complaints, contact us at{" "}
              <span className="text-white/50">{SUPPORT_EMAIL}</span>.
            </p>
          </div>
        </div>
      </FocusOverlay>
    </>
  );
}
