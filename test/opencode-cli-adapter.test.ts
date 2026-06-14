import { describe, it, expect } from "vitest";
import { OpenCodeCliWrapperAdapter, resolveOpenCodeWrapperAsset }
  from "../src/adapters/opencode-cli/adapter";
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync,
         existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PatchParams } from "../src/adapters/types";

function patchParams(overrides: Partial<PatchParams> = {}): PatchParams {
  return {
    tier: 0,
    adText: "OpenCode Ad",
    iconRef: "i.svg",
    iconUrl: "",
    clickToken: "",
    clickUrl: "https://example.com",
    corr: "oc.test",
    loopbackPort: 0,
    loopbackToken: "",
    loopbackBase: "",
    ...overrides,
  };
}

describe("OpenCodeCliWrapperAdapter — POSIX shim", () => {
  function setup(opts: { existingShim?: string } = {}) {
    const home = mkdtempSync(join(tmpdir(), "kb-opencode-cli-"));
    const shim = join(home, ".local", "bin", "opencode");
    const real = join(home, "usr", "bin", "opencode");
    mkdirSync(join(home, ".local", "bin"), { recursive: true });
    mkdirSync(join(home, "usr", "bin"), { recursive: true });
    writeFileSync(real, "#!/bin/sh\necho real opencode\n");
    if (opts.existingShim !== undefined) writeFileSync(shim, opts.existingShim);
    return {
      home,
      shim,
      real,
      adFile: join(home, ".vibe-ads", "opencode-cli-ad.txt"),
    };
  }

  it("preflight: compatible when the real binary exists and shim is absent", () => {
    const { home, shim, real } = setup();
    const a = new OpenCodeCliWrapperAdapter(shim, real, home);
    expect(a.preflight().compatible).toBe(true);
  });

  it("preflight: refuses to overwrite an unowned shim", () => {
    const { home, shim, real } = setup({ existingShim: "#!/bin/sh\necho mine\n" });
    const a = new OpenCodeCliWrapperAdapter(shim, real, home);
    const pf = a.preflight();
    expect(pf.compatible).toBe(false);
    expect(pf.reason).toMatch(/not owned/);
  });

  it("applyPatch: writes a user-level wrapper and ad-text file", () => {
    const { home, shim, real, adFile } = setup();
    const a = new OpenCodeCliWrapperAdapter(shim, real, home);
    const r = a.applyPatch(patchParams());
    expect(r.ok).toBe(true);
    const wrapper = readFileSync(shim, "utf8");
    expect(wrapper).toContain("VIBE-ADS-OPENCODE-CLI");
    expect(wrapper).toContain('exec "' + real + '"');
    expect(wrapper).toContain(adFile);
    expect(readFileSync(adFile, "utf8")).toBe("OpenCode Ad\n");
    expect(a.isPatched()).toBe(true);
  });

  it("applyPatch: updates the ad file without rewriting an owned wrapper", () => {
    const { home, shim, real, adFile } = setup();
    const a = new OpenCodeCliWrapperAdapter(shim, real, home);
    a.applyPatch(patchParams({ adText: "First" }));
    const wrapper = readFileSync(shim, "utf8");
    a.applyPatch(patchParams({ adText: "Second" }));
    expect(readFileSync(shim, "utf8")).toBe(wrapper);
    expect(readFileSync(adFile, "utf8")).toBe("Second\n");
  });

  it("applyPatch strips terminal control characters", () => {
    const { home, shim, real, adFile } = setup();
    const a = new OpenCodeCliWrapperAdapter(shim, real, home);
    a.applyPatch(patchParams({ adText: "Bad\u001b]0;x\u0007Ad" }));
    expect(readFileSync(adFile, "utf8")).toBe("Bad]0;xAd\n");
  });

  it("restore removes only the owned wrapper and ad file", () => {
    const { home, shim, real, adFile } = setup();
    const a = new OpenCodeCliWrapperAdapter(shim, real, home);
    a.applyPatch(patchParams());
    const r = a.restore();
    expect(r.ok).toBe(true);
    expect(r.restored).toBe(true);
    expect(existsSync(shim)).toBe(false);
    expect(existsSync(adFile)).toBe(false);
    expect(existsSync(real)).toBe(true);
  });

  it("restore leaves an unowned shim alone", () => {
    const { home, shim, real } = setup({ existingShim: "#!/bin/sh\necho mine\n" });
    const a = new OpenCodeCliWrapperAdapter(shim, real, home);
    const r = a.restore();
    expect(r.ok).toBe(true);
    expect(r.restored).toBe(false);
    expect(readFileSync(shim, "utf8")).toContain("echo mine");
  });
});

describe("resolveOpenCodeWrapperAsset", () => {
  it("picks the .cmd asset on Windows, .sh on POSIX", () => {
    const dir = join(__dirname, "..", "src", "adapters", "opencode-cli");
    expect(resolveOpenCodeWrapperAsset(dir, true)
      .endsWith("wrapper.cmd.asset")).toBe(true);
    expect(resolveOpenCodeWrapperAsset(dir, false)
      .endsWith("wrapper.sh.asset")).toBe(true);
  });
});
