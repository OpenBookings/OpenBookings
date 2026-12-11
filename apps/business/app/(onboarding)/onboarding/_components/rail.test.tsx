import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { OnboardingRail, PhoneSteps } from "./rail";
import { StepBar } from "./step-bar";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("the onboarding rail", () => {
  const progress = { company: "complete", hotel: "complete", agreement: "awaiting-signer", payments: "none" } as const;

  test("shows the four named steps with their states", () => {
    const html = renderToStaticMarkup(<OnboardingRail progress={progress} current="payments" />);
    expect(text(html)).toContain("Company");
    expect(text(html)).toContain("Payments");
    expect(text(html)).toContain("Saved as you go");
    expect(html.match(/data-state="done"/g)).toHaveLength(2);
    expect(html.match(/data-state="now"/g)).toHaveLength(1);
    expect(html).toContain('aria-current="step"');
    expect(text(html)).toContain("Waiting");
  });

  test("steps not reachable yet are not links", () => {
    const html = renderToStaticMarkup(
      <OnboardingRail progress={{ company: "open", hotel: "open", agreement: "open", payments: "none" }} current="company" />,
    );
    expect(html).toContain('href="/onboarding/company"');
    expect(html).not.toContain('href="/onboarding/hotel"');
    expect(html).not.toContain('href="/onboarding/payments"');
  });

  test("on a phone: the step line and four bars", () => {
    const html = renderToStaticMarkup(<PhoneSteps progress={progress} current="agreement" />);
    expect(text(html)).toContain("Agreement · 3 of 4");
    expect(html.match(/data-state=/g)).toHaveLength(4);
  });
});

describe("the step bar", () => {
  test("step 1: the Privacy link instead of Back", () => {
    const html = renderToStaticMarkup(<StepBar privacy primary={<button type="button">Continue</button>} />);
    expect(html).toContain('href="/legal/host-privacy"');
    expect(text(html)).toContain("Continue");
    expect(text(html)).not.toContain("Back");
  });

  test("later steps: Back", () => {
    const html = renderToStaticMarkup(<StepBar back="/onboarding/company" />);
    expect(html).toContain('href="/onboarding/company"');
    expect(text(html)).toContain("Back");
  });
});
