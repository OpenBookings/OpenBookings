import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { getServerSession } from "@/lib/auth";
import { pageAccess } from "@/lib/page-access";
import { NoAccessPage } from "@/components/dashboard/no-access-page";
import { EditAccessProvider } from "@/components/dashboard/edit-access";
import { BreadcrumbLabel } from "@/components/dashboard/breadcrumb-labels";
import { managedBy } from "@/lib/apps/managed";
import { RuleForm } from "../_components/rule-form";
import { PricingRulesLoading } from "../_components/states";
import { loadRuleGroup } from "../_lib/query";
import { RULES_OFF_REASON, sectionOf } from "../_lib/rule-model";

export const metadata: Metadata = { title: "Pricing rule" };

interface PageProps {
  params: Promise<{ groupId: string }>;
}

export default function EditPricingRulePage({ params }: PageProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Suspense fallback={<PricingRulesLoading />}>
        <EditRuleContent params={params} />
      </Suspense>
    </div>
  );
}

async function EditRuleContent({ params }: PageProps) {
  const session = await getServerSession();
  if (!session) redirect("/login");

  const { groupId } = await params;
  // Scoped to the current hotel: another hotel's rule and a made-up id are
  // the same 404.
  const access = await pageAccess("pricingRules");
  if (access.level === "none") return <NoAccessPage navKey="pricingRules" current={access.current} />;
  const { current } = access;
  const loaded = await loadRuleGroup(session, current?.propertyId ?? null, groupId);
  if (!loaded) notFound();
  const section = sectionOf(loaded.rule);
  // Read-only while SiteMinder sets the prices: the rules are off, and saving is refused.
  const managed = (await managedBy(loaded.data.property.id)) !== null;

  return (
    <>
      <BreadcrumbLabel segment="pricing-rules" label="Pricing rules" />
      <BreadcrumbLabel segment={groupId} label={section === "discount" ? "Edit discount" : "Edit price adjustment"} />
      <EditAccessProvider
        canEdit={access.level === "edit" && !managed}
        hotelName={current?.propertyName}
        reason={managed ? RULES_OFF_REASON : null}
      >
        <RuleForm
          section={section}
          propertyId={loaded.data.property.id}
          plans={loaded.data.plans}
          rules={loaded.data.rules}
          rule={loaded.rule}
          planId={null}
        />
      </EditAccessProvider>
    </>
  );
}
