import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { VERSION_APP } from "./version";

const RAIZ = process.cwd();

describe("VERSION_APP (SSOT de versión)", () => {
  it("coincide con package.json, Cargo.toml, tauri.conf.json y la última versión de CHANGELOG.md", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(RAIZ, "package.json"), "utf8")) as {
      version: string;
    };
    const tauriConf = JSON.parse(
      fs.readFileSync(path.join(RAIZ, "src-tauri", "tauri.conf.json"), "utf8"),
    ) as { version: string };
    const cargoToml = fs.readFileSync(path.join(RAIZ, "src-tauri", "Cargo.toml"), "utf8");
    const matchCargo = cargoToml.match(/^version\s*=\s*"([^"]+)"/m);
    const changelog = fs.readFileSync(path.join(RAIZ, "CHANGELOG.md"), "utf8");
    const matchChangelog = changelog.match(/^## \[(\d+\.\d+\.\d+)\]/m);

    expect(VERSION_APP).toMatch(/^\d+\.\d+\.\d+$/);
    expect(VERSION_APP).toBe(pkg.version);
    expect(VERSION_APP).toBe(tauriConf.version);
    expect(VERSION_APP).toBe(matchCargo?.[1]);
    expect(VERSION_APP).toBe(matchChangelog?.[1]);
  });
});
