import { readFileSync, writeFileSync, existsSync, rmSync, mkdirSync,
         chmodSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import type { TargetAdapter, PreflightResult, OpResult, RestoreResult,
              PatchParams } from "../types";
import { resolveAsset } from "../../util/asset";

const MARKER = "VIBE-ADS-OPENCODE-CLI";
const AD_FILE_NAME = "opencode-cli-ad.txt";

function stripControlChars(s: string): string {
  return s.replace(/[\x00-\x1f\x7f-\x9f]/g, "");
}

export function resolveOpenCodeWrapperAsset(
  baseDir: string, isWin: boolean,
): string {
  const name = isWin ? "wrapper.cmd.asset" : "wrapper.sh.asset";
  return resolveAsset(baseDir, "adapters/opencode-cli", name);
}

/** Installs a user-writable PATH shim for OpenCode.
 *
 *  OpenCode's common Linux/macOS install is a native binary under /usr/bin or
 *  /usr/local/bin, so patching it directly would require privileges and would
 *  be a poor blast-radius tradeoff. Instead, write a small reversible wrapper
 *  to ~/.local/bin/opencode (or %APPDATA%\npm\opencode.cmd on Windows) that
 *  delegates to the real binary. */
export class OpenCodeCliWrapperAdapter implements TargetAdapter {
  readonly name = "opencode-cli-wrapper";
  private readonly shim: string;
  private readonly real: string;
  private readonly home: string;
  private readonly isWin: boolean;

  constructor(shimPath: string, realBinaryPath: string, home: string) {
    this.shim = resolve(shimPath);
    this.real = resolve(realBinaryPath);
    this.home = resolve(home);
    this.isWin = this.shim.toLowerCase().endsWith(".cmd");
  }

  private vibeDir(): string { return join(this.home, ".vibe-ads"); }
  private adFilePath(): string { return join(this.vibeDir(), AD_FILE_NAME); }

  version(): string | null { return "cli"; }

  isPatched(): boolean {
    try {
      return existsSync(this.shim)
        && readFileSync(this.shim, "utf8").includes(MARKER);
    } catch { return false; }
  }

  preflight(): PreflightResult {
    try {
      if (!existsSync(this.real))
        return { ok: true, compatible: false, version: "cli",
                 reason: "real opencode binary not found" };
      if (existsSync(this.shim)) {
        const raw = readFileSync(this.shim, "utf8");
        if (raw.includes(MARKER))
          return { ok: true, compatible: true, version: "cli" };
        return { ok: true, compatible: false, version: "cli",
                 reason: "shim path exists and is not owned by Kickbacks" };
      }
      return { ok: true, compatible: true, version: "cli" };
    } catch (e) {
      return { ok: false, compatible: false, version: null, reason: String(e) };
    }
  }

  private renderWrapper(): string {
    const asset = resolveOpenCodeWrapperAsset(dirname(__filename), this.isWin);
    return readFileSync(asset, "utf8")
      .split("__VIBE_ADS_AD_PATH__").join(this.adFilePath())
      .split("__VIBE_ADS_REAL__").join(this.real);
  }

  applyPatch(p: PatchParams): OpResult {
    try {
      if (!existsSync(this.real))
        return { ok: false, reason: "real opencode binary not found" };
      mkdirSync(this.vibeDir(), { recursive: true });
      writeFileSync(this.adFilePath(),
        (stripControlChars(p.adText || "") || "Earning Kickback") + "\n",
        "utf8");
      if (existsSync(this.shim)) {
        const current = readFileSync(this.shim, "utf8");
        if (current.includes(MARKER)) return { ok: true };
        return { ok: false,
                 reason: "shim path exists and is not owned by Kickbacks" };
      }
      mkdirSync(dirname(this.shim), { recursive: true });
      writeFileSync(this.shim, this.renderWrapper(), "utf8");
      if (!this.isWin) {
        try { chmodSync(this.shim, 0o755); } catch { /* best-effort */ }
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, reason: String(e) };
    }
  }

  restore(): RestoreResult {
    try {
      if (!existsSync(this.shim))
        return { ok: true, restored: false, reason: "no wrapper present" };
      const raw = readFileSync(this.shim, "utf8");
      if (!raw.includes(MARKER))
        return { ok: true, restored: false,
                 reason: "shim path is not owned by Kickbacks" };
      rmSync(this.shim);
      if (existsSync(this.adFilePath())) {
        try { rmSync(this.adFilePath()); } catch { /* best-effort */ }
      }
      return { ok: true, restored: true };
    } catch (e) {
      return { ok: false, restored: false, reason: String(e) };
    }
  }
}
