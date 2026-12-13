import { describe, it, expect } from "vitest";
import { sanitizeRich } from "./sanitize.js";

describe("sanitizeRich formatting", () => {
  it("keeps font size, line spacing, indent and sub/superscript but drops unsafe styles", () => {
    const out = sanitizeRich('<p style="margin-left: 2em; line-height: 1.5; position: fixed; margin-top: expression(x)"><span style="font-size: 14pt">a</span><sup>2</sup></p>');
    expect(out).toContain("margin-left:2em");
    expect(out).toContain("line-height:1.5");
    expect(out).toContain("font-size:14pt");
    expect(out).toContain("<sup>2</sup>");
    expect(out).not.toMatch(/position|expression/);
  });
});
