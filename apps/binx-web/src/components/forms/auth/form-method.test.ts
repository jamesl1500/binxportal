import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FORMS = join(process.cwd(), "src/components/forms");

/**
 * Submitted before React has loaded, a form goes out the browser's own way.
 * That's a GET unless it says otherwise, which would put the password in the
 * address, and from there in browser history and server logs.
 */
describe("forms that take a password or an account's email", () => {
  const forms = ["auth", "account"].flatMap((folder) =>
    readdirSync(join(FORMS, folder), { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(".tsx") && !name.endsWith(".test.tsx"))
      .map((name) => ({ name, source: readFileSync(join(FORMS, folder, name), "utf8") }))
      .filter(({ source }) => source.includes("<form") && /type="(password|email)"|[pP]assword/.test(source)),
  );

  it("are all found", () => expect(forms.length).toBeGreaterThanOrEqual(8));

  it.each(forms)("$name submits with POST", ({ source }) => {
    for (const [tag] of source.matchAll(/<form\b[^>]*/g)) expect(tag).toContain('method="post"');
  });
});
