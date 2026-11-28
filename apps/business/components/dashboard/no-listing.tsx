import { BuildingIcon } from "lucide-react";
import Link from "next/link";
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
        <EmptyDescription>Finish setting up your property to see it here.</EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="flex-row justify-center gap-3">
        <Button asChild size="sm">
          <Link href="/onboarding">Finish setup</Link>
        </Button>
        <Button asChild variant="ghost" size="sm">
          <Link href="/support">Contact support</Link>
        </Button>
      </EmptyContent>
    </Empty>
  );
}
