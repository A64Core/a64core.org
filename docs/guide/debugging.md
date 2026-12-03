# Debugging Guide

`A64CoreMonitor` includes a standalone EL2 GDB Remote Serial Protocol (RSP) stub and live diagnostic console over USB 2.0 CDC-ACM, alongside optional hardware UART mirroring. Because the debugger runs at EL2 and drives the USB controller directly without relying on XNU drivers or KDP, it remains usable from the first XNU instruction through early MMU bring-up, SMP boot, and kernel panics.

## Architecture & Channels

### USB CDC-ACM Composite Device

When `Debug.UsbDebug` is active, `A64CoreMonitor` drives a Synopsys DWC3 controller in USB 2.0 Device Mode and enumerates as a dual-port CDC-ACM composite device:

| USB Field | Value |
| --- | --- |
| VID / PID | `0x1209` / `0xA64C` |
| Manufacturer / Product | `A64Core` / `A64Core EL2 USB Debug` |
| Serial Number | `A64C01` |
| **Port 0** (`A64Core GDB`, Interfaces 0/1) | Dedicated GDB RSP channel (`EP1` Bulk, `EP3` Interrupt) |
| **Port 1** (`A64Core Log`, Interfaces 2/3) | Live EL2 log and diagnostic stream (`EP2` Bulk, `EP4` Interrupt) |

Host serial device paths:

| Host OS | Port 0 (GDB RSP) | Port 1 (Live Log) |
| --- | --- | --- |
| macOS | `/dev/cu.usbmodemA64C011` (auto-matched by `/dev/cu.usbmodemA64C*`) | `/dev/cu.usbmodemA64C013` |
| Linux | `/dev/ttyACM0` | `/dev/ttyACM1` |

### Hardware UART Mirroring

If ACPI `SPCR` advertises a supported MMIO UART (ARM PL011, SBSA Generic UART, or 16550), `A64CoreMonitor` mirrors every byte written by its logger to both the hardware UART and USB Port 1 simultaneously.

---

## Enabling USB Debugging

Configure `Debug.UsbDebug` in `\EFI\AC\config.plist` (see [Configuration Reference](/guide/configuration#debug) for full field definitions):

```xml
<key>Debug</key>
<dict>
  <key>UsbDebug</key>
  <dict>
    <key>Enabled</key>
    <true/>
    <key>WaitOnBoot</key>
    <false/>
    <key>ControllerBase</key>
    <integer>0x10000000</integer>
    <key>WrapperBase</key>
    <integer>0x100F8800</integer>
    <key>SmmuBase</key>
    <integer>0x12000000</integer>
    <key>StreamId</key>
    <integer>0x00000100</integer>
    <key>Irq</key>
    <integer>120</integer>
    <key>Flags</key>
    <integer>4</integer>
    <key>InitOps</key>
    <array/>
  </dict>
</dict>
```

Key flags to know:

- **`WaitOnBoot = true`** (or `Flags` bit 1): Halts at EL2 before transferring control to XNU until a debugger connects. Use this to set early breakpoints or single-step from `_start`.
- **`Flags` bit 2 (`0x4`, `QCOM_VBUS`)**: Asserts Qualcomm `QSCRATCH` VBUS and lane-override bits during DWC3 initialization.
- **`Flags` bit 3 (`0x8`, `POLL_ONLY`)**: Polls USB events without claiming a GIC SPI interrupt.
- **`InitOps`**: Optional sequence of up to 512 MMIO `Write` / `PollEq` / `Delay` operations run before DWC3 reset when firmware leaves USB clocks, resets, or PHYs powered down.

Useful `NVRAM.Add.boot-args` flags alongside EL2 debugging:

```text
-v keepsyms=1 serial=3
```

---

## Host Setup

### 1. Start the TCP-to-USB Bridge

`A64CoreMonitor/tools/usb_gdb_bridge.py` bridges USB Port 0 to a local TCP socket using only the Python standard library:

```sh
python3 A64CoreMonitor/tools/usb_gdb_bridge.py
```

Common options:

| Flag | Default | Description |
| --- | --- | --- |
| `--serial`, `-s` | auto-detect | Explicit path to the Port 0 CDC-ACM device. |
| `--host` | `127.0.0.1` | Local TCP bind address. |
| `--port`, `-p` | `1234` | Local TCP port. |
| `--verbose`, `-v` | off | Print raw RSP frames (`[H->T]` / `[T->H]`). |

The bridge stays alive across target reboots and waits automatically for the CDC-ACM device to reappear.

### 2. Open the Live Log Console (Port 1)

In a second terminal, attach to Port 1 to view EL2 monitor boot messages and trap diagnostics:

```sh
# macOS
screen /dev/cu.usbmodemA64C013 115200

# Linux
picocom -b 115200 /dev/ttyACM1
```

### 3. Attach LLDB or GDB

**LLDB:**

```sh
lldb
(lldb) gdb-remote 127.0.0.1:1234
```

**GDB:**

```sh
gdb-multiarch
(gdb) target remote 127.0.0.1:1234
```

To inspect XNU with symbols, load the uncompressed Mach-O kernel or dSYM and apply the kernel slide in LLDB (`target create` / `target modules load --slide <offset>`).

- **Async break**: Press `Ctrl-C` (`0x03`) at any time while the target is running to halt CPU 0 (which halts all secondary CPUs via `SGI 1`) and enter the stub.
- **Clean detach**: Run `detach` (`D`) or `kill` (`k`) to remove all active software/hardware breakpoints, clear single-stepping, and resume all cores cleanly.

---

## Breakpoints, Watchpoints & Single-Stepping

The stub advertises `PacketSize=1000`, `QStartNoAckMode+`, `qXfer:features:read+`, `vContSupported+`, `swbreak+`, and `hwbreak+`, and handles `x0`–`x30`, `sp`, `pc`, and `cpsr`.

| Mechanism | RSP Packet | Capacity / Implementation |
| --- | --- | --- |
| Software Breakpoint | `Z0` / `z0` | Up to 32 active slots. Patches target instruction with dedicated `BRK #0xA640` (`0xD434C800`), cleans D-cache, and invalidates I-cache. Memory reads (`m`) transparently mask installed breakpoints so disassembly always shows original instructions. |
| Hardware Breakpoint | `Z1` / `z1` | Hardware `DBGBVRn_EL1` / `DBGBCRn_EL1` slots reported by `ID_AA64DFR0_EL1` (capped at 16). |
| Hardware Watchpoint | `Z2` (write), `Z3` (read), `Z4` (access) | Hardware `DBGWVRn_EL1` / `DBGWCRn_EL1` slots (capped at 16). |
| Single-Step | `s` / `vCont;s` | Uses `MDSCR_EL1.SS` + `SPSR_EL2.SS`. Automatically masks IRQ/FIQ during the stepped instruction and restores original `DAIF` on completion so stepping stays on the current execution flow. |

On initialization and before programming debug registers, EL2 clears the ARMv8 Debug OS Lock (`OSLAR_EL1 = 0`) so hardware breakpoints, watchpoints, and software single-step fire reliably.

### Non-GDB `BRK` Passthrough

When `MDCR_EL2.TDE = 1` routes `BRK` exceptions to EL2, only `BRK #0xA640` and addresses present in the active software breakpoint table enter the GDB stub by default. All other `BRK` exceptions—such as XNU panics, PAC authentication traps, or userspace debug traps—are transparently re-injected to `VBAR_EL1` (preserving `ELR_EL1`/`SPSR_EL1`/`ESR_EL1` and honoring `SCTLR_EL1.SPAN` for `FEAT_PAN`).

To break into EL2 GDB on **every** EL1/EL0 `BRK` instruction (for example, to catch an early XNU panic before it scrolls off screen), enable `catchbrk`:

```text
# LLDB
(lldb) process plugin packet monitor catchbrk on

# GDB
(gdb) monitor catchbrk on
```

---

## Monitor Commands (`qRcmd`)

Custom EL2 commands are invoked through RSP `qRcmd`:

- **LLDB**: `process plugin packet monitor <command>`
- **GDB**: `monitor <command>`

| Command | Arguments | Description |
| --- | --- | --- |
| `help` | — | Print the summary of available monitor commands. |
| `regs` | — | Dump `ELR_EL2`, `SPSR_EL2`, `SCTLR_EL1`, `TCR_EL1`, `TTBR0_EL1`, `TTBR1_EL1`, `VBAR_EL1`, `SP_EL1`, `SP_EL0`, `ELR_EL1`, `SPSR_EL1`, `ESR_EL1`, `FAR_EL1`, `HCR_EL2`, `MDCR_EL2`, `MDSCR_EL1`, `CNTVOFF_EL2`, `CNTPCT_EL0`, `OSLSR_EL1`, and GXF `GL1` state. |
| `va2pa` | `<hex_va>` | Translate an EL1 virtual address via `AT S1E1R`, reporting the physical address, `PAR_EL1`, and cacheability (`cacheable` vs `device/nc`). |
| `pr` | `<hex_pa> [hex_len]` | Fault-safe physical memory hex dump (32-bit words, default `0x40` bytes, max `0x100` bytes). Unmapped or faulting addresses print `????????` without crashing EL2. |
| `pw` | `<hex_pa> <hex_val32>` | Fault-safe 32-bit write to a physical address. |
| `stat` | — | Display total EL2 trap counts broken down by `fast`, `sysreg`, `gxf`, `emu`, and `mmio`, plus `timerFiq`, `usbRx`/`usbTx`, `el2Mmu`, `smpOnline`/`smpCpus`, active `swBP`/`hwBP`/`hwWP`, and `catchbrk`. |
| `smp` | — | Dump per-CPU telemetry: `online`, `gdb_halted`, `trap_count`, `fast_sysreg_count`, `ipi_tx/rx`, `halt_elr`, `halt_sctlr_el1`, `last_elr`, and `last_esr`. |
| `catchbrk` | `[on\|off]` | Toggle or query catching of non-GDB EL1/EL0 `BRK` instructions (default `off`). |
| `freeze` | `[on\|off]` | Toggle or query `CNTVOFF_EL2` virtual-time freezing while halted (default `off`). |
| `reset` | — | Immediately reboot the platform via `PSCI_SYSTEM_RESET` (`0x84000009`). |

---

## SMP Halt Behavior & Virtual Time Freezing

- **Multi-core stop**: Entering the GDB stub on CPU 0 asserts an EL2 spinlock and broadcasts GIC `SGI 1` (`GIC_SGI_GDB_HALT`) to park all other online cores inside EL2, recording each core's `halt_elr` and `halt_sctlr_el1` (visible via `monitor smp`). DWC3 IRQs are masked while in the polling RSP loop and unmasked on resume along with a vIRQ/vFIQ sync.
- **Virtual timer offset (`freeze`)**: By default, `freeze` is **`off`** so `CNTVCT_EL0` remains aligned with `CNTPCT_EL0` (`CNTVOFF_EL2 = 0`). If you plan to stay halted in the debugger for long sessions after XNU has started watchdogs, enable `monitor freeze on` so EL2 advances `CNTVOFF_EL2` by the halted duration on every resume.

---

## Troubleshooting

- **Host never enumerates `A64C01`**:
  - Verify `Debug.UsbDebug.Enabled = true` and `ControllerBase` matches the DWC3 core physical address.
  - On Qualcomm platforms, ensure `WrapperBase` and `Flags` bit 2 (`QCOM_VBUS`) are set, and check that `SmmuBase` + `StreamId` match the USB controller's SMMU stream (or that firmware left the stream in bypass).
  - If interrupts are not firing yet during early bring-up, add `Flags` bit 3 (`POLL_ONLY`).
  - If UEFI powers down the USB controller or PHY on `ExitBootServices`, provide the clock/reset/PHY register sequence in `Debug.UsbDebug.InitOps`.
- **Silent hang immediately after UEFI handoff**:
  - Set `WaitOnBoot = true`, attach LLDB, and step forward or inspect `monitor regs` and `monitor stat` to confirm whether XNU enabled `SCTLR_EL1.M` and whether traps are incrementing.
  - Use `monitor smp` to check if a secondary core faulted or stalled (`last_elr` / `last_esr`).
- **XNU panics without stopping in GDB**:
  - XNU panic traps use non-GDB `BRK` immediates and are forwarded to EL1 by default. Run `monitor catchbrk on` to halt at the `BRK` site before panic handling runs.
