# EL2 Monitor & Virtualization

`A64CoreMonitor` is a freestanding, position-independent AArch64 EL2 runtime monitor loaded by `A64CorePkg` before transferring control to ARM64e XNU. It bridges the architectural gap between Apple Silicon assumptions in XNU/userspace and standard ARMv8 SoCs.

## Why EL2?

ARM64e XNU and its userspace (`dyld_shared_cache`) expect hardware features absent on generic ARMv8 platforms:

- Apple implementation-defined system registers (`S3_*_C15_*`, counter aliases, performance counters, Fast IPI)
- Guarded Execution Feature (`GXF`) and `SPRR` permission banking (`EL1` ↔ `GL1`)
- Post-ARMv8.2 architectural extensions (`FEAT_SHA3`, `FEAT_SHA512`, `FEAT_SB`, `FEAT_DIT`, `FEAT_SSBS`, `FEAT_SPECRES`) on ARMv8.2 CPUs
- Apple Interrupt Controller (`AIC`) MMIO semantics and virtual processor IDs (`VPIDR` / `VMPIDR`)

Running a lightweight monitor at EL2 keeps these abstractions transparent to EL1/EL0 without scattering invasive patches across the kernel or userspace binaries.

## Entering EL2: UEFI Exception Levels & Handoff

Per **UEFI Specification §2.3.6 (AArch64 Platforms)**, AArch64 UEFI executes at the highest available Non-secure exception level—either **Non-secure EL2** or **Non-secure EL1**:

- **Non-secure EL2 (`AC_MONITOR_MODE_DIRECT`)** — Standard on Arm SBBR servers, QEMU `virt` (`virtualization=on`), and SBC EDK II ports. After `ExitBootServices`, `A64CorePkg` cleans caches, disables the EL2 MMU, and jumps directly to `A64CoreMonitor`.
- **Non-secure EL1 (`AC_MONITOR_MODE_SLBOUNCE`)** — Common on Qualcomm Windows-on-ARM platforms where vendor firmware (QHEE / Gunyah) occupies EL2 and boots UEFI at EL1. `A64CorePkg` uses the Qualcomm TrustZone SecureLaunch interface (`tcblaunch.exe` + transition-back trampoline, inspired by `slbounce`) to tear down QHEE and elevate back to EL2 via `HVC #1` before jumping into `A64CoreMonitor`.

### Position-Independent Image & ABI

`A64CoreMonitor.bin` is linked with `-fno-pic -fno-pie -mcmodel=small` and verified at build time to contain **zero `R_AARCH64_ABS*` relocations** outside its entry header, allowing `A64CorePkg` to load it at any aligned physical address.

- **Image Header** (`ac_monitor_image_header_t`, 64 bytes, `Magic = 'AEL2'`): entry offset, image size, total runtime memory footprint (including BSS, stacks, and DMA carveouts).
- **Handoff Block** (`ac_monitor_handoff_t`, 384 bytes, `Magic = 'A64M'`): kernel entry PA, `boot_args` PA, ADT PA/size, UART base/type (`16550`, `PL011`, `SBSA`), GICv2/v3 `GICD`/`GICR` bases, virtual `MIDR`, 2 MiB `VirtualMmioBase`, per-CPU hardware MPIDR & ADT `reg` tables, and optional USB debug controller/SMMU/init-op configuration.

## Memory Model

`A64CoreMonitor` configures two independent translation regimes plus an early boot cache-coherency transition:

```text
EL2 Stage-1 (1:1 Identity, E2H=0)           EL1/EL0 Stage-2 (36/40-bit IPA)
┌──────────────────────────────────┐        ┌──────────────────────────────────┐
│ Default PA space : Device-nGnRnE │        │ All physical RAM & MMIO          │
│ Monitor image    : Normal WB-WA  │        │   → 1:1 Normal-WB passthrough    │
│ .bss.dma buffers : Normal NC     │        │     (Stage-1 Device overrides)   │
│ 0x80_0000_0000+  : WB RAM alias  │        │ VirtualMmioBase (2 MiB block)    │
└──────────────────────────────────┘        │   → Unmapped (traps to EL2)      │
                                            └──────────────────────────────────┘
```

### EL2 Stage-1 (`src/el2_mmu.c`)

- **Default `Device-nGnRnE`** (`MAIR` Attr1 = `0x00`): Every physical address outside explicitly carved regions is non-cacheable Device memory, preventing speculative caching of GIC, UART, DWC3, SMMU, or arbitrary GDB physical peeks.
- **Monitor Image & Stacks** (`MAIR` Attr0 = `0xFF`): Normal Inner-Shareable Write-Back Write-Allocate so EL2 trap handling runs at full L1/L2 cache speed.
- **`.bss.dma` Carveout** (`MAIR` Attr2 = `0x44`): Page-aligned Normal Non-Cacheable buffers for USB DWC3 TRBs, event rings, and EP0/bulk DMA on non-coherent interconnects.
- **High-VA Linear Alias (`0x80_0000_0000`, 512 GiB – 1 TiB)**: Demand-maps verified Normal-WB EL1 RAM blocks (`>= 0x80000000`) so EL2 instruction emulation and GDB peeks read cached guest RAM without `DC CIVAC` stalls.

### EL1/EL0 Stage-2 (`src/stage2.c`, `src/mmio.c`)

- Uses 4 KiB granules supporting 36-bit (64 GiB) or 40-bit (1 TiB, 2 concatenated L1 pages) IPA space with 1:1 Normal-WB passthrough.
- Leaves a single 2 MiB block at `VirtualMmioBase` unmapped so EL1 accesses trap into EL2 Data Abort emulation:

| Offset from `VirtualMmioBase` | Size | Virtual Device |
| --- | --- | --- |
| `+0x000000` | 1920 KiB | Stateful generic Apple platform MMIO slots (256 × 8-byte slots) |
| `+0x1E0000` | 64 KiB | Virtual AIC v1 (`aic,1`) — 992 external interrupts mapped 1:1 to GIC SPIs `0..987` |
| `+0x1F0000` | 4 KiB | Virtual SMP doorbell (`a64core,arm-smp`) — `INFO`, `CPU_ONLINE`, `CPU_ON`, `LAST_STATUS` |

### Early Boot `HCR_EL2.DC + TVM` Transition (`src/el2_init.c`, `src/sysreg.c`)

XNU's `LowResetVectorBase` runs with the EL1 MMU disabled before switching on `SCTLR_EL1.M`. Without intervention, early memory accesses would run uncached. `A64CoreMonitor` boots EL1 with `HCR_EL2.DC=1` (forcing Normal-WB default cacheability while EL1 MMU is off) and `HCR_EL2.TVM=1` (trapping EL1 VM register writes). The instant XNU writes `SCTLR_EL1` with `M=1`, EL2 atomically clears `HCR_EL2.DC` and `HCR_EL2.TVM`, commits `SCTLR_EL1`, flushes `VMALLE1`, and never traps EL1 VM register writes again.

## Lockless Assembly Fast Path & Sysreg Virtualization

Under active macOS workloads, XNU issues millions of trapped register accesses per second. Saving a full 31-register C frame or taking a global spinlock on every trap causes severe throughput degradation.

Each CPU owns a 64-byte-aligned, 256-byte `monitor_cpu_t` structure pointed to by `TPIDR_EL2`. On synchronous EL1/EL0 traps, `src/vectors.S` inspects `ESR_EL2` using only scratch registers (`x0..x3`) and handles hot traps locklessly before ever touching the C stack:

| Trapped Operation | Fast-Path Behavior (`vectors.S`) |
| --- | --- |
| `CNTVCT_ALIAS` (`S3_4_C15_C10_6`) / `CNTPCT_ALIAS` (`S3_4_C15_C10_5`) | Direct `MRS cntvct_el0` / `cntpct_el0` (falls back to C only if a timer vFIQ needs deasserting) |
| Apple `PMC0..PMC9` (`S3_2_C15_C0..C15_0`) | `MRS` returns `0`, `MSR` advances `ELR_EL2` |
| Hot `SPRR` / `GXF` (`S3_6_C15_*`) | Direct per-CPU load/store via `cpu->gxf_ptr` (`[TPIDR_EL2 + #0xE0]`) |
| Context-switch / FIQ Apple sysregs | Direct per-CPU slots `fast_sysregs[7]` (`[TPIDR_EL2 + #0x00]`) and `cyc_ovrd_el1` (`+0xE8`) |
| `HVC #0x4700..0x471F`, `#0x47FF`, `#0x5FFF` | Direct dispatch to GXF enter/exit and instruction emulation |

Unmatched cold `S3_*` registers fall through to `src/sysreg.c`, which maintains a **per-CPU lockless open-addressed hash table** (`g_sysreg_table[cpu][64]`, Knuth multiplicative hash) so cores never contend on a shared lock.

## GXF & SPRR Software Virtualization (`src/gxf.c`)

Apple Silicon's Guarded Execution Feature (`GXF`) isolates privileged kernel components (such as PPL) in `GL1` with banked exception/stack registers and `SPRR` permission indices.

`A64CorePkg` rewrites `GENTER #n` and `GEXIT` instructions at load time into hypervisor calls, and `A64CoreMonitor` emulates the full per-CPU `gxf_cpu_state_t` (256-byte stride matching `lsl #8` in `vectors.S`):

| HVC Immediate / ID | Operation | Behavior |
| --- | --- | --- |
| `0xA64C0001` | `AC_MONITOR_HVC_PING` | Monitor liveness probe |
| `0x4700` .. `0x471F` | `GENTER #0..#31` | Banks `SP_EL1` ↔ `SP_GL1`, records `ELR_GL1`/`SPSR_GL1`, sets `in_gl1=1`, branches to `GXF_ENTER_EL1` |
| `0x47FF` | `GEXIT` | Restores `SP_EL1`, clears `in_gl1`, returns via `ELR_GL1`/`SPSR_GL1` |
| `0x5FFF` | `AC_MONITOR_HVC_EMU_UNDEF` | Invokes EL2 post-ARMv8.2 instruction emulator |

Banked registers emulated per CPU include `SP_GL1`, `GXF_STATUS_EL1`, `GXF_CONFIG_EL1`, `GXF_ENTER_EL1`, `GXF_ABORT_EL1`, `TPIDR_GL1`, `VBAR_GL1`, `SPSR_GL1`, `ASPSR_GL1`, `ESR_GL1`, `ELR_GL1`, `FAR_GL1`, plus `SPRR_CONFIG_EL1`, `SPRR_UPERM_EL0`, `SPRR_PERM_EL1`, `SPRR_UMPRR_EL1`, and `SPRR_PMPRR_EL1`.

## Post-ARMv8.2 Instruction Emulation (`src/insn_emu.c`, `src/simd_regs.S`)

ARM64e macOS binaries (both EL0 userspace and EL1 kernel/kexts) emit instructions introduced after ARMv8.2. `A64CorePkg` installs an undefined-instruction hook that forwards faults via `HVC #0x5FFF` to `A64CoreMonitor`.

`insn_emu.c` translates guest virtual addresses with `AT S1E1R`, fetches instructions/operands through the cacheable `EL2_WB_ALIAS_BASE` window (falling back to PoC cache maintenance for non-WB pages), and executes bit-exact emulation directly against live `Q0..Q31` SIMD registers (`simd_regs.S`):

- **`FEAT_SHA3`** (`EOR3`, `RAX1`, `XAR`, `BCAX`)
- **`FEAT_SHA512`** (`SHA512H`, `SHA512H2`, `SHA512SU0`, `SHA512SU1`)
- **`FEAT_SB`**, **`FEAT_DIT`**, **`FEAT_SSBS`**, **`FEAT_SPECRES`**

If an opcode is genuinely invalid, EL2 restores XNU's `handle_uncategorized` register convention (`w8 = instr`, `w9 = instr & ~1`) so normal guest exception/signal handling proceeds unaltered.

## Interrupt Virtualization (vAIC over GIC) & SMP Bring-Up

### Virtual AIC v1 (`src/mmio.c`, `src/gic.c`)

XNU expects an Apple Interrupt Controller (`aic,1`), whose interrupt lifecycle differs fundamentally from ARM GICv2/v3:

- **Auto-mask on acknowledge**: Reading `AIC_EVENT` (`+0x2004`) returns the highest-priority pending interrupt and automatically masks it until EL1 explicitly writes `AIC_MASK_CLR` (`+0x4180`).
- **992 external interrupts (`31 × 32`)**: Maps all architectural GIC SPIs `0..987` (`INTID 32..1019`) 1:1 while fitting within `AIC_INFO`'s 10-bit external interrupt count field.
- **FIQ vs IRQ split**: EL1 virtual timer interrupts and Fast IPIs are delivered as EL2 virtual FIQs (`HCR_EL2.VF`), while external SPIs are tracked via `hw_pend`/`sw_pend`/`ext_mask` bitmaps and an atomic `g_vaic_irq_pending` flag for virtual IRQ delivery (`HCR_EL2.VI`).
- **Apple Fast IPI**: Trapped `IPI_RR_LOCAL_EL1` / `IPI_RR_GLOBAL` / `IPI_SR_EL1` / `IPI_CR_EL1` system registers translate directly to GIC `SGI 0` (`GIC_SGI_IPI`).

### Secondary CPU Bring-Up (`src/smp.c`)

1. `AcArmSmp` writes the target CPU index and XNU secondary entry PA to the Virtual SMP doorbell at `VirtualMmioBase + 0x1F0000` (`VSMP_REG_CPU_ON`).
2. EL2 traps the Stage-2 write and issues PSCI `CPU_ON` targeting `A64CoreMonitor`'s own secondary EL2 entry vector.
3. The waking core initializes its EL2 Stage-1/Stage-2 MMU, `VBAR_EL2`, `TPIDR_EL2`, `VPIDR_EL2`/`VMPIDR_EL2`, and GICv3 redistributor (`GICR`) at EL2 before `eret`ing into XNU's secondary reset vector.

## Standalone EL2 USB Debug & GDB Stub

When enabled via `Debug.UsbDebug` in `config.plist`, `A64CoreMonitor` drives a Synopsys DWC3 controller in USB 2.0 Device Mode (`src/dwc3_dev.c`) completely independently of XNU:

- **Optional SMMU & Wrapper Setup**: Binds an identity ARM SMMUv2 stream (`src/smmu.c`) so DWC3 DMA works even while SMMU is active, and optionally applies Qualcomm `QSCRATCH` VBUS/session overrides (`AC_MONITOR_USBDBG_FLAG_QCOM_VBUS`).
- **Dual-Port CDC-ACM (`src/usb_cdc.c`)**: Exposes two standard serial ports—**Port 0** for GDB Remote Serial Protocol (RSP) and **Port 1** for live EL2 diagnostic logs.
- **EL2 GDB Stub (`src/gdb_stub.c`)**:
  - Halts all online cores via GIC `SGI 1` (`GIC_SGI_GDB_HALT`), with optional virtual-timer freezing via `CNTVOFF_EL2` (`monitor freeze on`).
  - Supports software/hardware breakpoints, watchpoints, single-stepping, register inspection, virtual/physical memory peeks, and `qRcmd` monitor commands.
  - Transparently forwards non-GDB `BRK` exceptions (XNU panics, PAC faults, userspace traps) to EL1 unless `monitor catchbrk on` is set.
- **Host Bridge**: `tools/usb_gdb_bridge.py` forwards Port 0 to `127.0.0.1:1234` for LLDB (`gdb-remote 127.0.0.1:1234`) or GDB with zero external Python dependencies. See [Debugging Guide](/guide/debugging) for setup and monitor command reference.

## Source Map

| File | Responsibility |
| --- | --- |
| `include/monitor_abi.h`, `include/monitor.h` | Shared UEFI↔EL2 binary ABI and per-CPU `monitor_cpu_t` layout |
| `src/entry.S`, `src/el2_init.c` | PIC EL2 entry, handoff parsing, boot CPU setup, and `HCR_EL2.DC+TVM` EL1 drop |
| `src/vectors.S`, `src/trap.c` | EL2 exception vectors, lockless assembly fast path, and C trap dispatcher |
| `src/el2_mmu.c`, `src/stage2.c` | EL2 Stage-1 identity MMU (NC DMA + WB alias) and Stage-2 VMMIO carveout |
| `src/sysreg.c`, `src/gxf.c` | Per-CPU lockless Apple sysreg hash table, `SCTLR_EL1` TVM exit, and GXF/SPRR banking |
| `src/insn_emu.c`, `src/simd_regs.S` | Post-ARMv8.2 instruction emulation (`SHA3`/`SHA512`/`SB`/`DIT`/`SSBS`/`SPECRES`) |
| `src/mmio.c`, `src/gic.c`, `src/smp.c` | Virtual AIC v1, Virtual SMP doorbell, GICv2/v3 bridge, Fast IPI, and PSCI SMP bring-up |
| `src/uart.c`, `src/smmu.c`, `src/dwc3_dev.c`, `src/usb_cdc.c`, `src/gdb_stub.c` | Early UART, standalone DWC3 USB 2.0 CDC-ACM transport, and EL2 GDB RSP stub |
