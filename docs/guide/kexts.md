# Kernel Extensions & ADT Bindings

A64Core ships hardware support as modular IOKit kernel extensions under the `org.a64core.driver.*` bundle identifier prefix. Extensions are injected into the `MH_FILESET` kernelcache at boot via `Kernel.Add` in `config.plist` and bound to platform devices via Apple Device Tree (ADT) nodes declared under `ADT.Add`.

## Architecture & Inter-Driver Wiring

- **No hard-linked kext dependencies**: Every A64Core kext declares only Apple KPIs in `OSBundleLibraries` (`com.apple.kpi.*`, `IOPCIFamily`, `IOUSBHostFamily`, `IOMobileGraphicsFamily`, `IOCryptoAcceleratorFamily`, `IOHIDFamily`). No A64Core kext links directly against another A64Core kext.
- **Runtime discovery via `callPlatformFunction`**: Drivers discover peer services dynamically with `IOService::waitForMatchingService` and invoke exported hooks via `callPlatformFunction`. Platform modules can therefore be swapped or omitted without breaking prelinking.
- **ADT binding conventions**:
  - Hardware drivers match `AppleARMIODevice` nodes under `/arm-io/<node>` by `compatible` (`IONameMatch`).
  - Only `/arm-io/pmgr` (`a64core,arm-smp`) is auto-synthesized by `AcAdtLib`; all other `a64core,*` nodes are added via `ADT.Add`.
  - Under `/arm-io/`, use `reg-phys` (16-byte little-endian `{ uint64 phys_addr, uint64 length }` pairs) so `A64CorePkg` automatically relocates physical MMIO addresses relative to `/arm-io`'s `ranges` window and emits `reg`. See [Configuration Reference](/guide/configuration#adt).

```text
AcDwc3Xhci ──┬──▶ AcArmSmmu     (AcSmmuBindStream, AcSmmuGetMapper, AcSmmuLogFaults)
             ├──▶ AcQcomGcc     (AcGccEnableUsb, AcGccSetReset)
             └──▶ AcQcomUsbPhy  (AcUsbPhyInitPort)
                     ├──▶ AcQcomGcc   (AcGccEnableUsbPhy, AcGccSetPipeClk, AcGccSetReset)
                     └──◀─▶ AcHuaweiEc (AcEcGetPortState / AcUsbPhySetTypec)
                              ├──▶ AcQcomGeniI2c (AcI2cTransfer)
                              │       ├──▶ AcQcomGcc  (AcGccEnableQup)
                              │       └──▶ AcQcomGpio (AcGpioConfigPin)
                              └──▶ AcQcomGpio    (AcGpioConfigPin, AcGpioSetOutput, AcGpioRegisterIrq)

AcQcomRtc  ──────▶ AcQcomSpmi   (AcSpmiRead, AcSpmiWrite, AcSpmiGetApidInfo)

AcUsbHidQuirks ──▶ AcMultitouch (AcMtAttachPtpDevice, AcMtHandlePtpReport, AcMtDetachPtpDevice)
```

---

## Generic Extensions

### `AcArmSmp`

Generic `IOPMGR` driver for secondary CPU bring-up (via EL2 Monitor's Virtual SMP doorbell at `VirtualMmioBase + 0x1F0000`) and optional post-SMP MMIO initialization.

- **Bundle ID**: `org.a64core.driver.AcArmSmp`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,arm-smp`
- **ADT Node**: Auto-synthesized at `/arm-io/pmgr` by `AcAdtLib`.

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` | `data` | Auto | MMIO index `0`: Virtual SMP doorbell window (`VirtualMmioBase + 0x1F0000`). |
| `AAPL,phandle` / `phandle` | `data` (`uint32`) | Auto | Phandle referenced by CPU nodes. |
| `perf-init-ops` | `data` | No | Packed 16-byte little-endian `{ uint64 physAddr, uint32 mask, uint32 value }` records (up to 64) applied after SMP bring-up for platform performance/clock registers. |

---

### `AcArmSmmu`

ARM SMMUv2 IOMMU controller and `IOMapper` (`AcSmmuMapper`) provider supporting 4 KiB page-table translation and stream-ID binding.

- **Bundle ID**: `org.a64core.driver.AcArmSmmu`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,arm-smmu`
- **Exported Platform Functions**:
  - `AcSmmuBindStream(uint16_t sid, uint16_t mask)` — Bind an SMMU Stream ID to the active context bank.
  - `AcSmmuGetMapper(IOMapper **outMapper)` — Return a retained `IOMapper` instance for DMA-capable drivers.
  - `AcSmmuMapMemory(IOMemoryDescriptor *md, uint64_t *outIova, uint64_t *outLen)` / `AcSmmuUnmapMemory(uint64_t iova, uint64_t len)` — Explicit IOVA mapping helpers.
  - `AcSmmuLogFaults()` — Read and clear global/context fault registers (`GFSR`, `CBn_FSR`, `FSYNR0`, `FAR`) to `IOLog`.

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: ARM SMMUv2 register space (`GR0`/`GR1` + context banks). |

---

### `AcDwc3Xhci`

Generic Synopsys DWC3 / xHCI USB host controller driver subclassing `AppleUSBXHCI`. Supports standalone xHCI controllers as well as optional Qualcomm GCC/PHY, ARM SMMU, and PCI ECAM integration.

- **Bundle ID**: `org.a64core.driver.AcDwc3Xhci`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,dwc3-xhci`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: DWC3/xHCI register space. |
| `interrupts` | `data` (`uint32`) | Yes | Interrupt index `0`: xHCI GIC SPI interrupt number. |
| `stream-id` | `integer` (`uint32`) | No | ARM SMMU Stream ID. When present, binds the stream via `AcArmSmmu` and attaches `AcSmmuMapper`. |
| `qcom-usb-index` | `integer` (`uint32`) | No | Qualcomm controller index (`0` = primary, `1` = secondary, `2` = multi-port). Coordinates `AcQcomGcc` clocks/BCR reset and `AcQcomUsbPhy` port initialization. |
| `dwc3-init` | `integer` (`uint32`) | No | Non-zero runs DWC3 core host-mode initialization (`GCTL`, `GUSB2PHYCFG`, `GUSB3PIPECTL`). |
| `dwc3-hs-phys` | `integer` (`uint32`) | No | Number of High-Speed PHYs attached to this DWC3 instance. |
| `dwc3-ss-phys` | `integer` (`uint32`) | No | Number of SuperSpeed PHYs attached to this DWC3 instance. |
| `non-coherent` | `integer` (`uint32`) | No | Non-zero enables explicit cache maintenance for non-coherent DMA paths. |
| `pci-ecam` | `integer` (`uint64`) | No | Optional PCIe ECAM physical address for PCI-attached xHCI devices. |
| `irq-fallback-ms` | `integer` (`uint32`) | No | Periodic polling fallback interval in milliseconds if hardware interrupts are unavailable. |

---

### `AcPcie`

Generic ARM64 ECAM PCIe host bridge driver subclassing `IOPCIHostBridge`. Exposes standard ECAM configuration space (`0x000..0xFFF`), registers 32/64-bit MMIO and I/O address windows with `IOPCIConfigurator`, and resolves legacy INTx interrupts via `ResolvePCIInterrupt` / `SetDeviceInterrupts` so Apple's built-in `IOPCI2PCIBridge` and PCIe endpoint drivers (such as `IONVMeFamily`) attach natively.

- **Bundle ID**: `org.a64core.driver.AcPcie`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = pci-host-ecam-generic`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: ECAM configuration space aperture (`1 MiB` per bus). |
| `bus-range` | `data` (`uint32[2]`) | No | `{ firstBus, lastBus }` range covered by the ECAM aperture (clamped to the mapped ECAM size). |
| `ranges` | `data` | No | ARM64 little-endian 7-cell `{ pciHi, pciLo, pciMid, cpuLo, cpuHi, sizeLo, sizeHi }` PCI-to-CPU address translation windows (CPU address relative to `/arm-io` `SocBase`). Falls back to root-port config-space window discovery if omitted. |
| `interrupt-map` / `interrupt-map-mask` | `data` | No | Standard PCI INTx interrupt map (supports 1-cell AIC and 3-cell GIC parent interrupt specifiers). |
| `interrupts` | `data` (`uint32[4]`) | No | Fallback INTx SPI table (`INTA#..INTD#`) with standard PCIe swizzling across bridges. |
| `smmu-base-phys` | `integer` / `data` (`uint64`) | No | Optional physical base address of an upstream ARM SMMUv3 controller. When SMMU translation is disabled (`SMMU_CR0.SMMUEN == 0`) with `SMMU_GBPA.ABORT` set, clears `ABORT` via `GBPA_UPDATE` to enable DMA bypass. |
| `external` | `data` (empty) | No | Marks the root bridge as external. When omitted, non-tunnelled child `IOPCIDevice` nubs receive `built-in = <00>` so internal PCIe storage reports as internal. |

---

### `AcSimpleFb`

Minimal `IOMobileFramebuffer` / `IOSurface` display driver backed by the UEFI linear framebuffer passed in `boot_args.Video`.

- **Bundle ID**: `org.a64core.driver.AcSimpleFb`
- **Match**: `IOProviderClass = IOResources`, `IOResourceMatch = IOBSD`
- **ADT Node**: None required. Reads framebuffer geometry directly from `boot_args.Video` (overridable via `Video` in `config.plist`).

---

### `AcSoftAes`

Software `IOAESAccelerator` implementation providing AES hardware-accelerator APIs required by APFS encryption and Darwin security subsystems on platforms without an Apple AES engine.

- **Bundle ID**: `org.a64core.driver.AcSoftAes`
- **Match**: `IOProviderClass = IOResources`, `IOResourceMatch = IOBSD`
- **ADT Node**: None required (inspects `/arm-io/sep` `compatible` if present).

---

### `AcMemVfs`

In-memory read-only filesystem driver for injecting auxiliary files (e.g. binaries, plists, or overlays) into the VFS tree during early boot.

- **Bundle ID**: `org.a64core.driver.AcMemVfs`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,mem-vfs`
- **Required Quirk**: `Kernel.Quirks.AllowKernelVfsMount = true`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `mount-<N>` | `string` | Yes | Mount point path for mount slot `<N>` (`0`, `1`, ...). |
| `file-<N>-path` | `string` | Yes | Relative path of file `<N>` inside its mount point. |
| `file-<N>-data` | `data` | Yes | Raw file contents (typically populated via `ADT.Files` in `config.plist`). |
| `file-<N>-mount` | `integer` (`uint32`) | No | Target mount slot index for file `<N>` (defaults to `0`). |
| `file-<N>-mode` | `integer` (`uint32`) | No | POSIX file permission bits (e.g. `0755` / `0644`). |

---

### `AcMultitouch`

Generic Windows Precision Touchpad (`0x0D:0x05`) to native macOS Multitouch bridge driver. Exposes a virtual `AcMultitouchTrackpad` (`IOHIDDevice`, `0x05AC:0x0290`, `Built-In = true`) so macOS's built-in `AppleMultitouchTrackpadHIDEventDriver` and `MultitouchSupport.framework` attach with native multi-finger gestures and System Settings Trackpad controls, while automatically providing relative mouse fallback while leashed (e.g. RecoveryOS).

- **Bundle ID**: `org.a64core.driver.AcMultitouch`
- **Match**: `IOProviderClass = IOResources`, `IOResourceMatch = IOKit` (`AcMultitouch` hub service); optional `IOUSBHostInterface` (`bInterfaceClass = 3`, `bInterfaceProtocol = 0`, `IOProbeScore = 5000`, `AcUsbPtpTransport`) for quirk-free standalone USB PTP touchpads
- **Exported Platform Functions** (ABI v1):
  - `AcMtAttachPtpDevice(AcMtPtpAttachRequest *req)` — Parse a raw HID report descriptor for PTP (`0x0D:0x05`) collections, optionally strip PTP/configuration collections for composite interfaces, return required Feature initialization reports, and spawn a virtual `AcMultitouchTrackpad` device.
  - `AcMtHandlePtpReport(uint64_t handle, const uint8_t *raw, size_t len, uint64_t nowNs)` — Translate incoming PTP input reports into Apple Multitouch frames (or leashed mouse reports before MT mode is enabled).
  - `AcMtDetachPtpDevice(uint64_t handle)` — Tear down the virtual trackpad device on disconnect or stop.

---

### `AcUsbHidQuirks`

Data-driven USB HID compatibility driver that applies per-device/per-interface workarounds (disabling remote wake, skipping `SET_PROTOCOL` or initial `GET_REPORT`, fixing signed `Logical Maximum` descriptors, or delegating Windows Precision Touchpad collections to `AcMultitouch`).

- **Bundle ID**: `org.a64core.driver.AcUsbHidQuirks`
- **Match**: `IOUSBHostDevice` (`AcUsbHidDeviceQuirks`) and `IOUSBHostInterface` (`bInterfaceClass = 3`, `AcUsbHidQuirks`)
- **Rule Sources** (up to 32 rules combined):
  1. Optional ADT node with `compatible = "a64core,usb-hid-quirks"` and property `quirk-rules` (`<data>` of packed 16-byte little-endian `{ uint32 vid, uint32 pid, uint32 ifmask, uint32 flags }` tuples; `ifmask = 0` matches all interfaces).
  2. Kernel boot argument `ac_usbhid_quirks=<vid>:<pid>[:<ifmask>]:<flags>,...` (all fields hexadecimal).

#### Quirk Bitmask (`flags`)

| Bit | Mask | Constant | Effect |
| --- | --- | --- | --- |
| 0 | `0x01` | `NoRemoteWake` | Sets `kUSBRemoteWakeOverride = false` on `IOUSBHostDevice`. |
| 1 | `0x02` | `NoSetProtocol` | Skips `SET_PROTOCOL` requests in `IOUSBHostHIDDevice`. |
| 2 | `0x04` | `ZeroIdle` | Forces `SetIdleMillisecs()` duration to `0`. |
| 3 | `0x08` | `IdleAfterPipe` | Defers `SET_IDLE(0)` until after the Interrupt IN pipe starts. |
| 4 | `0x10` | `FixSignedLogMax` | Rewrites HID descriptor `15 00 25 FF` to `15 00 26 FF 00`. |
| 5 | `0x20` | `NoInitGetReport` | Skips `GET_REPORT` calls during `start()`. |
| 6 | `0x40` | `ForceSetIdleOnStart` | Always issues `SET_IDLE(0)` after `start()` succeeds. |
| 7 | `0x80` | `DelegatePtp` | Delegates Windows Precision Touchpad (`0x0D:0x05`) collections to `AcMultitouch` via `callPlatformFunction`. |

---

### `AcUserPatcher`

In-kernel userspace binary patcher invoked from `cs_validate_page` to apply byte-level patches to userspace executables or libraries on page validation.

- **Bundle ID**: `org.a64core.driver.AcUserPatcher`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,user-patcher`
- **Required Quirk**: `Kernel.Quirks.EnableUserPatchHook = true`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `patch-<N>-target` | `string` | Yes | Target binary name or path substring for rule `<N>` (`0`, `1`, ...). |
| `patch-<N>-find` | `data` | Yes | Non-empty byte pattern to match. |
| `patch-<N>-replace` | `data` | Yes | Replacement bytes (same length as `find`). |
| `patch-<N>-mask` | `data` | No | Optional match bitmask (same length as `find`). |
| `patch-<N>-replace-mask` | `data` | No | Optional write bitmask (same length as `replace`). |
| `patch-<N>-count` | `integer` (`uint32`) | No | Maximum replacements (`0` = unlimited). |

---

## Platform Extensions (Qualcomm & Board)

### `AcQcomGcc`

Qualcomm Global Clock Controller (GCC) driver managing clock branches, resets, and power domains for USB, QUPv3, GPU, and Display blocks.

- **Bundle ID**: `org.a64core.driver.AcQcomGcc`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,qcom-gcc`
- **Exported Platform Functions**:
  - `AcGccEnableUsb(uint32_t usbIdx)` / `AcGccEnableUsbPhy(uint32_t portIdx)` / `AcGccSetPipeClk(uint32_t portIdx, uint32_t enable)`
  - `AcGccSetReset(uint32_t bcrReg, uint32_t assert)`
  - `AcGccEnableQup(uint32_t wrapIdx, uint32_t seIdx)`
  - `AcGccEnableGpu()` / `AcGccEnableDisp()`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: GCC register window. |

---

### `AcQcomGpio`

Qualcomm TLMM pin-control, GPIO, and summary interrupt dispatcher.

- **Bundle ID**: `org.a64core.driver.AcQcomGpio`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,qcom-tlmm`
- **Exported Platform Functions**:
  - `AcGpioConfigPin(uint32_t pin, uint32_t func, uint32_t pull, uint32_t driveMa)`
  - `AcGpioSetOutput(uint32_t pin, uint32_t level)` / `AcGpioGetInput(uint32_t pin, uint32_t *outLevel)`
  - `AcGpioRegisterIrq(uint32_t pin, uint32_t trigger, AcGpioIrqCallback cb, void *ctx)` / `AcGpioEnableIrq(uint32_t pin, uint32_t enable)`

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: TLMM register window. |
| `interrupts` | `data` (`uint32`) | No | Interrupt index `0`: TLMM summary GIC SPI for GPIO IRQ dispatching. |

---

### `AcQcomGeniI2c`

Qualcomm QUPv3 GENI Serial Engine I2C controller driver (FIFO engine).

- **Bundle ID**: `org.a64core.driver.AcQcomGeniI2c`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,qcom-geni-i2c`
- **Exported Platform Functions**:
  - `AcI2cTransfer(const AcI2cXferReq *req)` — Synchronous I2C read/write transaction.

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: GENI Serial Engine register window. |
| `i2c-bus-index` | `integer` (`uint32`) | No | Logical bus index for logging/identification. |
| `qup-wrap-index` | `integer` (`uint32`) | No | QUPv3 wrapper index passed to `AcQcomGcc::AcGccEnableQup`. |
| `qup-se-index` | `integer` (`uint32`) | No | QUPv3 serial engine index passed to `AcQcomGcc::AcGccEnableQup`. |
| `i2c-sda-pin` / `i2c-scl-pin` | `integer` (`uint32`) | No | TLMM GPIO pin numbers configured via `AcQcomGpio::AcGpioConfigPin`. |
| `i2c-pin-func` | `integer` (`uint32`) | No | TLMM alternate function index for SDA/SCL (defaults to `1`). |
| `clock-frequency` | `integer` (`uint32`) | No | Bus clock frequency in Hz (defaults to `400000`). |

---

### `AcQcomUsbPhy`

Qualcomm USB2 High-Speed (eUSB2/SNPS) and QMP USB3/USB43DP Type-C PHY driver.

- **Bundle ID**: `org.a64core.driver.AcQcomUsbPhy`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,qcom-usb-phy`
- **Exported Platform Functions**:
  - `AcUsbPhyInitPort(uint32_t portIdx)` — Power on and initialize the HS + QMP SS PHYs for a USB port.
  - `AcUsbPhySetTypec(uint32_t portIdx, uint32_t ccx, uint32_t mux)` — Update Type-C lane orientation and DP/USB mux state.

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: USB PHY register aperture covering the HS and QMP PHY blocks. |
| `skip-ports` | `integer` (`uint32`) | No | Bitmask of USB port indices to skip during initialization (for example, to avoid resetting a port reserved for the EL2 USB GDB stub). |

---

### `AcQcomSpmi`

Qualcomm SPMI PMIC Arbiter v5/v7 bus driver.

- **Bundle ID**: `org.a64core.driver.AcQcomSpmi`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,qcom-spmi`
- **Exported Platform Functions**:
  - `AcSpmiRead(const AcSpmiXfer *req)` / `AcSpmiWrite(const AcSpmiXfer *req)` — Read/write PMIC peripheral registers by USID + address.
  - `AcSpmiGetApidInfo(uint32_t ppid, uint32_t *outApid, uint32_t *outWriteEe)` — Look up APID and owner Execution Environment for a PPID.

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `reg` / `reg-phys` | `data` | Yes | MMIO index `0`: PMIC Arbiter core register space. |
| `spmi-chnls-pa` | `integer` (`uint64`) | Yes | Physical base address of the SPMI channels (`chnls`) window. |
| `spmi-obsrvr-pa` | `integer` (`uint64`) | Yes | Physical base address of the SPMI observer (`obsrvr`) window. |
| `spmi-cnfg-pa` | `integer` (`uint64`) | Yes | Physical base address of the SPMI configuration/ownership (`cnfg`) window. |
| `spmi-ee` | `integer` (`uint32`) | No | Execution Environment index (`0`–`5`, defaults to `0` for APPS). |

---

### `AcQcomRtc`

Qualcomm PM8xxx RTC and SDAM-backed wall-clock offset `IORTC` driver. Falls back to `/chosen` UEFI boot-time snapshot properties (`boot-time-utc`, `boot-time-cntvct`, `boot-time-zone`) when UEFI persists RTC offsets outside PMIC SDAM.

- **Bundle ID**: `org.a64core.driver.AcQcomRtc`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,qcom-pm8xxx-rtc`
- **Exported Platform Functions**: Standard Darwin `IORTC` hooks `getGMTTimeOfDay` and `setGMTTimeOfDay`.

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `rtc-usid` | `integer` (`uint32`) | No | SPMI slave USID (`0`–`15`) hosting the PMIC RTC peripheral. |
| `rtc-base` | `integer` (`uint32`) | No | 16-bit SPMI peripheral base address of the RTC block. |
| `sdam-base` | `integer` (`uint32`) | No | 16-bit SPMI peripheral base address of the SDAM block storing the persisted 32-bit RTC offset. |
| `sdam-offset` | `integer` (`uint32`) | No | Byte offset within the SDAM block (`<= 0xFC`) of the 32-bit offset word. |

---

### `AcHuaweiEc`

Huawei Embedded Controller (EC) UCSI / USB Type-C orientation, SBU mux, and hotplug IRQ driver. Communicates over `AcQcomGeniI2c`, listens for level-low interrupts via `AcQcomGpio`, and notifies `AcQcomUsbPhy` on plug/flip events.

- **Bundle ID**: `org.a64core.driver.AcHuaweiEc`
- **Match**: `IOProviderClass = AppleARMIODevice`, `IONameMatch = a64core,huawei-ec`
- **Exported Platform Functions**:
  - `AcEcGetPortState(uint32_t portIdx, uint32_t *outCcx, uint32_t *outMux)` — Query current Type-C orientation and mux mode for port `0` or `1`.

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `ec-i2c-addr` | `integer` (`uint32`) | No | 7-bit I2C slave address of the EC (`<= 0x7F`). |
| `ec-irq-pin` | `integer` (`uint32`) | No | TLMM GPIO pin wired to the EC active-low interrupt line. |
| `port0-sbu-pin` | `integer` (`uint32`) | No | TLMM GPIO pin controlling Port 0 SBU orientation switch. |
| `port1-sbu-pin` | `integer` (`uint32`) | No | TLMM GPIO pin controlling Port 1 SBU orientation switch. |
