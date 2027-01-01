import { expect, test } from "bun:test";
import { POLICY_VERSIONS } from "@openbookings/pricing";
import { GET } from "./route";

// The admin console asks this before a legal release.
test("health says which cancellation rules this app knows, and which legal texts it reads from the database", async () => {
  const before = process.env.LEGAL_SOURCE;
  try {
    process.env.LEGAL_SOURCE = "terms,host-agreement";
    expect(await (await GET()).json()).toMatchObject({ status: "ok", policyVersions: [...POLICY_VERSIONS], legalFromDatabase: ["host-agreement", "terms"] });
  } finally {
    if (before === undefined) delete process.env.LEGAL_SOURCE;
    else process.env.LEGAL_SOURCE = before;
  }
});
