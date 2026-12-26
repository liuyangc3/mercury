import { describe, expect, it } from "vitest";
import { allowedSessionUrl } from "../src/background/github-session";

describe("GitHub session URL allowlist", () => {
  it("allows github.com, API, and raw hosts", () => {
    expect(allowedSessionUrl("https://github.com/acme/app/raw/main/src/a.ts", [])).toBe(true);
    expect(allowedSessionUrl("https://api.github.com/repos/acme/app", [])).toBe(true);
    expect(allowedSessionUrl("https://raw.githubusercontent.com/acme/app/main/src/a.ts", [])).toBe(true);
  });

  it("allows port-qualified GHES hosts used by browser-session fallback", () => {
    expect(allowedSessionUrl("http://127.0.0.1:37779/acme/app/raw/main/src/a.ts", ["127.0.0.1:37779"])).toBe(true);
    expect(allowedSessionUrl("https://ghes.internal:8443/acme/app/tree-list/abc", ["ghes.internal:8443"])).toBe(true);
  });

  it("rejects non-GitHub hosts and mismatched GHES ports", () => {
    expect(allowedSessionUrl("https://example.com/secret", ["ghes.internal:8443"])).toBe(false);
    expect(allowedSessionUrl("https://ghes.internal:9443/acme/app", ["ghes.internal:8443"])).toBe(false);
    expect(allowedSessionUrl("ftp://github.com/acme/app", [])).toBe(false);
    expect(allowedSessionUrl("not a url", ["127.0.0.1:37779"])).toBe(false);
  });
});
