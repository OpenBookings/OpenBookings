import type { InForce } from "@openbookings/site-config/legal";
import { HOST_AGREEMENT_TITLE } from "@openbookings/authz/host-agreement";
import { Button } from "@/components/ui/button";

/** The agreement hosts accept now: its text on the page, or an operator's own as a link. */
export function AgreementText({ agreement }: { agreement: InForce | null }) {
  if (!agreement) return <p className="text-sm">The {HOST_AGREEMENT_TITLE} can&apos;t be shown right now. Try again in a little while.</p>;
  const link = (
    <a href={agreement.url} target="_blank" rel="noopener noreferrer">
      {agreement.copyUrl ? "Open in a new tab" : `Read the ${HOST_AGREEMENT_TITLE}`}
    </a>
  );
  if (!agreement.copyUrl) {
    return (
      <section className="grid justify-items-start rounded-xl border bg-card px-5 py-6 md:px-8">
        <Button asChild variant="outline">
          {link}
        </Button>
      </section>
    );
  }
  return (
    <section className="grid justify-items-start gap-2">
      <iframe title={HOST_AGREEMENT_TITLE} src={agreement.copyUrl} className="h-[28rem] w-full rounded-xl border bg-white md:h-[36rem]" />
      <Button asChild variant="link" size="sm" className="px-1">
        {link}
      </Button>
    </section>
  );
}
