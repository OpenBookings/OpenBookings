import { SUPPORT_EMAIL } from "@openbookings/site-config";
import { BuildingIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";

/**
 * The dead end of every listing page before onboarding has created a
 * property: one way forward (finish setup) and one way out (support).
 */
export function NoListing() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <BuildingIcon />
        </EmptyMedia>
        <EmptyTitle>No listing yet</EmptyTitle>
        <EmptyDescription>No property is linked to your account yet. We can sort that out for you.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {/* Not /onboarding: a host who finished it is sent straight back to the dashboard. Not /support: it may be switched off. */}
        <Button asChild size="sm">
          <a href={`mailto:${SUPPORT_EMAIL}?subject=My%20listing%20is%20missing`}>Email support</a>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
