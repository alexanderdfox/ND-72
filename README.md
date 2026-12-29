# ND-72 Polar-Harmonic Wave Processor (PHWP-72) — Usage & Architecture Guide

The **ND-72 Polar-Harmonic Wave Processor** is an experimental, radial-topology CPU architecture inspired by the zero-skew wave-execution mechanics of **NullDrift 1P (3D Vector Edition)** and modeled across **72 independent analog/mixed-signal sectors (`S00`–`S71`)**. Rather than relying on grid-routed Manhattan buses, rigid lockstep pipelines, and discrete clock-spike stalls, ND-72 treats instruction ingestion, buffering, and retirement as continuous polar wave phenomena.

---

## Primary Use Cases

### 1. Telemetry, Sensor Fusion & Radar/LiDAR Ingestion

* **Why it fits:** Incoming angular streams (e.g., 72-sector sweeps, phased-array samples, rotary encoders) naturally align with the 72 Horizon Shard I/O ports (`H-00`–`H-71`).
* **Behavior:** High-rate bursts charge local `Cbin` (`470 nF`) integrators without stalling unrelated sectors.

### 2. Burst-Heavy Edge & Event-Driven Compute

* **Why it fits:** Short, unpredictable event spikes (`VSH`, `1 ms` nominal) are absorbed into the 72-bin Coalescence Cache (`Rlk = 22 kΩ` leak) and retired in hysteresis-gated flushes (`VTH = 3.6 V`, `Rhys = 100 kΩ`, `Rdmp = 100 Ω`) rather than forcing global pipeline bubbles.

### 3. Phase-Locked DSP & Harmonic Filtering

* **Why it fits:** Each sector's ALU shunt (`Malu` / `Ualu` driven by a `100 Hz` LFO vs. `2.5 V` reference) selectively bleeds excess charge before cache saturation, acting as a distributed, angularly aware analog/mixed-signal filter.

### 4. EMI / Clock-Jitter-Sensitive Environments

* **Why it fits:** The shared `VDD_RAIL` (`5 V` nominal with `330 Hz` dither through `Rd = 100 Ω` and `Cd = 10 µF`) replaces sharp global edge transitions with continuous thermal/dithered modulation, reducing narrowband spectral spikes.

### 5. Hardware-in-the-Loop Prototyping & Architecture Research

* **Why it fits:** Bridges interactive visual schematics (`ND72_Polar_Harmonic_CPU_72x_Sim.html`) and SPICE/EveryCircuit unit-cell verification so researchers can test hysteresis thresholds, coupling bleed, and flush damping before committing silicon.

---

## When *Not* to Use ND-72

* **Strict Determinism / Hard Real-Time Cycle Counts:** Because retirement is governed by RC integration, ALU shunt duty cycles, and Schmitt-trigger hysteresis, exact instruction-to-cycle latency varies with local load.
* **General-Purpose Scalar OS Workloads:** Deep pointer-chasing, branch-heavy control code, and strict memory-consistency models are poorly served by radial coalescence flushing.
* **Ultra-Low-Leakage Standby:** Continuous `Rlk` leakage, `LFO` phase sweeping, and `VDD_RAIL` dither trade static retention for dynamic responsiveness.

---

## Operating the 72× Live Simulator (`ND72_Polar_Harmonic_CPU_72x_Sim.html`)

1. **Launch:** Open the HTML file directly in any modern desktop or mobile browser (no build step or external server required).
2. **Navigate the Die:**
   * **Scroll wheel / `+` / `−`:** Zoom from full-die overview up to individual sector traces and vias.
   * **Click & drag:** Pan across the polar layout; click **Fit** to recenter.
3. **Inspect Sectors:** Click any `S00`–`S71` cache bin, ALU node, or I/O pad (or use the **Sector** dropdown) to route `V_CACHE`, `V_SHARD`, `BUS_FLUSH`, `V_ALU_GATE`, `CMP_P`, and `VDD_RAIL` to the live 4-channel oscilloscope.
4. **Stress-Test Behavior:**
   * **Shard Burst:** Injects a simultaneous multi-sector load surge to observe cascade saturation and `BUS_FLUSH` firing.
   * **Sector Schematic:** Opens the live unit-cell diagram matching the EveryCircuit reference circuit.
   * **Speed / Pause / Reset:** Tune time-scaling (`0.1×`–`2.5×`), freeze waveforms for inspection, or reset integrator states.
5. **Layer Filtering:** Toggle individual SVG layers in the top-right panel to isolate traces, cache bins, ALU gates, flush rings, or power rails.

---

## Unit-Cell Reference Parameters (Per Sector)

| Block / Net | Element(s) | Nominal Value | Role |
| :--- | :--- | :--- | :--- |
| Power Rail | `VDD0`, `DITH`, `Rd`, `Cd` | `5 V`, `330 Hz`, `100 Ω`, `10 µF` | Dithered concentric supply (`VDD_RAIL`) |
| Shard Injector | `VSH`, `Rinj`, `Dinj` | `1 ms`, `300 Ω`, `Vf ≈ 0.65 V` | Directional instruction/event ingestion |
| Coalescence Cache | `Cbin`, `Rlk`, `Dclp` | `470 nF`, `22 kΩ`, clamp to `VDD_RAIL` | Local pressure integrator & leak path |
| ALU Shunt Gate | `LFO`, `V25`, `Ualu`, `Malu`, `Ralu` | `100 Hz`, `2.5 V`, `2 kΩ` | Phase-locked charge bleed / interception |
| Flush Comparator | `Ufl`, `Rin`, `Rhys`, `VTH` | `10 kΩ`, `100 kΩ`, `3.6 V` | Hysteresis trigger for `BUS_FLUSH` |
| Discharge Path | `Mfl`, `Rdmp` | `100 Ω` | Damped purge of `Cbin` during flush |

---

## Scaling & Integration Notes

* **EveryCircuit / SPICE Workflow:** Validate 1–3 adjacent sectors (`S71`, `S00`, `S01`) first to verify `Rdmp` damping and hysteresis reset before scaling up.
* **Neighbor Coupling:** In physical silicon, consider adding weak inter-bin coupling resistors between adjacent `V_CACHE` nodes to model spatial wave diffusion across sectors.
