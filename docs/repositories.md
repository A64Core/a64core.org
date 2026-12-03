# Repositories

A64Core is organized as modular, independently licensed repositories under [github.com/A64Core](https://github.com/A64Core).

## Core

| Repository | Description | License |
| --- | --- | --- |
| [A64CorePkg](https://github.com/A64Core/A64CorePkg) | EDK II UEFI bootloader, APFS DXE driver, kernelcache prelinker, and handoff runtime | `BSD-3-Clause` |
| [A64CoreMonitor](https://github.com/A64Core/A64CoreMonitor) | Position-independent AArch64 EL2 runtime monitor and USB GDB stub | `BSD-3-Clause` |

## Generic Kernel Extensions

| Repository | Description | License |
| --- | --- | --- |
| [AcArmSmmu](https://github.com/A64Core/AcArmSmmu) | ARM SMMUv2 IOMMU and `IOMapper` driver | `BSD-3-Clause` |
| [AcArmSmp](https://github.com/A64Core/AcArmSmp) | Generic ARM64 SMP bring-up and scheduler topology driver | `BSD-3-Clause` |
| [AcDwc3Xhci](https://github.com/A64Core/AcDwc3Xhci) | Generic Synopsys DWC3 / xHCI USB host controller driver | `BSD-3-Clause` |
| [AcMemVfs](https://github.com/A64Core/AcMemVfs) | In-memory union VFS driver | `BSD-3-Clause` |
| [AcMultitouch](https://github.com/A64Core/AcMultitouch) | Generic Precision Touchpad to native macOS Multitouch driver | `BSD-3-Clause` |
| [AcPcie](https://github.com/A64Core/AcPcie) | Generic ARM64 ECAM PCIe host bridge driver | `BSD-3-Clause` |
| [AcSimpleFb](https://github.com/A64Core/AcSimpleFb) | Generic framebuffer display driver | `BSD-3-Clause` |
| [AcSoftAes](https://github.com/A64Core/AcSoftAes) | Software `IOAESAccelerator` driver | `BSD-3-Clause` |
| [AcUsbHidQuirks](https://github.com/A64Core/AcUsbHidQuirks) | Generic USB HID quirks driver | `BSD-3-Clause` |
| [AcUserPatcher](https://github.com/A64Core/AcUserPatcher) | Userspace binary patching driver | `BSD-3-Clause` |

## Platform Kernel Extensions

| Repository | Description | License |
| --- | --- | --- |
| [AcQcomGpio](https://github.com/A64Core/AcQcomGpio) | Qualcomm TLMM GPIO and interrupt controller driver | `BSD-3-Clause` |
| [AcQcomGcc](https://github.com/A64Core/AcQcomGcc) | Qualcomm GCC clock, reset, and power-domain driver | `GPL-2.0-only` |
| [AcQcomGeniI2c](https://github.com/A64Core/AcQcomGeniI2c) | Qualcomm QUPv3 GENI I2C controller driver | `GPL-2.0-only` |
| [AcQcomUsbPhy](https://github.com/A64Core/AcQcomUsbPhy) | Qualcomm USB2 HS and QMP USB3/USB43DP PHY driver | `GPL-2.0-only` |
| [AcQcomSpmi](https://github.com/A64Core/AcQcomSpmi) | Qualcomm SPMI PMIC Arbiter bus driver | `GPL-2.0-only` |
| [AcQcomRtc](https://github.com/A64Core/AcQcomRtc) | Qualcomm PM8xxx RTC and SDAM offset `IORTC` driver | `GPL-2.0-only` |
| [AcHuaweiEc](https://github.com/A64Core/AcHuaweiEc) | Huawei EC UCSI / Type-C mux and hotplug driver | `GPL-2.0-only` |
