import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDepthDevice, pickDepthDevice } from './depthDevice';

test('pickDepthDevice falls back to wasm q8 when navigator.gpu is absent', async () => {
  const result = await pickDepthDevice({});
  assert.deepEqual(result, { device: 'wasm', dtype: 'q8' });
  assert.equal(formatDepthDevice(result), 'WASM q8');
});

test('pickDepthDevice falls back to wasm q8 when requestAdapter returns null', async () => {
  const result = await pickDepthDevice({
    gpu: {
      requestAdapter: async () => null,
    },
  });
  assert.deepEqual(result, { device: 'wasm', dtype: 'q8' });
});

test('pickDepthDevice falls back to wasm q8 when requestAdapter rejects', async () => {
  const result = await pickDepthDevice({
    gpu: {
      requestAdapter: async () => {
        throw new Error('WebGPU blocked');
      },
    },
  });
  assert.deepEqual(result, { device: 'wasm', dtype: 'q8' });
});

test('pickDepthDevice selects webgpu fp16 when shader-f16 is supported', async () => {
  const result = await pickDepthDevice({
    gpu: {
      requestAdapter: async () => ({
        features: { has: (name: string) => name === 'shader-f16' },
      }),
    },
  });
  assert.deepEqual(result, { device: 'webgpu', dtype: 'fp16' });
  assert.equal(formatDepthDevice(result), 'WebGPU fp16');
});

test('pickDepthDevice selects webgpu fp32 when shader-f16 is unavailable', async () => {
  const result = await pickDepthDevice({
    gpu: {
      requestAdapter: async () => ({
        features: { has: () => false },
      }),
    },
  });
  assert.deepEqual(result, { device: 'webgpu', dtype: 'fp32' });
  assert.equal(formatDepthDevice(result), 'WebGPU fp32');
});
