# Building

All A64Core components build from source with standard LLVM/Clang and Xcode toolchains.

## A64CorePkg (UEFI Bootloader)

Requires Linux or macOS with LLVM/Clang (`clang`, `lld`, `llvm-objcopy`, `llvm-ar`), `make`, `python3`, `git`, and `uuid-dev` (on Debian/Ubuntu). `./build.sh` automatically initializes the required `ThirdParty/edk2` submodules and builds `BaseTools`.

```bash
git clone https://github.com/A64Core/A64CorePkg.git
cd A64CorePkg

./build.sh release     # Build RELEASE binaries (or `debug`, `all`)
./build.sh test        # Run host unit tests
./build.sh fmt-check   # Check clang-format compliance
./build.sh clean       # Clean build artifacts
```

Set `CLANGDWARF_BIN` to override the LLVM binary directory. Outputs are written to `Build/A64CorePkg/<TARGET>_CLANGDWARF/AARCH64/` and deployed to the ESP as:

| Artifact | ESP Destination |
| --- | --- |
| `Bootstrap.efi` | `EFI/BOOT/BOOTAA64.EFI` |
| `A64Core.efi` | `EFI/AC/A64Core.efi` |
| `AcApfsDxe.efi` | `EFI/AC/Drivers/AcApfsDxe.efi` |

## A64CoreMonitor (EL2 Monitor)

Requires Linux or macOS with LLVM/Clang (`clang`, `ld.lld`, `llvm-objcopy`, `llvm-readelf`, `clang-format`) and `make`.

```bash
git clone https://github.com/A64Core/A64CoreMonitor.git
cd A64CoreMonitor

make                   # Build build/A64CoreMonitor.bin
make fmt-check         # Check code formatting
```

Set `LLVM_BIN` to override the LLVM binary directory (for example, `make LLVM_BIN=/usr/bin` on Linux). The build automatically verifies that no non-PIC absolute relocations (`R_AARCH64_ABS64`/`32`/`16`) are emitted into relocatable objects.

Deploy `build/A64CoreMonitor.bin` to `EFI/AC/Monitor/A64CoreMonitor.bin` on the ESP. See [Debugging Guide](/guide/debugging) for EL2 USB GDB bridge usage.

## Kernel Extensions

Each kext repository builds an `arm64e` kernel extension on macOS using Xcode / Command Line Tools:

```bash
git clone https://github.com/A64Core/<KextRepo>.git
cd <KextRepo>

make                   # Build build/<KextRepo>.kext
make fmt-check         # Check code formatting
```

Repositories with host unit tests (`AcMemVfs`, `AcMultitouch`, `AcUsbHidQuirks`, `AcUserPatcher`) also support:

```bash
make test
```

Copy built bundles to `EFI/AC/Kexts/<KextRepo>.kext` and register them in `Kernel.Add` (see [Configuration Reference](/guide/configuration#kernel) and [Kernel Extensions & ADT Bindings](/guide/kexts)).
