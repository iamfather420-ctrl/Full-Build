# Daisy platform support inventory

## Current Full-Build implementation

The current Daisy AI OS package is a Node/Bun application shell with a browser UI:

- Server entrypoint: daisy-ai-os/server.mjs
- Browser interface: daisy-ai-os/public/daisy-os.html
- Local inference: the first-party LocalInferenceRuntime and approved local model/engine configuration
- Cognitive routing: the event-derived 120-case / 54-node Tether Bubble
- Learning Bubble capture: withheld-only file capture when an absolute storage directory is configured
- Diagnostics: fixed read-only tool allowlist

This is usable as a local application shell. It does not boot or replace the host operating system.

## Platform status

| Platform | Current evidence | Status |
|---|---|---|
| Linux | Node/Bun server and browser UI in current Full-Build; separate archived i386 kernel source | Current app shell is usable; archived kernel is not integrated and reports 0/54 native nodes |
| Android | Native Kotlin/Compose app source and manifest exist under `app/`; native Gradle settings/module wiring is being restored on the Motorola handoff branch | Source present; APK build, device install, and runtime verification remain unverified |
| macOS | Browser UI can be opened from a supported browser | No native macOS adapter or app build in the current package |
| iOS | Browser UI can be opened from a supported browser | No native iOS adapter or app build in the current package |

The PlatformTarget union in the native-os types file is a declaration of intended targets, not proof of native adapters, device integration, or platform certification.

## Kernel boundary

The current Full-Build branch does not contain the archived machine-os kernel source. The source was recovered from solvex-kernel-ui-final8.zip and audited separately; its host tests and ELF checks pass, but QEMU could not be rerun in this environment. It is a minimal i386 Multiboot kernel and explicitly reports 0/54 native nodes. It is not integrated with the current Daisy AI OS shell or local model. See docs/daisy/DAISY_ARCHIVE_AUDIT_2026-12-16.md for the source audit and memory-accounting defect. No bootloader, device drivers, filesystem kernel, scheduler, or hardware abstraction layer is built by the current Daisy AI OS package.

Do not describe the current package as a bootable Linux, Android, iOS, or macOS operating system. The browser shell does not receive host process or device-management authority.

## Required evidence before claiming native support

A platform should be marked implemented only after its native adapter, platform build, installable artifact, device-level tests, secure storage and permission boundary, and a real run receipt exist. A declared target or browser rendering is not a native platform implementation.


## Existing Render staging service boundary

The existing Render service daisy-haminja-staging is a separate live service:

- It is connected to Full-Build on the main branch and uses Dockerfile.render-daisy.
- Auto-deploy is disabled; its latest live deployment is the November 27, 2026 build.
- Its current entrypoint is render-daisy-entrypoint.sh, which starts the existing root server.ts API on the service port.
- Its configured environment-variable names include DATABASE_URL and DAISY_PROXY_SHARED_SECRET. DAISY_OS_API_TOKEN and DAISY_LEARNING_BUBBLE_DIR are not configured.
- No persistent disk is present in the service configuration.

The AI-OS package is an interface/application-shell layer, not a second authoritative Daisy brain. Its activation wrapper delegates to src/brain/DaisyActivationGate.ts, and its runtime now obtains the process-wide getLocalInferenceRuntime() instance also used by the SOLVEX Daisy chat API and ecosystem orchestration. Explicit runtime injection remains available for isolated tests only.

The local development entrypoint daisy-ai-os/server.mjs can still start a standalone shell for development and tests. It is not the production entrypoint and must not be provisioned as a second production Daisy service. The existing Render staging service daisy-haminja-staging continues to run the root server.ts API; its entrypoint must not be replaced to add the shell. Any future production UI exposure should mount the shell's routes/UI into the existing application server and reuse its existing authenticated tenant boundary, rather than creating another listener, API token, model runtime, or independent activation authority.

The existing service was inspected but not modified or redeployed. No second Daisy service should be created. Persistent Learning Bubble storage must use an actual persistent mount; an ephemeral container directory must not be represented as durable storage.


## Archived source audit

The recovered i386 kernel, old Android prototype, health-only PipelineKernel, Grok workspace, and release-verification tools are assessed in docs/daisy/DAISY_ARCHIVE_AUDIT_2026-12-16.md. None of those legacy runtimes were deployed or integrated into the current local-first Daisy shell.
