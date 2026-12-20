import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { extractBearer, timingSafeStringEqual } from "../src/server/middleware/auth.ts";

describe("auth middleware helpers", () => {
  it("compares strings in constant time", () => {
    assert.equal(timingSafeStringEqual("secret-123", "secret-123"), true);
    assert.equal(timingSafeStringEqual("secret-123", "secret-124"), false);
    assert.equal(timingSafeStringEqual("short", "much-longer-string"), false);
  });

  it("extracts Bearer tokens from Authorization header", () => {
    const reqWithToken = { headers: { authorization: "Bearer tok_abc123" } } as Parameters<
      typeof extractBearer
    >[0];
    const reqMissing = { headers: {} } as Parameters<typeof extractBearer>[0];
    const reqBasic = { headers: { authorization: "Basic dXNlcjpwYXNz" } } as Parameters<
      typeof extractBearer
    >[0];

    assert.equal(extractBearer(reqWithToken), "tok_abc123");
    assert.equal(extractBearer(reqMissing), undefined);
    assert.equal(extractBearer(reqBasic), undefined);
  });
});
