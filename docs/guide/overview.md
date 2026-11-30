# Overview & Architecture

A64Core is a modular boot stack for running ARM64e Darwin / XNU kernels on generic AArch64 UEFI platforms.

> [!WARNING]
> A64Core is in early alpha development. ABIs, `config.plist` schemas, and driver interfaces are not yet finalized and may change without notice.

## Boot Chain

```text
UEFI Firmware
  └─► EFI/BOOT/BOOTAA64.EFI (Bootstrap.efi)
        └─► EFI/AC/A64Core.efi (A64CorePkg)
              ├─► Load config.plist & UEFI drivers (AcApfsDxe.efi)
              ├─► Discover APFS system / Recovery volumes
              ├─► Unpack IMG4 / LZFSE / complzss kernelcache
              ├─► Patch Mach-O fileset & prelink configured kexts
              ├─► Synthesize Apple Device Tree (ADT) from ACPI + overlays
              └─► ExitBootServices & EL2 handoff (Direct or SecureLaunch / Slbounce)
                    └─► A64CoreMonitor (EL2)
                          └─► ARM64e XNU Kernel + Kexts (EL1)
```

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
