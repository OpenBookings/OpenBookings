"use client";

import { ConsoleLink } from "@/components/dashboard/console-link";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { saveContact } from "../../_lib/actions";
import { SectionForm } from "../../../_components/section-form";
import type { SectionProps } from "./props";

export function ContactSection({ data, onDirtyChange }: SectionProps) {
  const { property, content } = data;

  return (
    <SectionForm
      sectionId="contact"
      title="Contact"
      description="How guests reach this hotel. Shown on your page under 'View business details'."
      entityId={property.id}
      initialValues={{
        contactEmail: content.contactEmail ?? "",
        contactPhone: content.contactPhone ?? "",
      }}
      action={saveContact}
      onDirtyChange={onDirtyChange}
    >
      {(state, pending) => (
        <FieldGroup className="max-w-2xl">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field data-invalid={!!state.errors?.contactEmail}>
              <FieldLabel htmlFor="contactEmail">Contact email</FieldLabel>
              <Input
                id="contactEmail"
                name="contactEmail"
                type="email"
                defaultValue={state.values.contactEmail}
                disabled={pending}
                aria-invalid={!!state.errors?.contactEmail}
              />
              {state.errors?.contactEmail && <FieldError>{state.errors.contactEmail[0]}</FieldError>}
            </Field>

            <Field data-invalid={!!state.errors?.contactPhone}>
              <FieldLabel htmlFor="contactPhone">Contact phone</FieldLabel>
              <Input
                id="contactPhone"
                name="contactPhone"
                type="tel"
                defaultValue={state.values.contactPhone}
                disabled={pending}
                aria-invalid={!!state.errors?.contactPhone}
              />
              {state.errors?.contactPhone && <FieldError>{state.errors.contactPhone[0]}</FieldError>}
            </Field>
          </div>

          <Field>
            <FieldLabel>Company details</FieldLabel>
            <FieldDescription>
              Guests also see your company&apos;s legal name, registered address, registration number and VAT
              number. They are the same for every hotel, so you change them in{" "}
              <Button variant="link" size="sm" asChild className="h-auto p-0">
                <ConsoleLink href="/dashboard/finance/billing#billing-details">Billing</ConsoleLink>
              </Button>
              .
            </FieldDescription>
          </Field>
        </FieldGroup>
      )}
    </SectionForm>
  );
}
