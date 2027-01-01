import { expect, test } from "bun:test";
import { POLICY_VERSIONS } from "@openbookings/pricing";
import { GET } from "./route";

// The admin console asks this before a legal release that needs a set of rules.
test("health says which cancellation rules this app knows", async () => {
  expect(await (await GET()).json()).toMatchObject({ status: "ok", policyVersions: [...POLICY_VERSIONS] });
});
