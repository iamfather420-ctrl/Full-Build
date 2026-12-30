import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  commandExists,
  runCommand,
  sha256Hex,
  tarGzipDirectory,
  writeFileEnsured,
  writeIso9660,
  writeOciLayout,
  writeRawImg,
  zipStore,
} from "./platform-packaging.js";
import type { PlatformProductionTarget } from "./platform-production-catalog.js";

export interface VerifiedSolutionInput {
  solutionId: string;
  recommendation: string;
}

export interface RecipeBuildResult {
  artifactName: string;
  bytes: Buffer;
  entrypoint: string;
  expectedRuntimeToken: string;
  toolchain: Record<string, string>;
  logs: string;
}

function tokenFor(solution: VerifiedSolutionInput): string {
  const id = solution.solutionId.replace(/[^A-Za-z0-9._-]/g, "").slice(0, 48) || "SOLUTION";
  return `SOLVEX_OK:${id}`;
}

function cSource(token: string): string {
  return `#include <stdio.h>\nint main(void){puts("${token}");return 0;}\n`;
}

async function toolVersion(command: string, args: string[] = ["--version"]): Promise<string> {
  try {
    const result = await runCommand(command, args, { timeoutMs: 10_000 });
    return (result.stdout || result.stderr).split("\n")[0]?.trim().slice(0, 160) || command;
  } catch {
    return command;
  }
}

async function requireTools(tools: readonly string[]): Promise<string | null> {
  for (const tool of tools) {
    if (!(await commandExists(tool))) return tool;
  }
  return null;
}

async function compileNative(cwd: string, sourceName: string, outputName: string, compiler: string, extra: string[] = []): Promise<void> {
  const result = await runCommand(compiler, [...extra, "-O2", "-o", outputName, sourceName], { cwd, timeoutMs: 30_000 });
  if (result.code !== 0) throw new Error(`NATIVE_COMPILE_FAILED:${result.stderr.slice(0, 300)}`);
}

async function buildWeb(workspace: string, token: string): Promise<RecipeBuildResult> {
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>SOLVEX</title></head><body><p id="status">${token}</p><script src="app.js"></script></body></html>`;
  const js = `document.documentElement.dataset.solvex=${JSON.stringify(token)};`;
  const server = `import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const port = Number(process.env.PORT || 0);
const server = createServer(async (req, res) => {
  const path = req.url === "/app.js" ? "app.js" : "index.html";
  const body = await readFile(new URL(path, import.meta.url));
  res.writeHead(200, { "content-type": path.endsWith(".js") ? "text/javascript" : "text/html" });
  res.end(body);
});
server.listen(port, "127.0.0.1", () => {
  const address = server.address();
  process.stdout.write(JSON.stringify({ port: address.port }) + "\\n");
});
`;
  const bytes = zipStore([
    { path: "index.html", bytes: Buffer.from(html) },
    { path: "app.js", bytes: Buffer.from(js) },
    { path: "server.mjs", bytes: Buffer.from(server) },
  ]);
  await writeFileEnsured(join(workspace, "web.zip"), bytes);
  return {
    artifactName: "web-app.zip", bytes, entrypoint: "server.mjs", expectedRuntimeToken: token,
    toolchain: { node: await toolVersion("node") }, logs: "web zip packaged",
  };
}

async function buildApi(workspace: string, token: string): Promise<RecipeBuildResult> {
  const server = `import { createServer } from "node:http";
const token = ${JSON.stringify(token)};
const server = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, token }));
    return;
  }
  res.writeHead(404); res.end("missing");
});
server.listen(Number(process.env.PORT || 0), "127.0.0.1", () => {
  process.stdout.write(JSON.stringify({ port: server.address().port }) + "\\n");
});
`;
  const pkg = JSON.stringify({ name: "solvex-api", version: "1.0.0", type: "module", main: "server.mjs" });
  const bytes = zipStore([
    { path: "package.json", bytes: Buffer.from(pkg) },
    { path: "server.mjs", bytes: Buffer.from(server) },
  ]);
  await writeFileEnsured(join(workspace, "api.zip"), bytes);
  return {
    artifactName: "api-service.zip", bytes, entrypoint: "server.mjs", expectedRuntimeToken: token,
    toolchain: { node: await toolVersion("node") }, logs: "api zip packaged",
  };
}

async function buildNpmLibrary(workspace: string, token: string): Promise<RecipeBuildResult> {
  const pkgDir = join(workspace, "lib");
  await writeFileEnsured(join(pkgDir, "package.json"), JSON.stringify({
    name: "solvex-sdk", version: "1.0.0", type: "module", main: "index.js",
  }));
  await writeFileEnsured(join(pkgDir, "index.js"), `export const token = ${JSON.stringify(token)};\nexport function ping(){ return token; }\n`);
  const packed = await runCommand("npm", ["pack", "--ignore-scripts"], { cwd: pkgDir, timeoutMs: 30_000 });
  if (packed.code !== 0) throw new Error(`NPM_PACK_FAILED:${packed.stderr.slice(0, 240)}`);
  const tarball = packed.stdout.trim().split("\n").pop() ?? "solvex-sdk-1.0.0.tgz";
  const bytes = await readFile(join(pkgDir, tarball));
  return {
    artifactName: tarball, bytes, entrypoint: "package/index.js", expectedRuntimeToken: token,
    toolchain: { npm: await toolVersion("npm"), node: await toolVersion("node") }, logs: packed.stdout,
  };
}

async function buildLinuxCli(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "main.c"), cSource(token));
  await compileNative(workspace, "main.c", "solvex-cli", "gcc");
  const dist = join(workspace, "dist");
  await writeFileEnsured(join(dist, "solvex-cli"), await readFile(join(workspace, "solvex-cli")), 0o755);
  const archive = join(workspace, "cli.tar.gz");
  await tarGzipDirectory(workspace, dist, archive);
  return {
    artifactName: "solvex-cli-linux.tar.gz", bytes: await readFile(archive), entrypoint: "solvex-cli",
    expectedRuntimeToken: token, toolchain: { gcc: await toolVersion("gcc"), tar: "tar" }, logs: "linux cli compiled",
  };
}

async function buildDeb(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "main.c"), cSource(token));
  await compileNative(workspace, "main.c", "solvex-cli", "gcc");
  const root = join(workspace, "deb");
  await writeFileEnsured(join(root, "DEBIAN/control"),
    "Package: solvex-cli\nVersion: 1.0.0\nArchitecture: amd64\nMaintainer: SOLVEX <noreply@invalid>\nDescription: SOLVEX CLI fixture\n");
  await writeFileEnsured(join(root, "usr/bin/solvex-cli"), await readFile(join(workspace, "solvex-cli")), 0o755);
  const debPath = join(workspace, "solvex-cli_1.0.0_amd64.deb");
  const built = await runCommand("dpkg-deb", ["--build", root, debPath], { timeoutMs: 20_000 });
  if (built.code !== 0) throw new Error(`DEB_BUILD_FAILED:${built.stderr.slice(0, 240)}`);
  return {
    artifactName: "solvex-cli_1.0.0_amd64.deb", bytes: await readFile(debPath), entrypoint: "usr/bin/solvex-cli",
    expectedRuntimeToken: token, toolchain: { gcc: await toolVersion("gcc"), "dpkg-deb": await toolVersion("dpkg-deb", ["--version"]) },
    logs: built.stdout,
  };
}

async function buildRpm(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "main.c"), cSource(token));
  await compileNative(workspace, "main.c", "solvex-cli", "gcc");
  const top = join(workspace, "rpmbuild");
  await writeFileEnsured(join(top, "SPECS/solvex-cli.spec"), `
Name: solvex-cli
Version: 1.0.0
Release: 1
Summary: SOLVEX CLI fixture
License: Proprietary
%description
SOLVEX CLI fixture
%install
mkdir -p %{buildroot}/usr/bin
cp %{_sourcedir}/solvex-cli %{buildroot}/usr/bin/solvex-cli
%files
/usr/bin/solvex-cli
`);
  await writeFileEnsured(join(top, "SOURCES/solvex-cli"), await readFile(join(workspace, "solvex-cli")), 0o755);
  const built = await runCommand("rpmbuild", ["-bb", "--define", `_topdir ${top}`, join(top, "SPECS/solvex-cli.spec")], { timeoutMs: 30_000 });
  if (built.code !== 0) throw new Error(`RPM_BUILD_FAILED:${built.stderr.slice(0, 300)}`);
  const rpmPath = join(top, "RPMS/x86_64/solvex-cli-1.0.0-1.x86_64.rpm");
  return {
    artifactName: "solvex-cli-1.0.0-1.x86_64.rpm", bytes: await readFile(rpmPath), entrypoint: "usr/bin/solvex-cli",
    expectedRuntimeToken: token, toolchain: { gcc: await toolVersion("gcc"), rpmbuild: await toolVersion("rpmbuild") },
    logs: built.stdout,
  };
}

async function buildOci(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "main.c"), cSource(token));
  await compileNative(workspace, "main.c", "solvex-cli", "gcc", ["-static"]);
  const binary = await readFile(join(workspace, "solvex-cli"));
  const layout = writeOciLayout({ binaryName: "solvex-cli", binary, createdAt: "2026-01-01T00:00:00Z" });
  await writeFileEnsured(join(workspace, "image.oci.zip"), layout.archive);
  return {
    artifactName: "solvex-cli.oci.zip", bytes: layout.archive, entrypoint: layout.imageDigest,
    expectedRuntimeToken: token, toolchain: { gcc: await toolVersion("gcc"), oci: "first-party-oci-layout-v1" },
    logs: layout.imageDigest,
  };
}

async function buildWasm(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "main.c"),
    `const char* token(void){return "${token}";}\nint answer(void){return 42;}\n`);
  const compiled = await runCommand("clang", [
    "--target=wasm32", "-nostdlib", "-Wl,--no-entry", "-Wl,--export=answer", "-Wl,--export=token",
    "-o", "module.wasm", "main.c",
  ], { cwd: workspace, timeoutMs: 30_000 });
  if (compiled.code !== 0) throw new Error(`WASM_COMPILE_FAILED:${compiled.stderr.slice(0, 300)}`);
  return {
    artifactName: "module.wasm", bytes: await readFile(join(workspace, "module.wasm")), entrypoint: "answer",
    expectedRuntimeToken: token, toolchain: { clang: await toolVersion("clang"), "wasm-ld": await toolVersion("wasm-ld") },
    logs: compiled.stderr,
  };
}

async function buildJar(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "SolvexCli.java"),
    `public class SolvexCli { public static void main(String[] args) { System.out.println("${token}"); } }\n`);
  const compiled = await runCommand("javac", ["SolvexCli.java"], { cwd: workspace, timeoutMs: 20_000 });
  if (compiled.code !== 0) throw new Error(`JAR_COMPILE_FAILED:${compiled.stderr.slice(0, 240)}`);
  const packed = await runCommand("jar", ["cfe", "solvex-cli.jar", "SolvexCli", "SolvexCli.class"], { cwd: workspace, timeoutMs: 20_000 });
  if (packed.code !== 0) throw new Error(`JAR_PACK_FAILED:${packed.stderr.slice(0, 240)}`);
  return {
    artifactName: "solvex-cli.jar", bytes: await readFile(join(workspace, "solvex-cli.jar")), entrypoint: "SolvexCli",
    expectedRuntimeToken: token, toolchain: { javac: await toolVersion("javac", ["-version"]), jar: "jar" },
    logs: compiled.stderr,
  };
}

async function findAndroidBuildTools(): Promise<{ aapt2?: string; d8?: string; zipalign?: string; apksigner?: string; androidJar?: string }> {
  const home = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || "";
  const candidates = [
    home,
    "/usr/local/lib/android/sdk",
    "/usr/lib/android-sdk",
    join(process.env.HOME || "", "Android/Sdk"),
  ].filter(Boolean);
  for (const root of candidates) {
    let platforms: string[] = [];
    let buildTools: string[] = [];
    try { platforms = (await readdir(join(root, "platforms"))).filter(name => name.startsWith("android-")).sort().reverse(); } catch { /* missing sdk */ }
    try { buildTools = (await readdir(join(root, "build-tools"))).sort().reverse(); } catch { /* missing sdk */ }
    const platform = platforms[0];
    const tools = buildTools[0];
    if (!platform || !tools) continue;
    const androidJar = join(root, "platforms", platform, "android.jar");
    try { await readFile(androidJar); } catch { continue; }
    return {
      aapt2: (await commandExists("aapt2")) ? "aapt2" : join(root, "build-tools", tools, process.platform === "win32" ? "aapt2.exe" : "aapt2"),
      d8: (await commandExists("d8")) ? "d8" : join(root, "build-tools", tools, process.platform === "win32" ? "d8.bat" : "d8"),
      zipalign: "zipalign",
      apksigner: "apksigner",
      androidJar,
    };
  }
  if (await commandExists("aapt2") && await commandExists("d8")) {
    return { aapt2: "aapt2", d8: "d8", zipalign: "zipalign", apksigner: "apksigner" };
  }
  return {};
}

async function buildAndroidPackage(workspace: string, token: string, format: "apk" | "aab"): Promise<RecipeBuildResult> {
  const tools = await findAndroidBuildTools();
  if (!tools.androidJar || !tools.aapt2 || !tools.d8) {
    throw new Error("ANDROID_SDK_UNAVAILABLE");
  }
  await writeFileEnsured(join(workspace, "AndroidManifest.xml"),
    `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.solvex.fixture" android:versionCode="1" android:versionName="1.0.0">
  <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="34"/>
  <application android:label="SOLVEX Fixture" android:hasCode="true">
    <activity android:name=".MainActivity" android:exported="true">
      <intent-filter>
        <action android:name="android.intent.action.MAIN"/>
        <category android:name="android.intent.category.LAUNCHER"/>
      </intent-filter>
    </activity>
  </application>
</manifest>`);
  await writeFileEnsured(join(workspace, "src/com/solvex/fixture/MainActivity.java"),
    `package com.solvex.fixture;
public class MainActivity extends android.app.Activity {
  public static String token() { return "${token}"; }
  @Override public void onCreate(android.os.Bundle state) { super.onCreate(state); }
}
`);
  const compiled = await runCommand("javac", ["-classpath", tools.androidJar, "-d", "classes", "src/com/solvex/fixture/MainActivity.java"], {
    cwd: workspace, timeoutMs: 30_000,
  });
  if (compiled.code !== 0) throw new Error(`ANDROID_JAVAC_FAILED:${compiled.stderr.slice(0, 300)}`);
  const dex = await runCommand(tools.d8, ["--min-api", "26", "--output", workspace, join(workspace, "classes/com/solvex/fixture/MainActivity.class")], {
    cwd: workspace, timeoutMs: 30_000,
  });
  if (dex.code !== 0) throw new Error(`ANDROID_D8_FAILED:${dex.stderr.slice(0, 300)}`);
  const unsigned = join(workspace, "unsigned.apk");
  const linked = await runCommand(tools.aapt2, ["link", "-o", unsigned, "-I", tools.androidJar, "--manifest", "AndroidManifest.xml"], {
    cwd: workspace, timeoutMs: 30_000,
  });
  if (linked.code !== 0) throw new Error(`ANDROID_AAPT_FAILED:${linked.stderr.slice(0, 300)}`);
  const withDex = await runCommand("jar", ["uf", unsigned, "classes.dex"], { cwd: workspace, timeoutMs: 15_000 });
  if (withDex.code !== 0) throw new Error(`ANDROID_DEX_PACK_FAILED:${withDex.stderr.slice(0, 240)}`);
  if (format === "apk") {
    return {
      artifactName: "solvex-fixture.apk", bytes: await readFile(unsigned), entrypoint: "com.solvex.fixture.MainActivity",
      expectedRuntimeToken: token, toolchain: { javac: await toolVersion("javac", ["-version"]), aapt2: tools.aapt2, d8: tools.d8 },
      logs: "android apk assembled",
    };
  }
  const aabRoot = join(workspace, "aab");
  await writeFileEnsured(join(aabRoot, "BundleConfig.pb"), Buffer.from([0x0a, 0x00]));
  await writeFileEnsured(join(aabRoot, "base/manifest/AndroidManifest.xml"), await readFile(join(workspace, "AndroidManifest.xml")));
  await writeFileEnsured(join(aabRoot, "base/dex/classes.dex"), await readFile(join(workspace, "classes.dex")));
  const aabBytes = zipStore([
    { path: "BundleConfig.pb", bytes: await readFile(join(aabRoot, "BundleConfig.pb")) },
    { path: "base/manifest/AndroidManifest.xml", bytes: await readFile(join(aabRoot, "base/manifest/AndroidManifest.xml")) },
    { path: "base/dex/classes.dex", bytes: await readFile(join(aabRoot, "base/dex/classes.dex")) },
  ]);
  return {
    artifactName: "solvex-fixture.aab", bytes: aabBytes, entrypoint: "base/dex/classes.dex",
    expectedRuntimeToken: token, toolchain: { javac: await toolVersion("javac", ["-version"]), d8: tools.d8 },
    logs: "android aab assembled",
  };
}

async function buildWindowsExe(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "main.c"), cSource(token));
  const compilers = ["x86_64-w64-mingw32-gcc", "gcc", "cl"];
  let used = "";
  for (const compiler of compilers) {
    if (!(await commandExists(compiler))) continue;
    const output = "solvex-cli.exe";
    const args = compiler === "cl" ? ["/nologo", "/Fe:solvex-cli.exe", "main.c"] : ["-O2", "-o", output, "main.c"];
    const compiled = await runCommand(compiler, args, { cwd: workspace, timeoutMs: 30_000 });
    if (compiled.code === 0) { used = compiler; break; }
  }
  if (!used && process.platform === "win32") {
    const vswhere = "C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe";
    const found = await runCommand(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64", "-property", "installationPath"], { timeoutMs: 15_000 }).catch(() => ({ code: 1, stdout: "", stderr: "" }));
    const installPath = found.stdout.trim();
    if (installPath) {
      const vcvars = join(installPath, "VC/Auxiliary/Build/vcvars64.bat");
      const compiled = await runCommand("cmd.exe", ["/c", `call "${vcvars}" && cl /nologo /Fe:solvex-cli.exe main.c`], { cwd: workspace, timeoutMs: 60_000 });
      if (compiled.code === 0) used = "cl";
    }
  }
  if (!used) throw new Error("WINDOWS_COMPILER_UNAVAILABLE");
  return {
    artifactName: "solvex-cli.exe", bytes: await readFile(join(workspace, "solvex-cli.exe")), entrypoint: "solvex-cli.exe",
    expectedRuntimeToken: token, toolchain: { compiler: used, version: await toolVersion(used === "cl" ? "cl" : used, used === "cl" ? [] : ["--version"]) },
    logs: `compiled with ${used}`,
  };
}

async function buildWindowsMsi(workspace: string, token: string): Promise<RecipeBuildResult> {
  const exe = await buildWindowsExe(workspace, token);
  await writeFileEnsured(join(workspace, "solvex-cli.exe"), exe.bytes);
  if (!(await commandExists("wix")) && !(await commandExists("candle"))) {
    throw new Error("WIX_UNAVAILABLE");
  }
  await writeFileEnsured(join(workspace, "product.wxs"), `<?xml version="1.0"?>
<Wix xmlns="http://wixtoolset.org/schemas/v4/wxs">
  <Package Name="SOLVEX CLI" Manufacturer="SOLVEX" Version="1.0.0" UpgradeCode="8d7d4d2a-4c1e-4d2a-9c11-0f0f0f0f0f0f">
    <MajorUpgrade DowngradeErrorMessage="A newer version is already installed." />
    <MediaTemplate EmbedCab="yes" />
    <StandardDirectory Id="ProgramFiles6432Folder">
      <Directory Id="INSTALLDIR" Name="SOLVEX">
        <Component Id="Cli" Guid="1d7d4d2a-4c1e-4d2a-9c11-0f0f0f0f0f0f">
          <File Id="CliExe" Source="solvex-cli.exe" KeyPath="yes" />
        </Component>
      </Directory>
    </StandardDirectory>
  </Package>
</Wix>`);
  if (await commandExists("wix")) {
    await runCommand("wix", ["eula", "accept", "wix7"], { timeoutMs: 15_000 }).catch(() => undefined);
    const built = await runCommand("wix", ["build", "product.wxs", "-o", "solvex-cli.msi"], { cwd: workspace, timeoutMs: 60_000 });
    if (built.code !== 0) throw new Error(`MSI_BUILD_FAILED:${(built.stderr || built.stdout).slice(0, 500)}`);
  } else {
    const candle = await runCommand("candle", ["product.wxs"], { cwd: workspace, timeoutMs: 30_000 });
    if (candle.code !== 0) throw new Error(`MSI_CANDLE_FAILED:${candle.stderr.slice(0, 300)}`);
    const light = await runCommand("light", ["product.wixobj", "-o", "solvex-cli.msi"], { cwd: workspace, timeoutMs: 30_000 });
    if (light.code !== 0) throw new Error(`MSI_LIGHT_FAILED:${light.stderr.slice(0, 300)}`);
  }
  return {
    artifactName: "solvex-cli.msi", bytes: await readFile(join(workspace, "solvex-cli.msi")), entrypoint: "solvex-cli.exe",
    expectedRuntimeToken: token, toolchain: { ...exe.toolchain, wix: "wix" }, logs: "msi packaged",
  };
}

async function buildMacDmg(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "main.c"), cSource(token));
  await compileNative(workspace, "main.c", "solvex-cli", "clang");
  const root = join(workspace, "dmgroot");
  await writeFileEnsured(join(root, "solvex-cli"), await readFile(join(workspace, "solvex-cli")), 0o755);
  const dmg = join(workspace, "solvex-cli.dmg");
  const built = await runCommand("hdiutil", ["create", "-volname", "SOLVEX", "-srcfolder", root, "-ov", "-format", "UDZO", dmg], { timeoutMs: 60_000 });
  if (built.code !== 0) throw new Error(`DMG_BUILD_FAILED:${built.stderr.slice(0, 300)}`);
  return {
    artifactName: "solvex-cli.dmg", bytes: await readFile(dmg), entrypoint: "solvex-cli",
    expectedRuntimeToken: token, toolchain: { clang: await toolVersion("clang"), hdiutil: "hdiutil" }, logs: built.stdout,
  };
}

async function buildIosIpa(workspace: string, token: string): Promise<RecipeBuildResult> {
  if (!(await commandExists("xcrun"))) throw new Error("XCODE_UNAVAILABLE");
  await writeFileEnsured(join(workspace, "main.c"), cSource(token));
  const sdk = await runCommand("xcrun", ["--sdk", "iphonesimulator", "--show-sdk-path"], { timeoutMs: 15_000 });
  if (sdk.code !== 0) throw new Error(`IOS_SDK_UNAVAILABLE:${sdk.stderr.slice(0, 200)}`);
  const app = join(workspace, "Payload/SolvexFixture.app");
  await writeFileEnsured(join(app, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>com.solvex.fixture</string>
  <key>CFBundleName</key><string>SolvexFixture</string>
  <key>CFBundleExecutable</key><string>SolvexFixture</string>
  <key>CFBundleVersion</key><string>1.0.0</string>
  <key>CFBundleShortVersionString</key><string>1.0.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSRequiresIPhoneOS</key><true/>
</dict></plist>`);
  const compiled = await runCommand("xcrun", [
    "--sdk", "iphonesimulator", "clang", "-isysroot", sdk.stdout.trim(),
    "-o", join(app, "SolvexFixture"), join(workspace, "main.c"),
  ], { timeoutMs: 30_000 });
  if (compiled.code !== 0) throw new Error(`IOS_COMPILE_FAILED:${compiled.stderr.slice(0, 300)}`);
  const ipa = zipStore([
    { path: "Payload/SolvexFixture.app/Info.plist", bytes: await readFile(join(app, "Info.plist")) },
    { path: "Payload/SolvexFixture.app/SolvexFixture", bytes: await readFile(join(app, "SolvexFixture")) },
  ]);
  return {
    artifactName: "SolvexFixture.ipa", bytes: ipa, entrypoint: "Payload/SolvexFixture.app/SolvexFixture",
    expectedRuntimeToken: token,
    toolchain: { xcrun: "xcrun", sdk: sdk.stdout.trim().slice(0, 160) },
    logs: "unsigned simulator IPA packaged; device signing requires an Apple developer certificate",
  };
}

async function buildFirmware(workspace: string, token: string): Promise<RecipeBuildResult> {
  await writeFileEnsured(join(workspace, "firmware.c"),
    `volatile const char token[] = "${token}";\nint firmware_main(void){return token[0];}\n`);
  const compiled = await runCommand("arm-none-eabi-gcc", [
    "-mcpu=cortex-m3", "-mthumb", "-ffreestanding", "-nostdlib", "-c", "firmware.c", "-o", "firmware.o",
  ], { cwd: workspace, timeoutMs: 20_000 });
  if (compiled.code !== 0) throw new Error(`FIRMWARE_COMPILE_FAILED:${compiled.stderr.slice(0, 300)}`);
  const dist = join(workspace, "fw");
  await writeFileEnsured(join(dist, "firmware.o"), await readFile(join(workspace, "firmware.o")));
  await writeFileEnsured(join(dist, "TOKEN.txt"), `${token}\n`);
  const archive = join(workspace, "firmware.tar.gz");
  await tarGzipDirectory(workspace, dist, archive);
  return {
    artifactName: "firmware-cortex-m3.tar.gz", bytes: await readFile(archive), entrypoint: "firmware.o",
    expectedRuntimeToken: token,
    toolchain: { "arm-none-eabi-gcc": await toolVersion("arm-none-eabi-gcc") },
    logs: "firmware object compiled; hardware flash not performed",
  };
}

async function buildIso(_workspace: string, token: string): Promise<RecipeBuildResult> {
  const bytes = writeIso9660("TOKEN.TXT", Buffer.from(`${token}\n`));
  return {
    artifactName: "solvex.iso", bytes, entrypoint: "TOKEN.TXT", expectedRuntimeToken: token,
    toolchain: { iso: "first-party-iso9660-v1" }, logs: "iso9660 written",
  };
}

async function buildImg(_workspace: string, token: string): Promise<RecipeBuildResult> {
  const bytes = writeRawImg(Buffer.from(`${token}\n`));
  return {
    artifactName: "solvex.img", bytes, entrypoint: "TOKEN.TXT", expectedRuntimeToken: token,
    toolchain: { img: "first-party-solveximg-v1" }, logs: "raw img written",
  };
}

export async function runPlatformBuildRecipe(input: {
  target: PlatformProductionTarget;
  solution: VerifiedSolutionInput;
}): Promise<RecipeBuildResult> {
  const missing = await requireTools(input.target.requiredTools);
  if (missing) throw new Error(`TOOLCHAIN_MISSING:${missing}`);
  const workspace = await mkdtemp(join(tmpdir(), `solvex-${input.target.id}-`));
  const token = tokenFor(input.solution);
  try {
    switch (input.target.id) {
      case "web_app": return await buildWeb(workspace, token);
      case "api_service": return await buildApi(workspace, token);
      case "library_sdk": return await buildNpmLibrary(workspace, token);
      case "cli_linux": return await buildLinuxCli(workspace, token);
      case "linux_deb": return await buildDeb(workspace, token);
      case "linux_rpm": return await buildRpm(workspace, token);
      case "oci_container": return await buildOci(workspace, token);
      case "wasm": return await buildWasm(workspace, token);
      case "jar": return await buildJar(workspace, token);
      case "android_apk": return await buildAndroidPackage(workspace, token, "apk");
      case "android_aab": return await buildAndroidPackage(workspace, token, "aab");
      case "windows_exe": return await buildWindowsExe(workspace, token);
      case "windows_msi": return await buildWindowsMsi(workspace, token);
      case "macos_dmg": return await buildMacDmg(workspace, token);
      case "ios_ipa": return await buildIosIpa(workspace, token);
      case "firmware": return await buildFirmware(workspace, token);
      case "iso": return await buildIso(workspace, token);
      case "img": return await buildImg(workspace, token);
      default: throw new Error("UNKNOWN_PLATFORM_TARGET");
    }
  } finally {
    await rm(workspace, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function recipeDigest(): string {
  return sha256Hex("SOLVEX_PLATFORM_BUILD_RECIPES_V1");
}
