# Hardware Status

Initial hardware bring-up targets the **Huawei MateBook E Go (Snapdragon 8cx Gen 3)** with macOS Tahoe 26.6.2 and M1 T8103 XNU Kernel.

| Component | Status | Notes |
| --- | :---: | --- |
| UEFI Boot & EL2 Handoff | ✅ | APFS boot, IMG4/LZFSE unpack, kext prelink, SecureLaunch EL2 entry |
| Multi-Core SMP | ✅ | All cores online with scheduler topology & P-core frequency init |
| Display (Framebuffer) | ✅ | `AcSimpleFb` software framebuffer (~60 FPS) |
| USB & Type-C | ✅ | USB2/USB3 host, Type-C mux/hotplug (`AcHuaweiEc`), USB storage, HID & Ethernet |
| RTC / GPIO / I2C / SPMI | ✅ | Qualcomm TLMM, GENI I2C, SPMI, PM8xxx RTC |
| RecoveryOS / Installer UI | ✅ | Boots to GUI; full OS package extraction & validation passes |
| Full macOS Installation | 🚧 | Blocked at update personalization (virtual SEP / `AppleA7IOP` in research) |
| GPU Acceleration (Adreno 690) | 🚧 | Early hardware bring-up (draft, not yet published) |
| NVMe | ⬜ | Not yet implemented |
| DPU | ⬜ | Not yet implemented |
| Wi-Fi | ⬜ | Not yet implemented |
| Bluetooth | ⬜ | Not yet implemented |
| Audio | ⬜ | Not yet implemented |
| Battery | ⬜ | Not yet implemented |
| Sleep / Power Management | ⬜ | Not yet implemented |
