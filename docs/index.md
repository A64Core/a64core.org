---
layout: home

hero:
  name: A64Core
  text: ARM64e Darwin / XNU on Generic AArch64 UEFI
  tagline: Modular UEFI bootloader, EL2 runtime monitor, and kernel extensions — configuration-driven, zero device hardcoding.
  image:
    src: /logo.svg
    alt: A64Core
  actions:
    - theme: brand
      text: Architecture & Guide
      link: /guide/overview
    - theme: alt
      text: Hardware Status
      link: /status
    - theme: alt
      text: GitHub
      link: https://github.com/A64Core

features:
  - title: UEFI Bootloader
    details: APFS boot, IMG4/LZFSE unpack, Mach-O patching, kext prelinking, ACPI-to-ADT, and EL2 handoff.
  - title: EL2 Monitor
    details: Apple sysreg, GXF, AIC-over-GIC, and PSCI SMP virtualization with a USB GDB stub.
  - title: Kernel Extensions
    details: Modular generic and platform kexts for SMMU, SMP, USB, display, VFS, AES, and peripherals.
  - title: Early Alpha
    details: Initial bring-up targets the Huawei MateBook E Go (Snapdragon 8cx Gen 3). Not yet finalized.
---
