import type { ReactNode } from "react";
import { COMMISSION_CHANGE_NOTICE_DAYS, DEFAULT_COMMISSION_LABEL } from "@openbookings/stripe/commission-rate";
import { HOST_TERMINATION_NOTICE_DAYS } from "@openbookings/authz/host-agreement";
import { typicalTotalFeePercent } from "@/lib/payout-example";

type AnswerPart = string | { text: string; href: string };

const faqs: { question: string; answer: AnswerPart[] }[] = [
  {
    question: `Is the ${DEFAULT_COMMISSION_LABEL} on top of Stripe's fees?`,
    answer: [
      "Yes. ", { text: "Stripe's payment processing", href: "https://stripe.com/en-nl/pricing"}, ` fee is charged by Stripe directly to your Stripe account, and we add nothing to it. Your total platform cost is typically around ${typicalTotalFeePercent()}% of booking revenue, and you see both fees on every payment in your Stripe Dashboard. Our ${DEFAULT_COMMISSION_LABEL} is counted on the room price including VAT, and already includes the VAT on our fee.`,
    ],
  },
  {
    question: "How can it be so much cheaper than Booking.com or Expedia?",
    answer: [
      `Because the rate is cost-based, not demand-based. ${DEFAULT_COMMISSION_LABEL} covers servers, support, payment infrastructure, and development. The large platforms charge 15–20% partly to fund advertising, including bidding on your own hotel's name. We don't do that, so we don't need to charge for it.`,
    ],
  },
  {
    question: "What stops you from raising the rate later?",
    answer: [
      `The rate lock: any change requires ${COMMISSION_CHANGE_NOTICE_DAYS} days' notice by email, and never applies to bookings already made. And because the platform is open source and there's no fixed term, leaving is easy. Which is the strongest incentive we have to stay honest.`,
    ],
  },
  {
    question: "Do payouts go through OpenBookings?",
    answer: [
      "No. Guest payments go directly to your own Stripe account through ", { text: "Stripe Connect.", href: "https://stripe.com/en-nl/connect"}, " OpenBookings takes its commission at the moment of payment and never holds your money; Stripe pays you out on the schedule you set in your Stripe Dashboard.",
    ],
  },
  {
    question: "What exactly is open source?",
    answer: [
      "All of it. The whole platform, including the booking engine, the fee logic and the search ranking, is public on GitHub under the AGPL-3.0 license. There are no hidden ranking parameters: search shows properties within 250 km that fit the guests and dates, cheapest total price first. Ranking is not for sale.",
    ],
  },
  {
    question: "Where is guest data stored?",
    answer: [
      "Booking data (e.g. reservations, guest names, messages) is stored in data centres in the EU. A few processors we rely on, such as Stripe and Cloudflare, may process some of it outside the EU under the EU's Standard Contractual Clauses; our Privacy Policy lists each one and where it processes data. Card details go directly from the guest to Stripe (PCI-DSS Level 1) and never touch our servers at all.",
    ],
  },
  {
    question: "Am I locked in?",
    answer: [
      `No fixed term, we see this as an ongoing partnership rather than a set-term contract. Should your circumstances change, simply provide ${HOST_TERMINATION_NOTICE_DAYS} days' notice so any existing bookings can be honoured smoothly. Your property and business data remain yours. You can download your analytics and invoices at any time.`,
    ],
  },
];

function renderAnswer(answer: AnswerPart[]): ReactNode {
  return answer.map((part, i) =>
    typeof part === "string" ? (
      <span key={i}>{part}</span>
    ) : (
      <a
        key={i}
        href={part.href}
        className="text-white/70 underline decoration-spectrum-lilac/50 underline-offset-[3px] transition-colors hover:text-white hover:decoration-spectrum-lilac"
        target={part.href.startsWith("http") ? "_blank" : undefined}
        rel={part.href.startsWith("http") ? "noopener noreferrer" : undefined}
      >
        {part.text}
      </a>
    ),
  );
}

export function FAQ() {
  return (
    <section id="faq" className="border-t border-white/5 bg-mk-bg px-6 py-24 sm:px-16 sm:py-[120px]">
      <div className="mx-auto max-w-[760px]">
        <div className="mb-[18px] text-[11px] font-medium tracking-[0.15em] text-white/50 uppercase">
          Common Questions
        </div>
        <h2 className="mb-15 font-(family-name:--font-cormorant) text-[40px] leading-[1.04] font-bold tracking-[-1px] text-white sm:text-[62px] sm:tracking-[-1.5px]">
          Answers to the
          <br />
          questions that matter.
        </h2>
        {faqs.map((faq, i) => (
          <details
            key={faq.question}
            className={`group border-t border-white/7 ${i === faqs.length - 1 ? "border-b" : ""}`}
          >
            <summary className="flex list-none items-center justify-between py-6 text-[17px] font-medium tracking-[-0.01em] text-white [&::-webkit-details-marker]:hidden cursor-pointer">
              <span>{faq.question}</span>
              <span className="ml-5 shrink-0 text-[22px] font-light text-white/28 group-open:hidden">+</span>
              <span className="ml-5 hidden shrink-0 text-[22px] font-light text-white/28 group-open:inline">−</span>
            </summary>
            <div className="max-w-[620px] pb-7 text-[15px] leading-[1.8] text-white/42">
              {renderAnswer(faq.answer)}
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}
