import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { APP_VERSION, BUILD_ID, CHANGELOG_ENTRIES } from "./embedded.ts";

describe("App Version, Build Manifest & Changelog", () => {
  it("matches root package.json version and embeds valid buildId", () => {
    const pkg = JSON.parse(readFileSync(join(process.cwd(), "..", "package.json"), "utf8"));
    expect(APP_VERSION).toBe(pkg.version);
    expect(typeof BUILD_ID).toBe("string");
    expect(BUILD_ID.length).toBeGreaterThan(0);
  });

  it("embeds changelog.json entries starting with the current version", () => {
    const rawChangelog = JSON.parse(
      readFileSync(join(process.cwd(), "..", "changelog.json"), "utf8")
    ) as Array<{ version: string; title: string; highlights: Array<{ category: string; text: string }> }>;

    expect(Array.isArray(CHANGELOG_ENTRIES)).toBe(true);
    expect(CHANGELOG_ENTRIES.length).toBe(rawChangelog.length);
    expect(CHANGELOG_ENTRIES.length).toBeGreaterThanOrEqual(2);

    const latest = CHANGELOG_ENTRIES[0] as any;
    expect(latest.version).toBe(APP_VERSION);
    expect(latest.title.length).toBeGreaterThan(0);
    expect(Array.isArray(latest.highlights)).toBe(true);
    expect(latest.highlights.length).toBeGreaterThan(0);
  });

  it("aligns frontend/dist/version.json buildId with backend embedded BUILD_ID", () => {
    const distVersionPath = join(process.cwd(), "..", "frontend", "dist", "version.json");
    const distMeta = JSON.parse(readFileSync(distVersionPath, "utf8")) as {
      version: string;
      buildId: string;
    };
    expect(distMeta.version).toBe(APP_VERSION);
    expect(distMeta.buildId).toBe(BUILD_ID);
  });
});
