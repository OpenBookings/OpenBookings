import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

/** A page that is not built yet: what it will be, and somewhere useful to go meanwhile. */
export function ComingSoon({
  title,
  action,
}: {
  title: string;
  /** Where to go in the meantime. External links open in a new tab. */
  action?: { label: string; href: string };
}) {
  return (
    <Empty className="mx-4 rounded-xl border py-20 lg:mx-6">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <Sparkles />
        </EmptyMedia>
        <EmptyTitle>{title} is coming soon</EmptyTitle>
      </EmptyHeader>
      {action ? (
        <EmptyContent>
          <Button asChild variant="outline" size="sm">
            <a href={action.href} target="_blank" rel="noreferrer">
              {action.label}
            </a>
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
