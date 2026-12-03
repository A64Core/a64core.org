# Configuration Reference

`A64Core.efi` reads an Apple XML Property List v1.0 file named `config.plist` at boot. The schema is parsed by `AcConfigurationLib` and organizes bootloader settings into eight optional top-level dictionaries: `UEFI`, `Boot`, `NVRAM`, `Video`, `Platform`, `Kernel`, `ADT`, and `Debug`.

## Discovery, Parsing & Path Conventions

### Lookup Order

On startup, `A64Core.efi` resolves `<BaseDir>` from its own loaded image path (typically `\EFI\AC`) and searches for `config.plist` in the following order:

1. `<BaseDir>\config.plist` (standard location: `\EFI\AC\config.plist`)
2. `\config.plist` (root of the ESP)
3. Built-in defaults if no configuration file is found

### Parsing Rules

- Standard Apple XML Plist v1.0 (`<dict>`, `<array>`, `<string>`, `<integer>`, `<true/>`, `<false/>`, `<data>`). `<integer>` values accept both decimal and `0x`-prefixed hexadecimal strings.
- Keys are **case-sensitive**. Unknown keys and mismatched value types are ignored without aborting boot.
- Omitting a top-level dictionary or key falls back to its built-in default.
- Fixed internal string buffer limits apply (256 bytes for paths and argument strings, 128 bytes for identifiers/symbols/comments/model strings, 64 bytes for UUIDs, 32 bytes for version and serial strings, 16 bytes for architecture strings); longer strings are truncated.

### Relative Path Resolution

Forward slashes (`/`) are accepted in all plist path fields and normalized to UEFI backslashes internally. Relative paths resolve against `<BaseDir>` (`\EFI\AC`):

| Section / Key | Base Directory |
| --- | --- |
| `UEFI.Drivers[].Path` | `<BaseDir>\Drivers\<Path>`, falling back to `<BaseDir>\<Path>` |
| `Boot.MonitorPath`, `Boot.TcbLaunchPath` | `<BaseDir>\<Path>` |
| `Kernel.Add[].BundlePath` | `<BaseDir>\Kexts\<BundlePath>\` |
| `Kernel.TrustCaches[].Path` | `<BaseDir>\<Path>` |
| `ADT.Files[].File` | `<BaseDir>\<Path>` |

---

## `UEFI`

Controls pre-boot UEFI driver loading executed before APFS volume discovery.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `ConnectDrivers` | `boolean` | `true` | Reconnect all UEFI controllers (`ConnectController`) after loading configured drivers so newly registered filesystem or block drivers bind immediately. |
| `Drivers` | `array` | `[]` | List of `.efi` drivers to load and start via `LoadImage` / `StartImage` (for example, an APFS filesystem driver). |

Each entry in `UEFI.Drivers` may be either a bare `<string>` path or a `<dict>`:

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Path` | `string` | *(required)* | Driver filename or relative path (checked under `Drivers/` first, then `<BaseDir>/`). |
| `Arguments` | `string` | `""` | Optional UCS-2 load-options string passed to the driver image. |
| `Enabled` | `boolean` | `true` | Set to `false` to skip loading the driver without removing the entry. |

---

## `Boot`

Selects the EL2 handoff path and monitor binaries.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `HandoffMode` | `string` | `"Auto"` | EL2 entry strategy. Accepted values: `"Auto"`, `"Direct"`, `"Slbounce"`. |
| `MonitorPath` | `string` | `"Monitor/A64CoreMonitor.bin"` | Path to the PIC `'AEL2'` EL2 monitor image relative to `<BaseDir>`. |
| `TcbLaunchPath` | `string` | `"TcbLaunch/tcblaunch.exe"` | Path to the platform SecureLaunch TCB executable relative to `<BaseDir>`. Loaded when `HandoffMode` is `"Slbounce"` or `"Auto"`; required only when `Slbounce` is used. |

### `HandoffMode` Behavior

- **`"Auto"`**: Inspects `CurrentEL` at handoff time. Uses `Direct` if UEFI already runs at EL2, or `Slbounce` if UEFI runs at EL1.
- **`"Direct"`**: Enters `A64CoreMonitor.bin` directly at EL2 and skips loading `TcbLaunchPath`.
- **`"Slbounce"`**: Requires `TcbLaunchPath` and elevates from EL1 to EL2 via the Qualcomm SecureLaunch SMC bridge.

See [EL2 Monitor & Virtualization](/guide/el2-monitor) for architectural details on both entry paths.

---

## `NVRAM`

Manages Apple Silicon CHRP v1 NVRAM variables injected into `/chosen/nvram-proxy-data` and synchronized to `/options`.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Add` | `dict` | `{}` | Flat map of NVRAM variable names (`boot-args`, `prev-lang:kbd`, `GUID:name`, etc.) to `<string>`, `<data>`, `<integer>`, or `<boolean>` values. `boot-args` is also copied into `boot_args.CommandLine`. |
| `Delete` | `array` | `[]` | Array of variable names removed from any pre-existing CHRP NVRAM bank and `/options` before `Add` entries are applied. |

::: tip macOS Recovery `boot-args`
When booting a Recovery entry, if `NVRAM.Add.boot-args` does not already contain `root-dmg=`, `auth-root-dmg=`, `rp=`, or `rd=`, A64Core automatically appends `root-dmg=file://<BaseSystem.dmg>` so Recovery mounts its base system image without manual configuration.
:::

---

## `Video`

Overrides the framebuffer geometry reported to XNU in `boot_args.Video`. When disabled, A64Core queries UEFI Graphics Output Protocol (GOP) automatically.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Override` | `boolean` | `false` | When `true`, replaces UEFI GOP framebuffer parameters with the values below. |
| `BaseAddress` | `integer` | `0` | Physical base address of the linear framebuffer (`> 0`). |
| `Width` | `integer` | `0` | Horizontal resolution in pixels (`uint32 > 0`). |
| `Height` | `integer` | `0` | Vertical resolution in pixels (`uint32 > 0`). |
| `RowBytes` | `integer` | `0` | Stride in bytes per scanline (`uint32 > 0`). |
| `Rotation` | `integer` | `0` | Panel rotation in degrees (`0`–`270`, typically `0`, `90`, `180`, or `270`). |
| `Scale` | `integer` | `1` | Display scaling factor (`1`–`4`). |

---

## `Platform`

Provides user-supplied platform identity and firmware metadata injected into the synthesized Apple Device Tree (ADT). A64Core does not embed hardware-specific identities in `A64Core.efi`; all platform identity fields originate here.

Optional fields without a default are omitted from the ADT unless explicitly present in `config.plist`.

### Device & Model Identity

| Key | Type | Default | ADT Target | Description |
| --- | --- | --- | --- | --- |
| `Model` | `string` | `"ARM64Generic"` | `/`: `model` | Machine model identifier (e.g. `SynthBook1,1`). |
| `Compatible` | `string` or `array` | `"AppleARM"` | `/`: `compatible` | Root compatible list. Accepts a single semicolon-delimited string (`"S100AP;SynthBook1,1;AppleARM"`) or an `<array>` of `<string>` items; encoded as NUL-separated strings in ADT. |
| `ArmIoCompatible` | `string` | *(omitted)* | `/arm-io`: `compatible` | Compatible string for the `/arm-io` bus node. |
| `TargetType` | `string` | *(omitted)* | `/`: `target-type` | Board/target short code. |
| `ProductName` | `string` | *(omitted)* | `/product`: `product-name` | Human-readable product name. |
| `ProductDescription` | `string` | *(omitted)* | `/product`: `product-description` | Extended product description. |
| `SerialNumber` | `string` | *(omitted)* | `/`: `serial-number` | System serial number. |
| `MlbSerialNumber` | `string` | *(omitted)* | `/`: `mlb-serial-number` | Main logic board serial number. |
| `PlatformUuid` | `string` | *(omitted)* | `/`: `IOPlatformUUID` | Platform UUID string. |

### Silicon & Security Identifiers

| Key | Type | Default | ADT Target | Description |
| --- | --- | --- | --- | --- |
| `ChipId` | `integer` (`uint32`) | *(omitted)* | `/chosen`: `chip-id` | SoC chip identifier (`uint32`). |
| `UniqueChipId` | `integer` (`uint64`) | *(omitted)* | `/chosen`: `unique-chip-id` | ECID / unique chip identifier (`uint64`). |
| `BoardId` | `integer` (`uint32`) | *(omitted)* | `/chosen`: `board-id` | Board identifier (`uint32`). |
| `ChipRevision` | `integer` (`uint32`) | *(omitted)* | `/chosen`: `chip-revision` | Silicon revision (`uint32`). |
| `SecurityDomain` | `integer` (`uint32`) | *(omitted)* | `/chosen`: `security-domain` | Security domain value (`uint32`). |
| `ChipEpoch` | `integer` (`uint32`) | *(omitted)* | `/chosen`: `chip-epoch` | Security epoch (`uint32`). |
| `UdidVersion` | `integer` (`uint32`) | *(omitted)* | `/product`: `udid-version` | UDID format version (`uint32`). |
| `CryptoHashMethod` | `string` | `"sha2-384"` | `/chosen`: `crypto-hash-method` | Digest algorithm reported for boot image verification. |

### Firmware & Policy Flags

| Key | Type | Default | ADT Target | Description |
| --- | --- | --- | --- | --- |
| `FirmwareVersion` | `string` | *(omitted)* | `/chosen`: `firmware-version` | Boot firmware version string. |
| `IBootBuildVariant` | `string` | `"RELEASE"` | `/chosen/iBoot`: `iboot-build-variant` | Reported bootloader build variant (`RELEASE`, `DEVELOPMENT`, etc.). |
| `DebugEnabled` | `boolean` | `true` | `/chosen`: `debug-enabled` | Encoded as `uint32` (`1` or `0`). |
| `ProductionStatus` | `boolean` | *(omitted)* | `/chosen`: `certificate-production-status` and `effective-production-status-ap` | Encoded as `uint32` (`1` or `0`) into both properties. |
| `SecurityMode` | `boolean` | *(omitted)* | `/chosen`: `certificate-security-mode` and `effective-security-mode-ap` | Encoded as `uint32` (`1` or `0`) into both properties. |
| `MixNMatchPrevention` | `boolean` | *(omitted)* | `/chosen`: `mix-n-match-prevention-status` | Encoded as `uint32` (`1` or `0`). |
| `InternalUseOnly` | `boolean` | *(omitted)* | `/chosen`: `internal-use-only-unit` | Encoded as `uint32` (`1` or `0`). |
| `EngineeringUseOnly` | `boolean` | *(omitted)* | `/chosen`: `engineering-use-only-unit` | Encoded as `uint32` (`1` or `0`). |
| `ResearchEnabled` | `boolean` | *(omitted)* | `/chosen`: `research-enabled` | Encoded as `uint32` (`1` or `0`). |

---

## `Kernel`

Controls in-memory `MH_FILESET` kext prelinking, binary patching, extra trust caches, and built-in kernel quirks. `Kernel.Add` and `Kernel.Patch` follow OpenCore conventions.

### `Kernel.Add`

Array of dictionaries describing kernel extensions loaded from `<BaseDir>\Kexts\<BundlePath>\` and prelinked into the kernelcache before handoff. Order matters if kexts depend on symbols exported by earlier injected kexts.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `BundlePath` | `string` | *(required)* | Kext bundle directory relative to `Kexts/` (e.g. `AcArmSmp.kext`). |
| `ExecutablePath` | `string` | `""` | Path to the Mach-O binary inside the bundle (e.g. `Contents/MacOS/AcArmSmp`). Leave empty for codeless / personality-only kexts. |
| `PlistPath` | `string` | `"Contents/Info.plist"` | Path to `Info.plist` inside the bundle. |
| `Arch` | `string` | `"Any"` | Architecture filter. Case-sensitive match against `""`, `"Any"`, `"arm64"`, or `"arm64e"`; any other value skips the kext. |
| `MinKernel` | `string` | `""` | Minimum Darwin kernel version (inclusive). See [Kernel Version Matching](#kernel-version-matching). |
| `MaxKernel` | `string` | `""` | Maximum Darwin kernel version (inclusive). See [Kernel Version Matching](#kernel-version-matching). |
| `Comment` | `string` | `""` | Free-form comment for documentation. |
| `Enabled` | `boolean` | **`true`** | Set to `false` to skip injecting this kext. |

### `Kernel.Patch`

Array of dictionaries specifying binary find-and-replace patches applied to the loaded kernelcache or individual `MH_FILESET` kexts in memory.

::: warning Default `Enabled` Difference
`Kernel.Add` entries default to `Enabled = true`, whereas `Kernel.Patch` entries default to **`Enabled = false`**. You must explicitly set `<key>Enabled</key><true/>` on every active patch.
:::

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Find` | `data` | *(required)* | Non-empty byte pattern to match. |
| `Replace` | `data` | *(required)* | Replacement bytes. Must have the exact same byte length as `Find`. |
| `Mask` | `data` | *(omitted)* | Optional bitmask applied during matching: `(target[i] & mask[i]) == (find[i] & mask[i])`. If present, must match `Find` length. |
| `ReplaceMask` | `data` | *(omitted)* | Optional bitmask applied when writing: `(target[i] & ~rmask[i]) \| (replace[i] & rmask[i])`. If present, must match `Replace` length. |
| `Identifier` | `string` | `"kernel"` | Target Mach-O inside an `MH_FILESET` kernelcache. `"kernel"` maps to `com.apple.kernel`; `"*"`, `"Any"`, or `""` scans the entire kernelcache; any other string matches an `LC_FILESET_ENTRY` bundle ID (e.g. `com.apple.driver.AppleKeyStore`). |
| `Base` | `string` | `""` | Optional scan start anchor. Accepts either a hex offset (`0x...`) relative to the target Mach-O's lowest VM address, or an `LC_SYMTAB` symbol name (e.g. `_pmap_init`). |
| `Arch` | `string` | `"Any"` | Architecture filter. Case-insensitive match against `""`, `"Any"`, `"arm64"`, or `"arm64e"`; any other value skips the patch. |
| `MinKernel` | `string` | `""` | Minimum Darwin kernel version (inclusive). |
| `MaxKernel` | `string` | `""` | Maximum Darwin kernel version (inclusive). |
| `Skip` | `integer` (`uint32`) | `0` | Number of initial matches to skip before applying replacements. |
| `Count` | `integer` (`uint32`) | `0` | Maximum number of matches to replace (`0` = replace all matches within the search window). |
| `Limit` | `integer` (`uint32`) | `0` | Maximum number of bytes to scan (`0` = unlimited). When `Base` is set, bounds the window to `[Base, Base + Limit)`. |
| `Comment` | `string` | `""` | Free-form comment. |
| `Enabled` | `boolean` | **`false`** | Must be `true` for the patch to be applied. |

#### Kernel Version Matching

`MinKernel` and `MaxKernel` are evaluated against the `"Darwin Kernel Version X.Y.Z"` string parsed from the loaded kernelcache:

- Bounds are inclusive (`MinKernel <= KernelVersion <= MaxKernel`).
- Partial version strings are expanded automatically:
  - Missing minor/patch fields in `MinKernel` default to `0` (so `"24"` means `>= 24.0.0`, `"24.2"` means `>= 24.2.0`).
  - Missing minor/patch fields in `MaxKernel` default to `MAX_UINT32` (so `"25"` means `<= 25.*.*`, `"25.1"` means `<= 25.1.*`).
- An empty string leaves that bound unconstrained. A syntactically invalid version string fails the check and skips the entry.
- If the kernel version banner cannot be located in the image, version checks pass unconditionally.

### `Kernel.TrustCaches`

Array of additional static trust cache files loaded from `<BaseDir>` and merged alongside the system/recovery trust caches into a single multi-module trust cache container (up to 16 modules total). Both raw trust cache v1/v2 binaries and IMG4/IM4P-wrapped trust caches are supported (IMG4/IM4P payloads are unwrapped automatically).

Each element may be either a bare `<string>` path or a `<dict>`:

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Path` | `string` | *(required)* | File path relative to `<BaseDir>`. |
| `Enabled` | `boolean` | `true` | Set to `false` to ignore this entry. |

### `Kernel.Quirks`

Built-in semantic patches applied by `A64CorePkg` during Stage 4 of boot preparation. All quirks default to **`false`**.

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `TranslateGxfToHvc` | `boolean` | `false` | Rewrites Apple GXF `GENTER`/`GEXIT` instructions across executable kernelcache segments into `HVC #0x4700`–`#0x471F` / `HVC #0x47FF` so the EL2 monitor traps them directly instead of taking an EL1 Undefined Instruction exception. Required on generic AArch64 CPUs running GXF-enabled XNU builds. |
| `AllowKernelVfsMount` | `boolean` | `false` | Patches `_vfs_mount_at_path` so kernel extensions such as `AcMemVfs` can mount an in-memory filesystem during early boot. |
| `DisableAksSepWait` | `boolean` | `false` | Patches `AppleKeyStore` so boot does not block indefinitely waiting for a hardware SEP device when none is attached. |
| `EnableUserPatchHook` | `boolean` | `false` | Hooks `cs_validate_page` to invoke `AcUserPatcher` for userspace binary patching. Only activates when `Kernel.Add` contains at least one enabled kext. |

---

## `ADT`

Applies declarative overlays on top of the ACPI-synthesized Apple Device Tree. Operations run in strict order after `AcAdtPopulateFromAcpi`:

1. `ADT.Delete`
2. `ADT.Add`
3. `ADT.Files`

### `ADT.Add`

Dictionary mapping absolute ADT node paths (e.g. `"/arm-io/usb-drd0"`) to dictionaries of `{ PropertyName: Value }`. Missing intermediate nodes along the path are created automatically; existing properties with the same name are overwritten.

#### Plist Type to ADT Binary Encoding

| Plist Type | ADT Byte Encoding |
| --- | --- |
| `<string>` | UTF-8 bytes including a trailing NUL (`0x00`) terminator. |
| `<data>` | Raw bytes verbatim. |
| `<integer>` | 4-byte little-endian `uint32` if `0 <= value <= 0xFFFFFFFF`; otherwise 8-byte little-endian `uint64`. |
| `<true/>` / `<false/>` | 4-byte little-endian `uint32` (`1` or `0`). |

::: tip Automatic `reg-phys` Relocation Under `/arm-io/`
For any child node under `/arm-io/`, you may provide a `reg-phys` `<data>` property containing one or more 16-byte `{ uint64 phys_addr, uint64 length }` little-endian pairs. A64Core automatically incorporates these addresses into the `/arm-io` `ranges` window, subtracts the `/arm-io` SoC base address, and emits the relocated result as the node's `reg` property. This avoids manually computing bus-relative offsets whenever `/arm-io` ranges shift across firmware versions.
:::

### `ADT.Delete`

Array of absolute ADT node path strings to remove from the synthesized tree before `ADT.Add` and `ADT.Files` are applied (for example, `"/arm-io/unused-node"`). Non-existent paths are silently ignored.

### `ADT.Files`

Array of dictionaries that inject raw binary files from the ESP directly into ADT properties (useful for firmware blobs, calibration tables, or prebuilt data payloads).

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Path` | `string` | *(required)* | Target ADT node path (created if missing). |
| `Property` | `string` | *(required)* | ADT property name to write. |
| `File` | `string` | *(required)* | File path relative to `<BaseDir>`. |
| `Enabled` | `boolean` | `true` | Set to `false` to skip loading this file. |

---

## `Debug`

Configures the EL2 monitor's standalone DWC3 USB 2.0 CDC-ACM dual-port GDB stub and serial console under the `Debug.UsbDebug` sub-dictionary. The stub activates only when both `Enabled` is `true` and `ControllerBase` is non-zero. See [Debugging Guide](/guide/debugging) for host setup and monitor commands.

### `Debug.UsbDebug`

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Enabled` | `boolean` | `false` | Enables the EL2 USB debug subsystem. |
| `WaitOnBoot` | `boolean` | `false` | Halts at EL2 before entering XNU until a GDB client connects. Automatically ORs `bit 1` (`WAIT_ON_BOOT`) into `Flags`. |
| `ControllerBase` | `integer` (`uint64`) | `0` | Physical base address of the DWC3 core registers (`> 0`). |
| `WrapperBase` | `integer` (`uint64`) | `0` | Optional physical base address of the SoC USB wrapper / QSCRATCH block. |
| `SmmuBase` | `integer` (`uint64`) | `0` | Optional physical base address of the ARM SMMUv2 protecting the USB controller (used by the monitor to configure a bypass stream entry for USB DMA). |
| `Irq` | `integer` (`uint32`) | `0` | GIC SPI interrupt number of the DWC3 controller (when interrupt-driven operation is used). |
| `StreamId` | `integer` (`uint32`) | `0` | SMMU Stream ID for the USB controller. |
| `Flags` | `integer` (`uint32`) | `0` | Bitmask passed to the EL2 monitor (`UsbDbgFlags`). See bit definitions below. |
| `InitOps` | `array` | `[]` | Up to 512 declarative MMIO initialization operations executed by the EL2 monitor before bringing up the DWC3 device controller. |

#### `Flags` Bitmask

| Bit | Mask | Constant | Effect |
| --- | --- | --- | --- |
| 0 | `0x1` | `ENABLED` | Enable USB debug subsystem (set automatically by `Enabled = true`). |
| 1 | `0x2` | `WAIT_ON_BOOT` | Halt before XNU entry until GDB attaches (also set by `WaitOnBoot = true`). |
| 2 | `0x4` | `QCOM_VBUS` | Assert Qualcomm QSCRATCH VBUS / lane-override bits during USB bring-up. |
| 3 | `0x8` | `POLL_ONLY` | Run USB event processing purely via polling without claiming the GIC IRQ. |

#### `InitOps` Entry Schema

Each element in `Debug.UsbDebug.InitOps` is a `<dict>` describing one 32-bit MMIO step (used to ungate clocks, deassert resets, or power on a USB PHY before DWC3 core reset):

| Key | Type | Default | Description |
| --- | --- | --- | --- |
| `Op` | `string` | `"Write"` | Operation type: `"Write"` (read-modify-write if `Mask != 0xFFFFFFFF`, direct store otherwise), `"PollEq"` (poll until `(read32(Addr) & Mask) == Value`), or `"Delay"` (busy-wait `DelayUs` microseconds). |
| `Addr` | `integer` (`uint64`) | `0` | Physical 32-bit MMIO register address. Required for `"Write"` and `"PollEq"`. |
| `Mask` | `integer` (`uint32`) | `0xFFFFFFFF` | Bitmask for read-modify-write or poll comparison. |
| `Value` | `integer` (`uint32`) | `0` | Value to write or expected masked value for `"PollEq"`. |
| `DelayUs` | `integer` (`uint32`) | `0` | Microseconds to delay after the operation (or total wait duration for `"Delay"`). |

---

## Example

A minimal `config.plist`:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>UEFI</key>
  <dict>
    <key>ConnectDrivers</key>
    <true/>
    <key>Drivers</key>
    <array>
      <string>ApfsDriverLoader.efi</string>
    </array>
  </dict>

  <key>Boot</key>
  <dict>
    <key>HandoffMode</key>
    <string>Auto</string>
    <key>MonitorPath</key>
    <string>Monitor/A64CoreMonitor.bin</string>
    <key>TcbLaunchPath</key>
    <string>TcbLaunch/tcblaunch.exe</string>
  </dict>

  <key>NVRAM</key>
  <dict>
    <key>Add</key>
    <dict>
      <key>boot-args</key>
      <string>-v keepsyms=1</string>
      <key>prev-lang:kbd</key>
      <string>en-US:0</string>
    </dict>
    <key>Delete</key>
    <array>
      <string>boot-args</string>
    </array>
  </dict>

  <key>Platform</key>
  <dict>
    <key>Model</key>
    <string>SynthBook1,1</string>
    <key>Compatible</key>
    <array>
      <string>S100AP</string>
      <string>SynthBook1,1</string>
      <string>AppleARM</string>
    </array>
    <key>ArmIoCompatible</key>
    <string>arm-io,synth</string>
    <key>TargetType</key>
    <string>S100</string>
    <key>ProductName</key>
    <string>SynthBook</string>
    <key>SerialNumber</key>
    <string>SYNTH0000001</string>
    <key>PlatformUuid</key>
    <string>AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE</string>
    <key>DebugEnabled</key>
    <true/>
  </dict>

  <key>Kernel</key>
  <dict>
    <key>Add</key>
    <array>
      <dict>
        <key>BundlePath</key>
        <string>AcArmSmp.kext</string>
        <key>ExecutablePath</key>
        <string>Contents/MacOS/AcArmSmp</string>
        <key>PlistPath</key>
        <string>Contents/Info.plist</string>
        <key>Arch</key>
        <string>arm64e</string>
        <key>Enabled</key>
        <true/>
      </dict>
      <dict>
        <key>BundlePath</key>
        <string>AcSimpleFb.kext</string>
        <key>ExecutablePath</key>
        <string>Contents/MacOS/AcSimpleFb</string>
        <key>PlistPath</key>
        <string>Contents/Info.plist</string>
        <key>Arch</key>
        <string>arm64e</string>
        <key>Enabled</key>
        <true/>
      </dict>
    </array>
    <key>Patch</key>
    <array/>
    <key>TrustCaches</key>
    <array/>
    <key>Quirks</key>
    <dict>
      <key>TranslateGxfToHvc</key>
      <true/>
      <key>AllowKernelVfsMount</key>
      <false/>
      <key>DisableAksSepWait</key>
      <true/>
      <key>EnableUserPatchHook</key>
      <false/>
    </dict>
  </dict>

  <key>ADT</key>
  <dict>
    <key>Delete</key>
    <array/>
    <key>Add</key>
    <dict>
      <key>/arm-io/example-device</key>
      <dict>
        <key>compatible</key>
        <string>a64core,example-device</string>
        <key>status</key>
        <string>okay</string>
      </dict>
    </dict>
    <key>Files</key>
    <array/>
  </dict>
</dict>
</plist>
```
