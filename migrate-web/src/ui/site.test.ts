import { expect, test } from "vitest";
import { argusSiteUrl, DEFAULT_ARGUS_SITE } from "./site";

test("M1.9: the link back to Argus is the configured https site, a loopback one for tests, or the live site", () => {
  expect(argusSiteUrl({})).toBe(DEFAULT_ARGUS_SITE);
  expect(argusSiteUrl({ VITE_ARGUS_SITE_URL: "https://argus.world" })).toBe("https://argus.world/");
  expect(argusSiteUrl({ VITE_ARGUS_SITE_URL: "http://127.0.0.1:9/argus-site" })).toBe("http://127.0.0.1:9/argus-site");
  for (const bad of ["javascript:alert(1)", "http://argus.world", "https://user:pw@argus.world", "not a url", "data:text/html,x"]) expect(argusSiteUrl({ VITE_ARGUS_SITE_URL: bad })).toBe(DEFAULT_ARGUS_SITE);
});
