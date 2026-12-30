export type SortMode = 'original' | 'x' | 'y' | 'z' | 'radial' | 'morton';

export type ImpostorMode = 'sphere' | 'capsule' | 'disc';

export type ShadingMode = 'pbr' | 'matcap' | 'normal' | 'elevation';

export type ColorGradePreset = 'neutral' | 'warm-film' | 'mineral' | 'noir';

export type CloudPresetId = 'nautilus' | 'pavilion' | 'torus-knot' | 'canyon' | 'helix';

export type DockTab = 'cloud' | 'shading' | 'crop' | 'audio' | 'post' | 'camera' | 'webcam';

export type AudioSourceMode = 'off' | 'synth' | 'file' | 'mic';

export interface PointCloudData {
  name: string;
  count: number;
  positions: Float32Array;
  colors: Float32Array;
  normals: Float32Array;
  sourceFile?: string;
}

export interface CropBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface CameraKeyframe {
  id: string;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export type DepthEngineMode = 'luma' | 'depth-anything';

export interface StudioParams {
  // Cloud & Morph
  cloudAPreset: CloudPresetId | 'custom';
  cloudBPreset: CloudPresetId | 'custom';
  cloudAName: string;
  cloudBName: string;
  density: number;
  sortMode: SortMode;
  morph: number;
  autoMorph: boolean;
  morphTurbulence: number;

  // Impostor Geometry & Shading
  impostorMode: ImpostorMode;
  shadingMode: ShadingMode;
  pointSize: number;
  furLength: number;
  roughness: number;
  metallic: number;
  noiseAmp: number;
  noiseFreq: number;
  noiseSpeed: number;
  rippleAmp: number;
  rippleFreq: number;
  animateEffects: boolean;
  useDepthWrite: boolean;

  // GPU Bounding-Box Crop
  crop: CropBounds;
  showCropBox: boolean;

  // Audio Reactive
  audioMode: AudioSourceMode;
  audioGain: number;
  audioWaveSpeed: number;
  audioScaleBoost: number;

  // Post-Processing
  bloomEnabled: boolean;
  bloomStrength: number;
  bloomRadius: number;
  bloomThreshold: number;
  dofEnabled: boolean;
  dofFocus: number;
  dofAperture: number;
  vignette: number;
  colorGrade: ColorGradePreset;

  // Camera Spline
  splinePlaying: boolean;
  splineLoop: boolean;
  splineSpeed: number;
  showSplinePath: boolean;

  // Webcam Luma-to-Depth & Depth Anything V2
  webcamActive: boolean;
  depthEngine: DepthEngineMode;
  webcamRelief: number;
  webcamEdgeWeight: number;
  webcamInvert: boolean;
  webcamMirror: boolean;
}

export const DEFAULT_CROP: CropBounds = {
  minX: -1,
  maxX: 1,
  minY: -1,
  maxY: 1,
  minZ: -1,
  maxZ: 1,
};

export const DEFAULT_STUDIO_PARAMS: StudioParams = {
  cloudAPreset: 'nautilus',
  cloudBPreset: 'pavilion',
  cloudAName: 'Nautilus Shell',
  cloudBName: 'Vaulted Pavilion',
  density: 32000,
  sortMode: 'morton',
  morph: 0,
  autoMorph: false,
  morphTurbulence: 0.55,

  impostorMode: 'sphere',
  shadingMode: 'pbr',
  pointSize: 1.0,
  furLength: 2.6,
  roughness: 0.42,
  metallic: 0.15,
  noiseAmp: 0.08,
  noiseFreq: 1.4,
  noiseSpeed: 0.55,
  rippleAmp: 0.04,
  rippleFreq: 4.5,
  animateEffects: true,
  useDepthWrite: true,

  crop: { ...DEFAULT_CROP },
  showCropBox: false,

  audioMode: 'off',
  audioGain: 1.2,
  audioWaveSpeed: 1.0,
  audioScaleBoost: 0.9,

  bloomEnabled: true,
  bloomStrength: 0.28,
  bloomRadius: 0.42,
  bloomThreshold: 0.72,
  dofEnabled: false,
  dofFocus: 6.2,
  dofAperture: 0.0025,
  vignette: 0.35,
  colorGrade: 'neutral',

  splinePlaying: false,
  splineLoop: true,
  splineSpeed: 0.09,
  showSplinePath: false,

  webcamActive: false,
  depthEngine: 'luma',
  webcamRelief: 1.8,
  webcamEdgeWeight: 0.45,
  webcamInvert: false,
  webcamMirror: true,
};

export const CLOUD_PRESETS: Array<{
  id: CloudPresetId;
  label: string;
  subtitle: string;
}> = [
  { id: 'nautilus', label: 'Nautilus Shell', subtitle: 'Logarithmic ribbed spiral' },
  { id: 'pavilion', label: 'Vaulted Pavilion', subtitle: 'Ribbed dome & colonnade' },
  { id: 'torus-knot', label: 'Torus Sculpture', subtitle: 'Braided parametric ribbon' },
  { id: 'canyon', label: 'Strata Canyon', subtitle: 'Ridged geological terrain' },
  { id: 'helix', label: 'Orbital Helix', subtitle: 'Double spiral lattice' },
];
