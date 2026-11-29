import { NoListing } from "@/components/dashboard/no-listing";
import { Spinner } from "@/components/ui/spinner";

/** While the rules load: a quiet spinner, never a skeleton (business app rule). */
export function PricingRulesLoading() {
  return (
    <div role="status" className="flex flex-1 items-center justify-center gap-2 p-8 text-muted-foreground text-sm">
      <Spinner />
      Loading pricing rules
    </div>
  );
}

/** Same dead end as the Rooms page: rules hang off rate plans of a property onboarding creates. */
export function NoProperty() {
  return <NoListing />;
}
