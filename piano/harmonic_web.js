export const N_CELLS = 72;
export const COLS = 12;
export const ROWS = 6;
export const TAU = Math.PI * 2;

export const SCALES = {
  chromatic: { label: "Chromatic", offsets: [0, 1, 2, 3, 4, 5] },
  major: { label: "Major", offsets: [0, 2, 4, 5, 7, 9] },
  minor: { label: "Natural Minor", offsets: [0, 2, 3, 5, 7, 8] },
  dorian: { label: "Dorian", offsets: [0, 2, 3, 5, 7, 9] },
  pentatonic: { label: "Minor Pentatonic", offsets: [0, 3, 5, 7, 10, 12] },
};

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

export function noteNameForLine(scaleKey, line) {
  const s = SCALES[scaleKey] || SCALES.minor;
  const semi = Math.round(s.offsets[line % s.offsets.length]);
  return NOTE_NAMES[((semi % 12) + 12) % 12];
}

export function freqToMidiNote(freqHz) {
  return Math.max(0, Math.min(127, Math.round(69 + 12 * Math.log2(Math.max(1e-6, freqHz) / 440))));
}

export class MidiOutput {
  constructor() {
    this.access = null;
    this.outputs = [];
    this.selectedId = "";
    this.channel = 0; // 0..15 (MIDI Ch 1..16)
    this.enabled = false;
    this.transpose = 0; // semitones
    this.activeNotes = new Map(); // line -> { note, channel }
    this.listeners = new Set();
  }

  get supported() {
    return typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    for (const fn of this.listeners) fn(this.getSnapshot());
  }

  getSnapshot() {
    return {
      supported: this.supported,
      enabled: this.enabled,
      selectedId: this.selectedId,
      channel: this.channel,
      transpose: this.transpose,
      ports: this.outputs.map((o) => ({ id: o.id, name: o.name || o.manufacturer || o.id })),
    };
  }

  async enable() {
    if (!this.supported) return false;
    if (!this.access) {
      this.access = await navigator.requestMIDIAccess({ sysex: false });
      this.access.onstatechange = () => this.refreshPorts();
    }
    this.refreshPorts();
    this.enabled = this.outputs.length > 0;
    this.emit();
    return this.enabled;
  }

  refreshPorts() {
    this.allNotesOff();
    this.outputs = this.access ? Array.from(this.access.outputs.values()) : [];
    if (!this.outputs.some((o) => o.id === this.selectedId)) {
      this.selectedId = this.outputs[0]?.id ?? "";
    }
    this.emit();
  }

  getTargetOutputs() {
    if (!this.enabled || !this.outputs.length) return [];
    if (this.selectedId === "__all__") return this.outputs;
    const match = this.outputs.find((o) => o.id === this.selectedId);
    return match ? [match] : [];
  }

  send(bytes) {
    const targets = this.getTargetOutputs();
    if (!targets.length) return;
    for (const port of targets) {
      try {
        port.send(bytes);
      } catch {
        // Ignore transient port write errors
      }
    }
  }

  setPort(id) {
    this.allNotesOff();
    this.selectedId = id;
    this.emit();
  }

  setChannel(ch1Based) {
    this.allNotesOff();
    this.channel = Math.max(0, Math.min(15, (parseInt(ch1Based, 10) || 1) - 1));
    this.emit();
  }

  setTranspose(semitones) {
    this.allNotesOff();
    this.transpose = Math.max(-36, Math.min(36, parseInt(semitones, 10) || 0));
    this.emit();
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag) && this.outputs.length > 0;
    if (!this.enabled) this.allNotesOff();
    this.emit();
  }

  noteOn(line, midiNote, velocity) {
    if (!this.enabled) return;
    const note = Math.max(0, Math.min(127, midiNote + this.transpose));
    const vel = Math.max(1, Math.min(127, Math.round(velocity)));
    const prev = this.activeNotes.get(line);
    if (prev && prev.note !== note) {
      this.send([0x80 | prev.channel, prev.note, 0]);
    }
    this.send([0x90 | this.channel, note, vel]);
    this.activeNotes.set(line, { note, channel: this.channel });
  }

  noteOff(line) {
    const prev = this.activeNotes.get(line);
    if (!prev) return;
    this.send([0x80 | prev.channel, prev.note, 0]);
    this.activeNotes.delete(line);
  }

  allNotesOff() {
    for (const [line, prev] of this.activeNotes.entries()) {
      this.send([0x80 | prev.channel, prev.note, 0]);
      this.activeNotes.delete(line);
    }
    if (this.enabled) {
      this.send([0xb0 | this.channel, 123, 0]);
    }
  }
}

export function defaultParams() {
  return {
    vref: 5.0,
    vth: 3.6,
    v25: 2.5,
    vddRaw: 5.0,
    rd: 100.0,
    cd: 10e-6,
    rinj: 300.0,
    cbin: 470e-9,
    rlk: 22_000.0,
    ralu: 2_000.0,
    rdmp: 100.0,
    rin: 10_000.0,
    rhys: 100_000.0,
    vfDiode: 0.65,
    fDith: 330.0,
    fLfo: 100.0,
    pulsePeriod: 0.001,
  };
}

export function makeCell(id, phaseOffset, dutyShift, p) {
  return {
    id,
    phase: (id / N_CELLS) * TAU + phaseOffset,
    dutyOffset: (id * 0.00017 + dutyShift) % p.pulsePeriod,
    vCache: ((id * 3) % 7) * 0.25,
    vShard: 0,
    vAluGate: 0,
    vCmpP: 0,
    busFlush: 0,
    flushing: false,
    burstTimer: 0,
  };
}

export class RailState {
  constructor(p) {
    this.vddRail = p.vddRaw;
    this.flushDroopV = 0;
    this.vthEff = p.vth;
    this.totalFlushes = 0;
    this.flushWindow = [];
  }

  updateRail(t, dt, droopGain, p) {
    this.flushDroopV += (0 - this.flushDroopV) * Math.min(1, dt / 0.0008);
    this.vthEff = p.vth + this.flushDroopV * (0.65 * droopGain);
    const vDith = 0.28 * Math.sin(TAU * p.fDith * t) + 0.14 * Math.sin(TAU * 137.0 * t + 1.1);
    const vRaw = p.vddRaw + vDith - this.flushDroopV * (0.9 * droopGain);
    this.vddRail += ((vRaw - this.vddRail) / (p.rd * p.cd)) * dt;
    if (this.vddRail < 3.0) this.vddRail = 3.0;
  }

  registerFlush(t, droopGain, droopStep, railDip) {
    this.totalFlushes += 1;
    this.flushWindow.push(t);
    this.flushDroopV = Math.min(1.6, this.flushDroopV + droopStep * droopGain);
    this.vddRail = Math.max(3.0, this.vddRail - railDip * droopGain);
  }

  coherencePct(t, denom) {
    const cutoff = t - 0.001;
    while (this.flushWindow.length && this.flushWindow[0] < cutoff) {
      this.flushWindow.shift();
    }
    return Math.min(100, (Math.min(this.flushWindow.length, denom) / denom) * 100);
  }
}

export function integrateCell(cell, t, dt, dutyHigh, iExt, rail, droopGain, droopStep, railDip, p) {
  const pPhase = ((t + cell.dutyOffset) % p.pulsePeriod) / p.pulsePeriod;
  const autoOn = pPhase < dutyHigh;
  if (cell.burstTimer > 0) cell.burstTimer = Math.max(0, cell.burstTimer - dt);
  cell.vShard = autoOn || cell.burstTimer > 0 ? p.vref : 0;

  const vDrop = cell.vShard - p.vfDiode - cell.vCache;
  const iInj = vDrop > 0 ? vDrop / p.rinj : 0;

  const vLfo = 2.5 + 2.5 * Math.sin(TAU * p.fLfo * t + cell.phase);
  cell.vAluGate = vLfo > p.v25 ? rail.vddRail : 0;
  const iAlu = cell.vAluGate > 2.5 ? cell.vCache / p.ralu : 0;
  const iLeak = cell.vCache / p.rlk;

  const vOut = cell.flushing ? rail.vddRail : 0;
  cell.vCmpP = (cell.vCache * p.rhys + vOut * p.rin) / (p.rin + p.rhys);
  if (!cell.flushing && cell.vCmpP > rail.vthEff) {
    cell.flushing = true;
    rail.registerFlush(t, droopGain, droopStep, railDip);
  } else if (cell.flushing && cell.vCache < 0.85) {
    cell.flushing = false;
  }
  cell.busFlush = cell.flushing ? rail.vddRail : 0;

  const iDump = cell.flushing ? cell.vCache / p.rdmp : 0;
  const iNet = iInj + iExt - iLeak - iAlu - iDump;
  cell.vCache = Math.min(rail.vddRail + 0.15, Math.max(0, cell.vCache + (iNet / p.cbin) * dt));
}

/**
 * Lightweight generative AI composer:
 * - Adapts a 6x6 Markov transition matrix online (rewarding lines with higher energy)
 * - Uses a rolling phrase arc + occasional octave/harmonic doubles
 */
class EndlessAIComposer {
  constructor(rows = ROWS) {
    this.rows = rows;
    this.weights = Array.from({ length: rows }, (_, r) =>
      Array.from({ length: rows }, (__, c) => {
        const dist = Math.abs(r - c);
        if (dist === 0) return 0.35;
        if (dist === 1 || dist === 2) return 1.4;
        if (dist === 3 || dist === 4) return 0.9;
        return 0.6;
      })
    );
    this.lastLine = 0;
    this.stepInBar = 0;
    this.motif = [];
    this.motifIdx = 0;
    this.accumSec = 0;
    this.activeNotes = new Set();
    this.currentLabel = "Idle";
  }

  seedMotif() {
    const len = 3 + Math.floor(Math.random() * 3);
    this.motif = Array.from({ length: len }, () => Math.floor(Math.random() * this.rows));
    this.motifIdx = 0;
  }

  pickNextLine(temperature = 0.7, style = "counterpoint") {
    if (this.motif.length === 0 || (this.stepInBar % 16 === 0 && Math.random() < 0.35)) {
      this.seedMotif();
    }

    const row = this.weights[this.lastLine];
    const temp = Math.max(0.15, Math.min(1.6, temperature));
    const scores = row.map((w, idx) => {
      let bias = Math.pow(Math.max(0.05, w), 1 / temp);
      if (style === "arpeggio") bias *= (idx + this.stepInBar) % 2 === 0 ? 1.35 : 0.7;
      if (style === "ambient") bias *= Math.abs(idx - this.lastLine) <= 1 ? 1.4 : 0.65;
      if (style === "glitch") bias *= Math.random() < 0.3 ? 1.8 : 0.8;
      return bias;
    });

    if (Math.random() < 0.28) {
      const mLine = this.motif[this.motifIdx % this.motif.length];
      this.motifIdx += 1;
      scores[mLine] *= 1.9;
    }

    const total = scores.reduce((a, b) => a + b, 0);
    let r = Math.random() * total;
    let chosen = 0;
    for (let i = 0; i < scores.length; i++) {
      r -= scores[i];
      if (r <= 0) {
        chosen = i;
        break;
      }
    }

    const prev = this.lastLine;
    this.weights[prev][chosen] = Math.min(3.5, this.weights[prev][chosen] * 1.03 + 0.01);
    this.lastLine = chosen;
    this.stepInBar += 1;
    return chosen;
  }

  tick(dt, controller, s) {
    if (!s.aiEnabled) {
      this.releaseAll(controller);
      this.currentLabel = "Manual / Blink";
      return;
    }

    const styleTempo = {
      ambient: 0.52,
      arpeggio: 0.22,
      counterpoint: 0.34,
      glitch: 0.16,
    };
    const baseInterval = styleTempo[s.aiStyle] ?? 0.34;
    const densityScale = 1.45 - Math.min(1.0, Math.max(0.1, s.aiDensity)) * 0.9;
    const interval = baseInterval * densityScale;

    this.accumSec += dt;
    if (this.accumSec < interval) return;
    this.accumSec -= interval;

    this.releaseAll(controller);

    const primary = this.pickNextLine(s.aiTemp, s.aiStyle);
    const notes = [primary];

    if (s.aiStyle === "ambient" && Math.random() < 0.55) {
      notes.push((primary + 2) % this.rows);
    } else if (s.aiStyle === "counterpoint" && Math.random() < 0.35) {
      notes.push((primary + 4) % this.rows);
    } else if (s.aiStyle === "glitch" && Math.random() < 0.45) {
      notes.push(Math.floor(Math.random() * this.rows));
    }

    for (const line of notes) {
      s.lineGate[line] = true;
      s.lineTrigger[line] = true;
      this.activeNotes.add(line);
    }

    if (this.stepInBar % 12 === 0 && Math.random() < 0.5) {
      controller.injectLineBurst(primary, 0.0028);
    }
    if (this.stepInBar % 24 === 0 && Math.random() < 0.35) {
      controller.triggerBlink();
    }

    this.currentLabel = `${s.aiStyle.toUpperCase()} • L${notes.join("+L")}`;
  }

  releaseAll(controller) {
    for (const line of this.activeNotes) {
      controller.state.lineGate[line] = false;
    }
    this.activeNotes.clear();
  }
}

export class HarmonicWebController {
  constructor(mode, dom) {
    this.mode = mode; // "male" | "female" | "coupled"
    this.dom = dom;
    this.p = defaultParams();
    this.ai = new EndlessAIComposer(ROWS);
    this.midi = new MidiOutput();
    this.midiLineGate = Array(ROWS).fill(false);
    this.resetState();

    this.state = {
      muted: false,
      gain: 0.24,
      couple: 0.55,
      droop: 0.45,
      baseHz: 130.81,
      scale: "minor",
      autoplayBlink: true,
      simBlink: false,
      blinkIntervalSec: 0.65,
      aiEnabled: true,
      aiStyle: "counterpoint",
      aiDensity: 0.65,
      aiTemp: 0.75,
      lineGate: Array(ROWS).fill(false),
      lineTrigger: Array(ROWS).fill(false),
      blinkPending: false,
      blinkCount: 0,
      blinkCursor: 0,
      blinkGateTimer: 0,
      blinkActiveLine: 0,
      simAccum: 0,
    };

    this.scopeL = new Float32Array(240);
    this.scopeR = new Float32Array(240);
    this.scopeIdx = 0;
    this.dcL = 0;
    this.dcR = 0;
    this.lastFrameTime = performance.now();

    this.audioCtx = null;
    this.scriptNode = null;
    this.blinkChannel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("harmonic_blink") : null;
    if (this.blinkChannel) {
      this.blinkChannel.onmessage = (ev) => {
        const data = String(ev.data || "").toLowerCase();
        if (data.includes("blink") || data === "1") this.triggerBlink();
      };
    }

    this.bindUI();
    this.bindKeys();
    this.startLoop();
  }

  resetState() {
    if (this.midi) this.midi.allNotesOff();
    if (this.midiLineGate) this.midiLineGate.fill(false);
    this.t = 0;
    this.rail = new RailState(this.p);
    this.male = Array.from({ length: N_CELLS }, (_, i) => makeCell(i, 0, 0, this.p));
    this.female = Array.from({ length: N_CELLS }, (_, i) => makeCell(i, Math.PI / 6, 0.00035, this.p));
    this.voices = Array.from({ length: ROWS }, () => ({ phase: 0, env: 0 }));
    if (this.state) {
      this.state.blinkCount = 0;
      this.state.blinkCursor = 0;
      this.state.blinkGateTimer = 0;
      this.state.simAccum = 0;
    }
  }

  async ensureAudio() {
    if (this.audioCtx) {
      if (this.audioCtx.state === "suspended") await this.audioCtx.resume();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioCtx = new AudioCtx();
    const sr = this.audioCtx.sampleRate;
    const bufferSize = 1024;
    this.scriptNode = this.audioCtx.createScriptProcessor(bufferSize, 0, 2);

    this.scriptNode.onaudioprocess = (e) => {
      const outL = e.outputBuffer.getChannelData(0);
      const outR = e.outputBuffer.getChannelData(1);
      for (let i = 0; i < bufferSize; i++) {
        const [l, r] = this.renderSample(sr);
        outL[i] = l;
        outR[i] = r;
      }
    };
    this.scriptNode.connect(this.audioCtx.destination);
  }

  injectLineBurst(line, durSec = 0.0034) {
    if (this.mode === "female") {
      for (let i = 0; i < N_CELLS; i++) if (i % ROWS === line) this.female[i].burstTimer = durSec;
    } else if (this.mode === "male") {
      const start = line * COLS;
      const end = Math.min(N_CELLS, start + COLS);
      for (let i = start; i < end; i++) this.male[i].burstTimer = durSec;
    } else {
      const start = line * COLS;
      const end = Math.min(N_CELLS, start + COLS);
      for (let i = start; i < end; i++) this.male[i].burstTimer = durSec;
      for (let i = 0; i < N_CELLS; i++) if (i % ROWS === line) this.female[i].burstTimer = durSec * 0.8;
    }
  }

  triggerBlink() {
    this.state.blinkPending = true;
  }

  renderSample(sampleRate) {
    const s = this.state;
    const audioDt = 1 / sampleRate;

    let blinkEvent = s.blinkPending;
    s.blinkPending = false;

    if (s.autoplayBlink && s.simBlink) {
      s.simAccum += audioDt;
      const interval = Math.max(0.12, s.blinkIntervalSec);
      if (s.simAccum >= interval) {
        s.simAccum -= interval;
        blinkEvent = true;
      }
    } else {
      s.simAccum = 0;
    }

    if (blinkEvent) {
      s.blinkCount += 1;
      const line = s.blinkCursor % ROWS;
      s.blinkActiveLine = line;
      s.blinkCursor = (s.blinkCursor + 1) % ROWS;
      if (s.autoplayBlink) {
        this.injectLineBurst(line, 0.0036);
        this.voices[line].env = Math.min(1.0, this.voices[line].env + 0.92);
        s.blinkGateTimer = 0.22;
      }
    }

    if (s.blinkGateTimer > 0) s.blinkGateTimer = Math.max(0, s.blinkGateTimer - audioDt);

    const gates = Array(ROWS).fill(false);
    for (let line = 0; line < ROWS; line++) {
      if (s.lineTrigger[line]) {
        s.lineTrigger[line] = false;
        this.injectLineBurst(line, 0.0032);
        this.voices[line].env = Math.min(1.0, this.voices[line].env + 0.85);
      }
      gates[line] = s.lineGate[line];
    }
    if (s.autoplayBlink && s.blinkGateTimer > 0) gates[s.blinkActiveLine] = true;

    const dt = audioDt * 0.18;
    this.t += dt;
    this.rail.updateRail(this.t, dt, s.droop, this.p);

    const prevMV = this.male.map((c) => c.vCache);
    const prevMF = this.male.map((c) => c.flushing);
    const prevFV = this.female.map((c) => c.vCache);
    const prevFF = this.female.map((c) => c.flushing);

    const lineEnergy = new Float64Array(ROWS);
    const lineFlush = new Float64Array(ROWS);

    if (this.mode === "male") {
      for (let i = 0; i < N_CELLS; i++) {
        const line = Math.floor(i / COLS);
        const l = (i + N_CELLS - 1) % N_CELLS;
        const r = (i + 1) % N_CELLS;
        const diff = prevMV[l] + prevMV[r] - 2 * prevMV[i];
        const nFl = (prevMF[l] ? 0.5 : 0) + (prevMF[r] ? 0.5 : 0);
        const iExt = s.couple * (diff / 4200 + nFl * 0.0022) + (gates[line] ? 0.0014 : 0);
        integrateCell(this.male[i], this.t, dt, 0.38, iExt, this.rail, s.droop, 0.075, 0.03, this.p);
        lineEnergy[line] += this.male[i].vCache / 5;
        if (this.male[i].flushing) lineFlush[line] += 1;
      }
    } else if (this.mode === "female") {
      for (let i = 0; i < N_CELLS; i++) {
        const line = i % ROWS;
        const l = (i + N_CELLS - 1) % N_CELLS;
        const r = (i + 1) % N_CELLS;
        const diff = prevFV[l] + prevFV[r] - 2 * prevFV[i];
        const nFl = (prevFF[l] ? 0.5 : 0) + (prevFF[r] ? 0.5 : 0);
        const iExt = s.couple * (diff / 4200 + nFl * 0.0022) + (gates[line] ? 0.0014 : 0);
        integrateCell(this.female[i], this.t, dt, 0.34, iExt, this.rail, s.droop, 0.075, 0.03, this.p);
        lineEnergy[line] += this.female[i].vCache / 5;
        if (this.female[i].flushing) lineFlush[line] += 1;
      }
    } else {
      for (let i = 0; i < N_CELLS; i++) {
        const lineM = Math.floor(i / COLS);
        const lineF = i % ROWS;
        const iM = s.couple * ((prevFV[i] - prevMV[i]) / 1800 + (prevFF[i] ? 0.0024 : 0)) + (gates[lineM] ? 0.0012 : 0);
        const iF = s.couple * ((prevMV[i] - prevFV[i]) / 1800 + (prevMF[i] ? 0.0024 : 0)) + (gates[lineF] ? 0.0012 : 0);
        integrateCell(this.male[i], this.t, dt, 0.36, iM, this.rail, s.droop, 0.055, 0.02, this.p);
        integrateCell(this.female[i], this.t, dt, 0.34, iF, this.rail, s.droop, 0.055, 0.02, this.p);
        lineEnergy[lineM] += (this.male[i].vCache / 5) * 0.6;
        lineEnergy[lineF] += (this.female[i].vCache / 5) * 0.4;
        if (this.male[i].flushing) lineFlush[lineM] += 0.6;
        if (this.female[i].flushing) lineFlush[lineF] += 0.4;
      }
    }

    const scaleOffsets = (SCALES[s.scale] || SCALES.minor).offsets;
    let sumL = 0;
    let sumR = 0;
    const shouldSoundMidi = !s.muted && this.midi.enabled;

    for (let line = 0; line < ROWS; line++) {
      const semi = scaleOffsets[line % scaleOffsets.length];
      const freq = s.baseHz * Math.pow(2, semi / 12);
      const normE = Math.min(1.4, lineEnergy[line] / (N_CELLS / ROWS));
      const flushPulse = Math.min(1, lineFlush[line] / 4);
      const v = this.voices[line];

      if (gates[line]) {
        v.env += (0.72 - v.env) * Math.min(1, audioDt * 45);
      } else {
        const decay = 2.4 - Math.min(1.5, normE * 1.1);
        v.env *= Math.exp(-decay * audioDt);
      }

      const amp = Math.min(1.2, v.env * (0.35 + 0.65 * normE) + flushPulse * 0.14);

      if (shouldSoundMidi) {
        const isActive = gates[line] || amp > 0.14;
        const midiNote = freqToMidiNote(freq);
        if (isActive && !this.midiLineGate[line]) {
          const vel = 24 + Math.min(1, amp) * 103;
          this.midi.noteOn(line, midiNote, vel);
          this.midiLineGate[line] = true;
        } else if (!isActive && this.midiLineGate[line]) {
          this.midi.noteOff(line);
          this.midiLineGate[line] = false;
        }
      } else if (this.midiLineGate[line]) {
        this.midi.noteOff(line);
        this.midiLineGate[line] = false;
      }

      v.phase = (v.phase + TAU * freq * audioDt) % TAU;
      const sample =
        Math.sin(v.phase) * 0.72 +
        Math.sin(2 * v.phase) * 0.2 * Math.exp(-v.env * 1.5) +
        Math.sin(3 * v.phase) * 0.08;
      const voiced = sample * amp;

      const panR = line / (ROWS - 1);
      const panL = 1 - panR;
      sumL += voiced * (0.35 + 0.65 * panL);
      sumR += voiced * (0.35 + 0.65 * panR);
    }

    const gain = s.muted ? 0 : s.gain;
    const rawL = (sumL / (ROWS * 0.55)) * gain;
    const rawR = (sumR / (ROWS * 0.55)) * gain;

    this.dcL = 0.995 * this.dcL + 0.005 * rawL;
    this.dcR = 0.995 * this.dcR + 0.005 * rawR;
    const outL = Math.tanh(rawL - this.dcL);
    const outR = Math.tanh(rawR - this.dcR);

    this.scopeL[this.scopeIdx] = outL;
    this.scopeR[this.scopeIdx] = outR;
    this.scopeIdx = (this.scopeIdx + 1) % this.scopeL.length;
    return [outL, outR];
  }

  bindUI() {
    const s = this.state;
    const d = this.dom;

    d.audioBtn.addEventListener("click", () => this.ensureAudio());
    d.mute.addEventListener("change", () => {
      s.muted = d.mute.checked;
      if (s.muted) {
        this.midi.allNotesOff();
        this.midiLineGate.fill(false);
      }
    });
    d.reset.addEventListener("click", () => this.resetState());
    d.burstMale.addEventListener("click", () => {
      this.ensureAudio();
      for (const c of this.male) c.burstTimer = 0.0028;
    });
    d.burstFemale.addEventListener("click", () => {
      this.ensureAudio();
      for (const c of this.female) c.burstTimer = 0.0028;
    });
    d.scale.addEventListener("change", () => (s.scale = d.scale.value));
    d.autoplayBlink.addEventListener("change", () => (s.autoplayBlink = d.autoplayBlink.checked));
    d.simBlink.addEventListener("change", () => {
      this.ensureAudio();
      s.simBlink = d.simBlink.checked;
    });
    d.blinkBtn.addEventListener("click", () => {
      this.ensureAudio();
      this.triggerBlink();
    });
    d.blinkSec.addEventListener("input", () => (s.blinkIntervalSec = parseFloat(d.blinkSec.value)));
    d.gain.addEventListener("input", () => (s.gain = parseFloat(d.gain.value)));
    d.couple.addEventListener("input", () => (s.couple = parseFloat(d.couple.value)));
    d.droop.addEventListener("input", () => (s.droop = parseFloat(d.droop.value)));
    d.baseHz.addEventListener("input", () => (s.baseHz = parseFloat(d.baseHz.value)));

    if (d.aiEnabled) {
      d.aiEnabled.addEventListener("change", () => {
        this.ensureAudio();
        s.aiEnabled = d.aiEnabled.checked;
        if (!s.aiEnabled) this.ai.releaseAll(this);
      });
    }
    if (d.aiStyle) d.aiStyle.addEventListener("change", () => (s.aiStyle = d.aiStyle.value));
    if (d.aiDensity) d.aiDensity.addEventListener("input", () => (s.aiDensity = parseFloat(d.aiDensity.value)));
    if (d.aiTemp) d.aiTemp.addEventListener("input", () => (s.aiTemp = parseFloat(d.aiTemp.value)));

    const syncMidiUI = () => {
      const snap = this.midi.getSnapshot();
      if (d.midiStatus) {
        if (!snap.supported) d.midiStatus.textContent = "Unsupported";
        else if (!snap.ports.length) d.midiStatus.textContent = "No devices";
        else d.midiStatus.textContent = snap.enabled ? `ON (${snap.ports.length})` : "Ready";
      }
      if (d.midiPort) {
        const prev = d.midiPort.value;
        d.midiPort.innerHTML = "";
        for (const p of snap.ports) {
          const opt = document.createElement("option");
          opt.value = p.id;
          opt.textContent = p.name;
          d.midiPort.appendChild(opt);
        }
        if (snap.ports.length > 1) {
          const allOpt = document.createElement("option");
          allOpt.value = "__all__";
          allOpt.textContent = "All Outputs";
          d.midiPort.appendChild(allOpt);
        }
        d.midiPort.value = snap.selectedId || prev;
      }
      if (d.midiEnable) {
        d.midiEnable.checked = snap.enabled;
        d.midiEnable.disabled = !snap.supported || snap.ports.length === 0;
      }
    };

    this.midi.onChange(syncMidiUI);
    syncMidiUI();

    if (d.midiBtn) {
      d.midiBtn.addEventListener("click", async () => {
        await this.midi.enable();
      });
    }
    if (d.midiEnable) {
      d.midiEnable.addEventListener("change", () => this.midi.setEnabled(d.midiEnable.checked));
    }
    if (d.midiPort) {
      d.midiPort.addEventListener("change", () => this.midi.setPort(d.midiPort.value));
    }
    if (d.midiChannel) {
      d.midiChannel.addEventListener("change", () => this.midi.setChannel(d.midiChannel.value));
    }
    if (d.midiTranspose) {
      d.midiTranspose.addEventListener("input", () => this.midi.setTranspose(d.midiTranspose.value));
    }

    if (d.ringCanvas) {
      this.bindRingPointer(d.ringCanvas);
    }
  }

  bindRingPointer(canvas) {
    let activeLine = null;
    const hitLine = (clientX, clientY) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const x = (clientX - rect.left) * scaleX - canvas.width * 0.5;
      const y = (clientY - rect.top) * scaleY - canvas.height * 0.5;
      const r = Math.hypot(x, y);
      const maxR = Math.min(canvas.width, canvas.height) * 0.46;
      const minR = maxR * 0.34;
      if (r < minR || r > maxR) return null;
      const angle = (Math.atan2(y, x) + TAU) % TAU;
      return Math.floor((angle / TAU) * ROWS) % ROWS;
    };

    const release = () => {
      if (activeLine !== null) {
        this.state.lineGate[activeLine] = false;
        activeLine = null;
      }
    };

    canvas.addEventListener("pointerdown", (e) => {
      this.ensureAudio();
      const line = hitLine(e.clientX, e.clientY);
      if (line === null) return;
      release();
      activeLine = line;
      this.state.lineGate[line] = true;
      this.state.lineTrigger[line] = true;
    });
    window.addEventListener("pointerup", release);
  }

  bindKeys() {
    const keyToLine = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3, Digit5: 4, Digit6: 5 };
    window.addEventListener("keydown", (e) => {
      if (e.code === "KeyB" && !e.repeat) {
        this.ensureAudio();
        this.triggerBlink();
      }
      if (e.code in keyToLine) {
        const line = keyToLine[e.code];
        this.ensureAudio();
        this.state.lineGate[line] = true;
        if (!e.repeat) this.state.lineTrigger[line] = true;
      }
    });
    window.addEventListener("keyup", (e) => {
      if (e.code in keyToLine) {
        this.state.lineGate[keyToLine[e.code]] = false;
      }
    });
  }

  startLoop() {
    const tick = (now) => {
      const frameDt = Math.min(0.1, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;

      this.ai.tick(frameDt, this, this.state);

      if (!this.audioCtx || this.audioCtx.state !== "running") {
        for (let i = 0; i < 64; i++) this.renderSample(48000);
      }
      this.draw();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  draw() {
    const s = this.state;
    const d = this.dom;
    const denom = this.mode === "coupled" ? N_CELLS * 2 : N_CELLS;
    d.vdd.textContent = `${this.rail.vddRail.toFixed(2)} V`;
    d.coh.textContent = `${this.rail.coherencePct(this.t, denom).toFixed(1)}%`;
    d.flushes.textContent = String(this.rail.totalFlushes);
    d.blinks.textContent = `${s.blinkCount} (Next: L${s.blinkCursor})`;
    if (d.aiStatus) d.aiStatus.textContent = this.ai.currentLabel;

    if (d.ringCanvas) {
      this.drawRingPiano(d.ringCanvas);
    }
  }

  drawRingPiano(canvas) {
    const s = this.state;
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.min(w, h) * 0.46;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#050a14";
    ctx.fillRect(0, 0, w, h);

    const cells = this.mode === "female" ? this.female : this.male;
    const ringOuter = maxR;
    const ringInner = maxR * 0.84;
    for (let i = 0; i < N_CELLS; i++) {
      const a0 = (i / N_CELLS) * TAU;
      const a1 = ((i + 1) / N_CELLS) * TAU;
      const load = Math.min(1, cells[i].vCache / 5.0);
      ctx.beginPath();
      ctx.arc(cx, cy, ringOuter, a0 + 0.008, a1 - 0.008);
      ctx.arc(cx, cy, ringInner, a1 - 0.008, a0 + 0.008, true);
      ctx.closePath();
      ctx.fillStyle = cells[i].flushing
        ? "rgba(245, 158, 11, 0.92)"
        : `rgba(56, 189, 248, ${0.12 + load * 0.72})`;
      ctx.fill();
    }

    const keyOuter = maxR * 0.81;
    const keyInner = maxR * 0.45;
    for (let line = 0; line < ROWS; line++) {
      const a0 = (line / ROWS) * TAU;
      const a1 = ((line + 1) / ROWS) * TAU;
      const env = this.voices[line].env;
      const isCursor = s.autoplayBlink && s.blinkCursor === line;
      const isGate = s.lineGate[line];

      ctx.beginPath();
      ctx.arc(cx, cy, keyOuter, a0 + 0.02, a1 - 0.02);
      ctx.arc(cx, cy, keyInner, a1 - 0.02, a0 + 0.02, true);
      ctx.closePath();

      const alpha = 0.16 + Math.min(0.76, env * 0.82) + (isGate ? 0.15 : 0);
      ctx.fillStyle = isGate
        ? `rgba(167, 139, 250, ${Math.min(0.95, alpha + 0.2)})`
        : `rgba(56, 189, 248, ${Math.min(0.92, alpha)})`;
      ctx.fill();

      ctx.lineWidth = isCursor ? 3 : 1.5;
      ctx.strokeStyle = isCursor ? "#f59e0b" : "#2d4975";
      ctx.stroke();

      const midA = (a0 + a1) * 0.5;
      const midR = (keyOuter + keyInner) * 0.5;
      const lx = cx + Math.cos(midA) * midR;
      const ly = cy + Math.sin(midA) * midR;
      ctx.fillStyle = "#e6eefc";
      ctx.font = "600 15px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`L${line} · ${noteNameForLine(s.scale, line)}`, lx, ly);
    }

    const hubR = maxR * 0.36;
    ctx.beginPath();
    ctx.arc(cx, cy, hubR, 0, TAU);
    ctx.fillStyle = "#070e1d";
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "#1e2f4d";
    ctx.stroke();

    const drawHubWave = (buf, color, rScale) => {
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.8;
      for (let i = 0; i < buf.length; i++) {
        const idx = (this.scopeIdx + i) % buf.length;
        const angle = (i / buf.length) * TAU;
        const rad = hubR * (0.55 + buf[idx] * rScale);
        const px = cx + Math.cos(angle) * rad;
        const py = cy + Math.sin(angle) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.stroke();
    };
    drawHubWave(this.scopeL, "#f59e0b", 0.32);
    drawHubWave(this.scopeR, "#a78bfa", 0.24);
  }
}
