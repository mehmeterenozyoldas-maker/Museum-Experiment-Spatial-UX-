import type { DepthEngineMode } from '../types/studio';
import { formatDepthDevice, pickDepthDevice, type DepthDeviceConfig } from './depthDevice';

export const WEBCAM_COLS = 160;
export const WEBCAM_ROWS = 120;
export const WEBCAM_COUNT = WEBCAM_COLS * WEBCAM_ROWS;

type DepthEstimatorFn = (
  input: HTMLCanvasElement,
) => Promise<{
  depth: {
    data: Float32Array | Uint8Array | Uint8ClampedArray;
    width: number;
    height: number;
  };
}>;

/**
 * Captures live webcam video into an offscreen canvas and extracts a
 * luma + edge-assisted or Depth Anything V2 neural depth point cloud buffer.
 */
export class WebcamDepthCapture {
  private video: HTMLVideoElement | null = null;
  private stream: MediaStream | null = null;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private lumaBuf = new Float32Array(WEBCAM_COUNT);
  private neuralDepthBuf: Float32Array | null = null;
  private depthEstimator: DepthEstimatorFn | null = null;
  private estimatorLoading = false;
  private estimatorBusy = false;
  private lastInferMs = 0;
  public active = false;
  public deviceLabel: string | null = null;
  public modelStatus: 'idle' | 'loading' | 'ready' | 'error' = 'idle';
  public modelError: string | null = null;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = WEBCAM_COLS;
    this.canvas.height = WEBCAM_ROWS;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Could not create offscreen 2D canvas for depth capture.');
    }
    this.ctx = ctx;
  }

  public async start(): Promise<void> {
    if (this.active) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Webcam access is not available in this browser.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 320 },
        height: { ideal: 240 },
        facingMode: 'user',
      },
      audio: false,
    });
    const video = document.createElement('video');
    video.srcObject = stream;
    video.playsInline = true;
    video.muted = true;
    await video.play();
    this.stream = stream;
    this.video = video;
    this.active = true;
  }

  public async ensureDepthModel(
    onStatus?: (info: { status: 'loading' | 'ready' | 'error'; backend?: string; error?: string }) => void,
  ): Promise<DepthDeviceConfig> {
    const config = await pickDepthDevice();
    const backend = formatDepthDevice(config);
    this.deviceLabel = backend;

    if (this.depthEstimator) {
      this.modelStatus = 'ready';
      onStatus?.({ status: 'ready', backend });
      return config;
    }
    if (this.estimatorLoading) {
      return config;
    }

    this.estimatorLoading = true;
    this.modelStatus = 'loading';
    this.modelError = null;
    onStatus?.({ status: 'loading', backend });

    try {
      const transformers = await import('@huggingface/transformers');
      const estimator = await transformers.pipeline(
        'depth-estimation',
        'onnx-community/depth-anything-v2-small',
        {
          device: config.device,
          dtype: config.dtype,
        },
      );
      this.depthEstimator = estimator as unknown as DepthEstimatorFn;
      this.modelStatus = 'ready';
      onStatus?.({ status: 'ready', backend });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load Depth Anything V2 model.';
      this.modelStatus = 'error';
      this.modelError = msg;
      onStatus?.({ status: 'error', backend, error: msg });
    } finally {
      this.estimatorLoading = false;
    }

    return config;
  }

  private scheduleNeuralInference(): void {
    const now = performance.now();
    if (
      !this.depthEstimator ||
      this.estimatorBusy ||
      now - this.lastInferMs < 240
    ) {
      return;
    }
    this.estimatorBusy = true;
    this.lastInferMs = now;

    this.depthEstimator(this.canvas)
      .then((out) => {
        const { data, width, height } = out.depth;
        if (!this.neuralDepthBuf) {
          this.neuralDepthBuf = new Float32Array(WEBCAM_COUNT);
        }
        let minV = Infinity;
        let maxV = -Infinity;
        for (let i = 0; i < data.length; i++) {
          const v = data[i];
          if (v < minV) minV = v;
          if (v > maxV) maxV = v;
        }
        const invSpan = 1 / Math.max(maxV - minV, 1e-5);
        for (let y = 0; y < WEBCAM_ROWS; y++) {
          const sy = Math.min(height - 1, Math.floor((y / WEBCAM_ROWS) * height));
          for (let x = 0; x < WEBCAM_COLS; x++) {
            const sx = Math.min(width - 1, Math.floor((x / WEBCAM_COLS) * width));
            const raw = data[sy * width + sx];
            this.neuralDepthBuf[y * WEBCAM_COLS + x] = (raw - minV) * invSpan;
          }
        }
      })
      .catch(() => {
        // Keep last valid depth map on transient inference hiccup
      })
      .finally(() => {
        this.estimatorBusy = false;
      });
  }

  public stop(): void {
    this.active = false;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.video) {
      this.video.srcObject = null;
      this.video = null;
    }
  }

  /**
   * Samples the latest video frame into positions, colors, and normals arrays
   * of length `targetCount * 3`.
   */
  public sampleFrame(
    positions: Float32Array,
    colors: Float32Array,
    normals: Float32Array,
    relief: number,
    edgeWeight: number,
    invert: boolean,
    mirror: boolean,
    engine: DepthEngineMode = 'luma',
  ): boolean {
    if (!this.active || !this.video || this.video.readyState < 2) {
      return false;
    }

    this.ctx.drawImage(this.video, 0, 0, WEBCAM_COLS, WEBCAM_ROWS);
    const img = this.ctx.getImageData(0, 0, WEBCAM_COLS, WEBCAM_ROWS).data;

    if (engine === 'depth-anything') {
      this.scheduleNeuralInference();
    }

    const useNeural = engine === 'depth-anything' && this.neuralDepthBuf !== null;

    // Pass 1: luminance or neural depth buffer
    for (let i = 0; i < WEBCAM_COUNT; i++) {
      let d: number;
      if (useNeural && this.neuralDepthBuf) {
        d = this.neuralDepthBuf[i];
      } else {
        const p4 = i * 4;
        d = (0.299 * img[p4] + 0.587 * img[p4 + 1] + 0.114 * img[p4 + 2]) / 255;
      }
      this.lumaBuf[i] = invert ? 1 - d : d;
    }

    // Pass 2: relief + Sobel edge weighting + pseudo-normal estimation
    const maxPts = Math.min(WEBCAM_COUNT, Math.floor(positions.length / 3));
    const scaleX = 3.8 / WEBCAM_COLS;
    const scaleY = 2.85 / WEBCAM_ROWS;

    for (let y = 0; y < WEBCAM_ROWS; y++) {
      for (let x = 0; x < WEBCAM_COLS; x++) {
        const idx = y * WEBCAM_COLS + x;
        if (idx >= maxPts) return true;

        const mx = mirror ? WEBCAM_COLS - 1 - x : x;
        const srcIdx = y * WEBCAM_COLS + mx;
        const p4 = srcIdx * 4;

        const lC = this.lumaBuf[srcIdx];
        const lL = this.lumaBuf[y * WEBCAM_COLS + Math.max(0, mx - 1)];
        const lR = this.lumaBuf[y * WEBCAM_COLS + Math.min(WEBCAM_COLS - 1, mx + 1)];
        const lU = this.lumaBuf[Math.max(0, y - 1) * WEBCAM_COLS + mx];
        const lD = this.lumaBuf[Math.min(WEBCAM_ROWS - 1, y + 1) * WEBCAM_COLS + mx];

        const dx = lR - lL;
        const dy = lD - lU;
        const edge = Math.min(1, Math.hypot(dx, dy) * 2.5);
        const depth = useNeural
          ? (lC - 0.5) * relief
          : (lC * (1 - edgeWeight * 0.4) + edge * edgeWeight * 0.6 - 0.5) * relief;

        const i3 = idx * 3;
        positions[i3] = (x - WEBCAM_COLS * 0.5) * scaleX;
        positions[i3 + 1] = (WEBCAM_ROWS * 0.5 - y) * scaleY;
        positions[i3 + 2] = depth;

        colors[i3] = img[p4] / 255;
        colors[i3 + 1] = img[p4 + 1] / 255;
        colors[i3 + 2] = img[p4 + 2] / 255;

        const nx = -dx * relief * 1.6;
        const ny = dy * relief * 1.6;
        const nz = 1;
        const len = Math.hypot(nx, ny, nz) || 1;
        normals[i3] = nx / len;
        normals[i3 + 1] = ny / len;
        normals[i3 + 2] = nz / len;
      }
    }

    return true;
  }

  public dispose(): void {
    this.stop();
  }
}
