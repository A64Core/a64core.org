# Overview & Architecture

A64Core is a modular boot and runtime stack for running ARM64e Darwin / XNU kernels on generic AArch64 UEFI platforms.

> [!WARNING]
> A64Core is in early alpha development. ABIs, `config.plist` schemas, and driver interfaces are not yet finalized and may change without notice.

## Design Philosophy

A64Core follows a clear hierarchy for bridging Apple Silicon expectations onto standard ARMv8 hardware:

1. **Virtualize at EL2 by default (`A64CoreMonitor`)** — Apple-specific system registers, `GXF`/`SPRR`, `AIC` interrupt semantics, Fast IPI, and missing post-ARMv8.2 instructions are handled transparently at EL2 whenever practical. This avoids invasive binary modifications and improves resilience across macOS updates.
2. **Escalate to binary patching (`Kernel.Patch` / `AcUserPatcher`) only when necessary** — Binary patches are reserved for two cases:
   - **Performance-critical hot paths** where even a lockless EL2 trap is too expensive (for example, rewriting high-frequency Apple counter alias reads directly to standard architectural `CNTVCT_EL0` / `CNTPCT_EL0` in kernel and `dyld_shared_cache`).
   - **Software policies or non-trapping constructs** that EL2 cannot emulate transparently (such as translating GXF opcodes to `HVC`, hooking EL1 undefined-instruction dispatch, or relaxing XNU kernel mount/policy gates).
3. **Keep platform hardware in composable kexts (`org.a64core.driver.*`)** — SoC and peripheral support lives in independent kernel extensions matched through synthesized Apple Device Tree (`a64core,*`) nodes, leaving `A64CorePkg` and `A64CoreMonitor` free of device-specific hardcoding.

## System Architecture

```text
┌────────────────────────────────────────────────────────────────────────┐
│  EL0 / EL1   ARM64e XNU Kernel + Modular Kexts (org.a64core.driver.*) │
│              Generic Kexts (BSD-3-Clause) · Platform Kexts (GPL/BSD)  │
├────────────────────────────────────────────────────────────────────────┤
│  EL2         A64CoreMonitor (Position-Independent Runtime Monitor)    │
│              Sysreg/GXF/ISA Emulation · vAIC over GIC · PSCI SMP · GDB│
├────────────────────────────────────────────────────────────────────────┤
│  UEFI        A64CorePkg (EDK II Bootloader + AcApfsDxe)               │
│              APFS · IMG4/LZFSE · Mach-O Prelink/Patch · ACPI→ADT      │
├────────────────────────────────────────────────────────────────────────┤
│  Hardware    Generic AArch64 UEFI Firmware (EL2 Direct or EL1 Slbounce)│
└────────────────────────────────────────────────────────────────────────┘
```

For the EL2 runtime internals, see [EL2 Monitor & Virtualization](/guide/el2-monitor).

## End-to-End Boot Pipeline

1. **Bootstrap & Driver Loading (`Bootstrap.efi` → `A64Core.efi`)**
   - `EFI/BOOT/BOOTAA64.EFI` (`Bootstrap.efi`) locates and launches `\EFI\AC\A64Core.efi` on the boot ESP (falling back across mounted UEFI filesystems).
   - `AcMainLib` loads `config.plist`, loads enabled UEFI drivers from `UEFI.Drivers` (such as `AcApfsDxe.efi`), and recursively connects controllers.

2. **APFS Volume & Boot Entry Discovery (`AcApfsLib`, `AcBootEntries.c`)**
   - `AcApfsDxe` exposes read-only APFS containers via `EFI_SIMPLE_FILE_SYSTEM_PROTOCOL` (validating Fletcher-64 block checksums and traversing Object Map B-trees).
   - `AcMainLib` discovers bootable **macOS System**, **Paired Recovery**, and **Standalone RecoveryOS** entries, locating `kernelcache`, `StaticTrustCache.img4` / `BaseSystemTrustCache.img4`, `arm64eBaseSystem.dmg`, and the 208-byte SSV / BaseSystem `root-hash` auth blob.

3. **KernelCache Unpacking (`AcImg4Lib`)**
   - Parses IMG4 / IM4P ASN.1 containers and transparently decompresses raw, `complzss` (LZSS + Adler-32), and LZFSE (`bvx-`, `bvxn`, `bvx1`, `bvx2`, `bvx$`) payloads.

4. **Mach-O Fileset Patching & Built-in ARM64e Quirks (`AcMachoLib/MachoPatch.c`)**
   - Extracts `Darwin Kernel Version X.Y.Z` for `MinKernel`/`MaxKernel` gating.
   - Applies OpenCore-compatible `Kernel.Patch` rules (`Find`, `Mask`, `Replace`, `ReplaceMask`, `Count`, `Limit`, `Skip`).
   - Applies enabled built-in ARM64e quirks: `TranslateGxfToHvc`, `InstallUndefHvcHook`, `PatchPauthKeysOff`, `AllowKernelVfsMount`, `DisableAksSepWait`, and `EnableUserPatchHook`.

5. **In-Memory `MH_FILESET` Kext Prelinking (`AcMachoLib/MachoKext.c`)**
   - Injects `MH_KEXT_BUNDLE` (and codeless) kexts directly into the loaded ARM64e `MH_FILESET` BootKC **without relocating any existing kernel or built-in kext segments**.
   - Moves `__PRELINK_INFO` and `__LINKEDIT` above the expanded `__DATA` region, places injected RO/RX segments into the vacated space (extending top-level `__TEXT_EXEC`), and places RW segments immediately after `__DATA`.
   - Rewrites cross-segment `ADRP`/`B`/`BL` instructions, resolves imports against `com.apple.kernel`, built-in fileset kexts, and previously injected kexts, converts `DYLD_CHAINED_PTR_ARM64E_KERNEL` (format 7) fixups to `DYLD_CHAINED_PTR_64_KERNEL_CACHE` (format 8) for native XNU runtime PAC signing, appends `LC_FILESET_ENTRY` commands, and updates `__PRELINK_INFO/__info` XML.

6. **ACPI-to-ADT Synthesis (`AcAcpiLib`, `AcAdtLib`)**
   - Validates and parses firmware ACPI tables (`RSDP`, `XSDT`, `FADT`, `MADT`, `GTDT`, `MCFG`, `SPCR`, `DBG2`) and scans `DSDT`/`SSDT` AML.
   - Synthesizes a binary Apple Device Tree (`/cpus`, `/arm-io/aic`, `/arm-io/uart`, PCIe root complexes, `/chosen`, `/product`, TrustCaches, and root-hash auth blobs), then merges `config.plist` `ADT.Add`, `ADT.Delete`, and binary `ADT.Files` overlays.

7. **Memory Layout, `ExitBootServices`, and EL2 Handoff (`AcHandoffLib`)**
   - Allocates a 32 MiB-aligned contiguous DRAM span for XNU (ensuring no overlap with `A64CoreMonitor`, the 2 MiB `VirtualMmioBase`, or SecureLaunch buffers).
   - Populates XNU ARM64 `boot_args` and `AC_MONITOR_HANDOFF`, exits UEFI Boot Services, flushes caches to PoC, and enters `A64CoreMonitor` via `Direct` EL2 jump or Qualcomm SecureLaunch (`Slbounce`).

## A64CorePkg Internal Layering

`A64CorePkg` separates pure-C `BASE` libraries from UEFI runtime orchestration so core logic can be compiled and verified on Linux/macOS hosts via synthetic unit tests:

```text
UEFI Runtime Layer
  Bootstrap.efi · A64Core.efi · AcApfsDxe.efi · AcMainLib · HandoffUefi.c
─────────────────────────────────────────────────────────────────────────
Pure-C BASE Libraries (host-testable under Tests/)
  AcAcpiLib · AcAdtLib · AcApfsLib · AcConfigurationLib
  AcImg4Lib · AcMachoLib · AcHandoffLib (Layout / Slbounce)
```

## Modular Kext Ecosystem

All A64Core kernel extensions use the `org.a64core.driver.*` bundle identifier prefix and bind to synthesized or overlaid ADT nodes (`a64core,*`):

- **Generic Kexts (`BSD-3-Clause`)** — Architecture-level and reusable drivers (`AcArmSmmu`, `AcArmSmp`, `AcDwc3Xhci`, `AcMemVfs`, `AcSimpleFb`, `AcSoftAes`, `AcUsbHidQuirks`, `AcUserPatcher`).
- **Platform Kexts (`BSD-3-Clause` / `GPL-2.0-only`)** — SoC and board peripherals (`AcQcomGpio`, `AcQcomGcc`, `AcQcomGeniI2c`, `AcQcomUsbPhy`, `AcQcomSpmi`, `AcQcomRtc`, `AcHuaweiEc`) isolated in separate repositories with explicit upstream licensing.

## ESP Directory Layout

```text
EFI/
├── BOOT/
│   └── BOOTAA64.EFI              # Copy of Bootstrap.efi
└── AC/
    ├── A64Core.efi
    ├── config.plist              # Top-level dicts: UEFI, Boot, Video, Platform, Kernel, ADT, Debug
    ├── Drivers/
    │   └── AcApfsDxe.efi         # UEFI.Drivers
    ├── Kexts/                    # Kernel.Add (Kexts/<BundlePath>/...)
    ├── Monitor/
    │   └── A64CoreMonitor.bin    # Default Boot.MonitorPath
    └── TcbLaunch/
        └── tcblaunch.exe         # Default Boot.TcbLaunchPath (optional, Slbounce mode)
```

Additional files referenced by `Kernel.TrustCaches` and `ADT.Files` are resolved relative to `EFI/AC/`.
