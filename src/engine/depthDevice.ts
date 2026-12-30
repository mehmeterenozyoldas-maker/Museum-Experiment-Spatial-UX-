export type DepthDeviceConfig =
  | { device: 'wasm'; dtype: 'q8' }
  | { device: 'webgpu'; dtype: 'fp16' | 'fp32' };

interface MinimalGpuAdapter {
  features: {
    has(name: string): boolean;
  };
}

interface MinimalNavigatorGpu {
  gpu?: {
    requestAdapter: () => Promise<MinimalGpuAdapter | null>;
  };
}

/**
 * Safely probes WebGPU availability and shader-f16 support before initializing
 * @huggingface/transformers Depth Anything V2, falling back to WASM q8 when
 * WebGPU is missing, disabled, or fails to yield an adapter.
 */
export async function pickDepthDevice(
  nav: MinimalNavigatorGpu = typeof navigator !== 'undefined'
    ? (navigator as unknown as MinimalNavigatorGpu)
    : {},
): Promise<DepthDeviceConfig> {
  if (!('gpu' in nav) || !nav.gpu) {
    return { device: 'wasm' as const, dtype: 'q8' as const };
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return { device: 'wasm' as const, dtype: 'q8' as const };
    }
    const hasFp16 = adapter.features.has('shader-f16');
    return {
      device: 'webgpu' as const,
      dtype: (hasFp16 ? 'fp16' : 'fp32') as 'fp16' | 'fp32',
    };
  } catch {
    return { device: 'wasm' as const, dtype: 'q8' as const };
  }
}

export function formatDepthDevice(config: DepthDeviceConfig): string {
  return config.device === 'webgpu'
    ? `WebGPU ${config.dtype}`
    : `WASM ${config.dtype}`;
}
