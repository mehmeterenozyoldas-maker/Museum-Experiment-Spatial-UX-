import * as THREE from 'three';

export const FFT_BINS = 128;
export const RING_ROWS = 64;

/**
 * Real-time Web Audio FFT analyzer that streams spectrum slices into a
 * rolling 128×64 GPU DataTexture ring buffer. Supports built-in ambient pulse
 * synthesis, uploaded audio files, and live microphone capture.
 */
export class StudioAudioEngine {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(FFT_BINS));
  private ringData: Uint8Array;
  public readonly texture: THREE.DataTexture;
  public currentRow = 0;

  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private fileSource: MediaElementAudioSourceNode | null = null;
  private synthTimer: number | null = null;
  private synthMaster: GainNode | null = null;
  private synthStep = 0;
  private active = false;
  private lastLevel = 0;

  constructor() {
    this.ringData = new Uint8Array(FFT_BINS * RING_ROWS * 4);
    this.texture = new THREE.DataTexture(
      this.ringData,
      FFT_BINS,
      RING_ROWS,
      THREE.RGBAFormat,
    );
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.needsUpdate = true;
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtor();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = FFT_BINS * 2;
      this.analyser.smoothingTimeConstant = 0.78;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public stop(): void {
    this.active = false;
    if (this.synthTimer !== null) {
      window.clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    if (this.synthMaster) {
      try {
        this.synthMaster.disconnect();
      } catch {
        // ignore
      }
      this.synthMaster = null;
    }
    if (this.audioEl) {
      this.audioEl.pause();
      if (this.audioEl.src.startsWith('blob:')) {
        URL.revokeObjectURL(this.audioEl.src);
      }
      this.audioEl = null;
    }
    if (this.fileSource) {
      try {
        this.fileSource.disconnect();
      } catch {
        // ignore
      }
      this.fileSource = null;
    }
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }
    this.lastLevel = 0;
  }

  /**
   * Starts a built-in warm pulsing harmonic synthesizer so users can drive
   * rolling GPU spectrum waves immediately without uploading a track.
   */
  public startSynth(): void {
    this.stop();
    const ctx = this.ensureContext();
    const master = ctx.createGain();
    master.gain.value = 0.14;
    master.connect(this.analyser!);
    this.analyser!.connect(ctx.destination);
    this.synthMaster = master;
    this.active = true;

    const scale = [110, 146.83, 164.81, 196.0, 220, 261.63, 329.63, 392.0];
    const triggerBeat = () => {
      if (!this.active || !this.ctx || !this.synthMaster) return;
      const now = this.ctx.currentTime;
      const step = this.synthStep++;

      // Warm sub kick every 2 steps
      if (step % 2 === 0) {
        const kick = this.ctx.createOscillator();
        const kGain = this.ctx.createGain();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(125, now);
        kick.frequency.exponentialRampToValueAtTime(42, now + 0.18);
        kGain.gain.setValueAtTime(0.9, now);
        kGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        kick.connect(kGain).connect(this.synthMaster);
        kick.start(now);
        kick.stop(now + 0.3);
      }

      // Harmonic plucked arpeggio voice
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const oGain = this.ctx.createGain();
      osc.type = step % 4 === 0 ? 'sawtooth' : 'triangle';
      const note = scale[(step * 3) % scale.length];
      osc.frequency.setValueAtTime(note, now);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, now);
      filter.frequency.exponentialRampToValueAtTime(280, now + 0.32);
      oGain.gain.setValueAtTime(0.001, now);
      oGain.gain.linearRampToValueAtTime(0.32, now + 0.02);
      oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);

      osc.connect(filter).connect(oGain).connect(this.synthMaster);
      osc.start(now);
      osc.stop(now + 0.38);
    };

    triggerBeat();
    this.synthTimer = window.setInterval(triggerBeat, 260);
  }

  public async startFile(file: File): Promise<void> {
    this.stop();
    const ctx = this.ensureContext();
    const url = URL.createObjectURL(file);
    const el = new Audio(url);
    el.loop = true;
    el.crossOrigin = 'anonymous';
    const source = ctx.createMediaElementSource(el);
    source.connect(this.analyser!);
    this.analyser!.connect(ctx.destination);
    this.audioEl = el;
    this.fileSource = source;
    this.active = true;
    await el.play();
  }

  public async startMic(): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone input is not supported in this browser.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const ctx = this.ensureContext();
    const source = ctx.createMediaStreamSource(stream);
    // Connect only to analyser (not destination) to prevent feedback howl
    source.connect(this.analyser!);
    this.micStream = stream;
    this.micSource = source;
    this.active = true;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getEnergy(): number {
    return this.lastLevel;
  }

  /**
   * Advances the rolling FFT ring buffer by one row and uploads to GPU.
   */
  public update(): Uint8Array {
    if (!this.active || !this.analyser) {
      this.lastLevel = 0;
      return this.freqData;
    }

    this.analyser.getByteFrequencyData(this.freqData);
    this.currentRow = (this.currentRow + 1) % RING_ROWS;
    const rowOffset = this.currentRow * FFT_BINS * 4;

    let sum = 0;
    for (let i = 0; i < FFT_BINS; i++) {
      const val = this.freqData[i] ?? 0;
      sum += val;
      const idx = rowOffset + i * 4;
      this.ringData[idx] = val;
      this.ringData[idx + 1] = val;
      this.ringData[idx + 2] = val;
      this.ringData[idx + 3] = 255;
    }

    this.lastLevel = sum / (FFT_BINS * 255);
    this.texture.needsUpdate = true;
    return this.freqData;
  }

  public getRowNormalized(): number {
    return this.currentRow / RING_ROWS;
  }

  public dispose(): void {
    this.stop();
    this.texture.dispose();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
