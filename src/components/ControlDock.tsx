import {
  Camera,
  ChevronDown,
  ChevronUp,
  Crop,
  Layers,
  Mic,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { StudioSlider } from './StudioSlider';
import { SpectrumVisualizer } from './SpectrumVisualizer';
import {
  CLOUD_PRESETS,
  type AudioSourceMode,
  type CameraKeyframe,
  type CloudPresetId,
  type ColorGradePreset,
  type DepthEngineMode,
  type DockTab,
  type ImpostorMode,
  type ShadingMode,
  type SortMode,
  type StudioParams,
} from '../types/studio';
import { formatVec3 } from '../utils/splineMath';

interface ControlDockProps {
  activeTab: DockTab;
  onTabChange: (tab: DockTab) => void;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  params: StudioParams;
  onUpdate: <K extends keyof StudioParams>(key: K, value: StudioParams[K]) => void;
  onUpdateCrop: (patch: Partial<StudioParams['crop']>) => void;
  onResetCrop: () => void;
  onSelectCloudPreset: (slot: 'A' | 'B', preset: CloudPresetId) => void;
  onTriggerUpload: (target: 'A' | 'B') => void;
  onTriggerAudioUpload: () => void;
  onSetAudioMode: (mode: AudioSourceMode) => void;
  audioError: string | null;
  getSpectrum: () => Uint8Array | null;
  keyframes: CameraKeyframe[];
  onAddKeyframe: () => void;
  onDeleteKeyframe: (id: string) => void;
  onJumpKeyframe: (kf: CameraKeyframe) => void;
  onClearKeyframes: () => void;
  onResetKeyframes: () => void;
  onToggleWebcam: () => void;
  webcamError: string | null;
  depthModelStatus: 'idle' | 'loading' | 'ready' | 'error';
  depthBackend: string | null;
  depthModelError: string | null;
  onSelectDepthEngine: (mode: DepthEngineMode) => void;
  onLoadDepthModel: () => void;
}

const DOCK_TABS: Array<{ id: DockTab; label: string; icon: typeof Layers }> = [
  { id: 'cloud', label: 'Cloud', icon: Layers },
  { id: 'shading', label: 'Shading', icon: SlidersHorizontal },
  { id: 'crop', label: 'Crop', icon: Crop },
  { id: 'audio', label: 'Audio', icon: Volume2 },
  { id: 'post', label: 'Post', icon: Sparkles },
  { id: 'camera', label: 'Camera', icon: Camera },
  { id: 'webcam', label: 'Depth Cam', icon: Video },
];

const SORT_OPTIONS: Array<{ id: SortMode; label: string }> = [
  { id: 'morton', label: 'Morton 3D' },
  { id: 'radial', label: 'Radial' },
  { id: 'x', label: 'X Axis' },
  { id: 'y', label: 'Y Axis' },
  { id: 'z', label: 'Z Axis' },
  { id: 'original', label: 'Original' },
];

const DENSITY_OPTIONS = [16000, 32000, 64000, 128000];

const IMPOSTOR_OPTIONS: Array<{ id: ImpostorMode; label: string }> = [
  { id: 'sphere', label: 'Spheres' },
  { id: 'capsule', label: 'Capsules (Fur)' },
  { id: 'disc', label: 'Flat Discs' },
];

const SHADING_OPTIONS: Array<{ id: ShadingMode; label: string }> = [
  { id: 'pbr', label: 'Studio PBR' },
  { id: 'matcap', label: 'MatCap' },
  { id: 'normal', label: 'Normals' },
  { id: 'elevation', label: 'Elevation' },
];

const GRADE_OPTIONS: Array<{ id: ColorGradePreset; label: string }> = [
  { id: 'neutral', label: 'Neutral' },
  { id: 'warm-film', label: 'Warm Film' },
  { id: 'mineral', label: 'Mineral' },
  { id: 'noir', label: 'Noir' },
];

function SegmentedButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#e08a47] ${
        active
          ? 'bg-[#e08a47] text-[#111318]'
          : 'bg-white/[0.06] text-[#c7cfdb] hover:bg-white/[0.12] hover:text-white'
      }`}
    >
      {children}
    </button>
  );
}

export function ControlDock({
  activeTab,
  onTabChange,
  collapsed,
  onToggleCollapsed,
  params,
  onUpdate,
  onUpdateCrop,
  onResetCrop,
  onSelectCloudPreset,
  onTriggerUpload,
  onTriggerAudioUpload,
  onSetAudioMode,
  audioError,
  getSpectrum,
  keyframes,
  onAddKeyframe,
  onDeleteKeyframe,
  onJumpKeyframe,
  onClearKeyframes,
  onResetKeyframes,
  onToggleWebcam,
  webcamError,
  depthModelStatus,
  depthBackend,
  depthModelError,
  onSelectDepthEngine,
  onLoadDepthModel,
}: ControlDockProps) {
  return (
    <aside
      data-testid="control-dock"
      data-collapsed={collapsed ? 'true' : 'false'}
      aria-label="Studio controls"
      className={`fixed bottom-4 left-1/2 -translate-x-1/2 w-[min(980px,95vw)] z-20 transition-transform duration-200 ease-out ${
        collapsed ? 'translate-y-[calc(100%-18px)]' : 'translate-y-0'
      }`}
    >
      {/* Centered collapse/expand handle attached to top edge of dock */}
      <div className="flex justify-center">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-expanded={!collapsed}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-t-lg bg-[#0e1116]/92 border border-b-0 border-white/12 text-[11px] font-medium text-[#c7cfdb] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
        >
          {collapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          <span>{collapsed ? 'Show Controls' : 'Hide Controls'}</span>
        </button>
      </div>

      {/* Main dock shell — solid translucent surface without backdrop-filter for WebGL stability */}
      <div className="rounded-xl rounded-t-xl bg-[#0e1116]/92 border border-white/12 shadow-[0_18px_48px_rgba(0,0,0,0.55)] overflow-hidden">
        {/* Horizontal tab bar */}
        <div
          role="tablist"
          aria-label="Control categories"
          className="flex items-center gap-1 px-2.5 pt-2 pb-1.5 border-b border-white/[0.08] overflow-x-auto no-scrollbar"
        >
          {DOCK_TABS.map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={isSelected}
                onClick={() => {
                  if (collapsed) onToggleCollapsed();
                  onTabChange(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#e08a47] ${
                  isSelected
                    ? 'bg-white/[0.11] text-white'
                    : 'text-[#9aa4b4] hover:text-[#edf0f5] hover:bg-white/[0.05]'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${isSelected ? 'text-[#e08a47]' : ''}`} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Tab content body */}
        <div className="px-4 py-3 min-h-[104px]">
          {activeTab === 'cloud' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              {/* Cloud A & B pickers */}
              <div className="md:col-span-5 grid grid-cols-2 gap-3">
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#9aa4b4]">
                    <label htmlFor="cloud-a-select">Cloud A</label>
                    <button
                      type="button"
                      onClick={() => onTriggerUpload('A')}
                      aria-label="Load file into Cloud A"
                      className="inline-flex items-center gap-1 text-[#e08a47] hover:text-[#f0a261] cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Load</span>
                    </button>
                  </div>
                  <select
                    id="cloud-a-select"
                    value={params.cloudAPreset}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val !== 'custom') onSelectCloudPreset('A', val as CloudPresetId);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-md bg-white/[0.06] border border-white/10 text-xs text-white focus:outline-none focus:border-[#e08a47]"
                  >
                    {CLOUD_PRESETS.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#141820] text-white">
                        {p.label}
                      </option>
                    ))}
                    {params.cloudAPreset === 'custom' && (
                      <option value="custom" className="bg-[#141820] text-white">
                        {params.cloudAName}
                      </option>
                    )}
                  </select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#9aa4b4]">
                    <label htmlFor="cloud-b-select">Cloud B</label>
                    <button
                      type="button"
                      onClick={() => onTriggerUpload('B')}
                      aria-label="Load file into Cloud B"
                      className="inline-flex items-center gap-1 text-[#e08a47] hover:text-[#f0a261] cursor-pointer whitespace-nowrap"
                    >
                      <Upload className="w-3 h-3" />
                      <span>Load</span>
                    </button>
                  </div>
                  <select
                    id="cloud-b-select"
                    value={params.cloudBPreset}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val !== 'custom') onSelectCloudPreset('B', val as CloudPresetId);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-md bg-white/[0.06] border border-white/10 text-xs text-white focus:outline-none focus:border-[#e08a47]"
                  >
                    {CLOUD_PRESETS.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#141820] text-white">
                        {p.label}
                      </option>
                    ))}
                    {params.cloudBPreset === 'custom' && (
                      <option value="custom" className="bg-[#141820] text-white">
                        {params.cloudBName}
                      </option>
                    )}
                  </select>
                </div>
              </div>

              {/* Morph Controls */}
              <div className="md:col-span-3 flex flex-col gap-2">
                <StudioSlider
                  label="Morph A → B"
                  value={params.morph}
                  min={0}
                  max={1}
                  step={0.01}
                  format={(v) => `${Math.round(v * 100)}%`}
                  onChange={(v) => {
                    onUpdate('autoMorph', false);
                    onUpdate('morph', v);
                  }}
                />
                <div className="flex items-center gap-2">
                  <SegmentedButton
                    active={params.autoMorph}
                    onClick={() => onUpdate('autoMorph', !params.autoMorph)}
                  >
                    {params.autoMorph ? 'Auto-Morph On' : 'Auto-Morph'}
                  </SegmentedButton>
                  <div className="flex-1 min-w-0">
                    <StudioSlider
                      label="Curl"
                      value={params.morphTurbulence}
                      min={0}
                      max={1.5}
                      step={0.05}
                      onChange={(v) => onUpdate('morphTurbulence', v)}
                    />
                  </div>
                </div>
              </div>

              {/* Spatial Sort & Density */}
              <div className="md:col-span-4 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#9aa4b4]">
                  <span>Spatial Sort</span>
                  <div className="flex items-center gap-1">
                    {DENSITY_OPTIONS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => onUpdate('density', d)}
                        aria-pressed={params.density === d}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums cursor-pointer ${
                          params.density === d
                            ? 'bg-white/20 text-white'
                            : 'text-[#9aa4b4] hover:text-white'
                        }`}
                      >
                        {d / 1000}k
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  {SORT_OPTIONS.map((opt) => (
                    <SegmentedButton
                      key={opt.id}
                      active={params.sortMode === opt.id}
                      onClick={() => onUpdate('sortMode', opt.id)}
                    >
                      {opt.label}
                    </SegmentedButton>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'shading' && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <span className="text-[11px] text-[#9aa4b4] shrink-0">Geometry</span>
                    {IMPOSTOR_OPTIONS.map((opt) => (
                      <SegmentedButton
                        key={opt.id}
                        active={params.impostorMode === opt.id}
                        onClick={() => onUpdate('impostorMode', opt.id)}
                      >
                        {opt.label}
                      </SegmentedButton>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5 flex-nowrap">
                    <span className="text-[11px] text-[#9aa4b4] shrink-0">Surface</span>
                    {SHADING_OPTIONS.map((opt) => (
                      <SegmentedButton
                        key={opt.id}
                        active={params.shadingMode === opt.id}
                        onClick={() => onUpdate('shadingMode', opt.id)}
                      >
                        {opt.label}
                      </SegmentedButton>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <SegmentedButton
                    active={params.animateEffects}
                    onClick={() => onUpdate('animateEffects', !params.animateEffects)}
                  >
                    {params.animateEffects ? 'Motion: On' : 'Motion: Paused'}
                  </SegmentedButton>
                  <SegmentedButton
                    active={params.useDepthWrite}
                    onClick={() => onUpdate('useDepthWrite', !params.useDepthWrite)}
                  >
                    {params.useDepthWrite ? 'Exact Depth: On' : 'Exact Depth: Off'}
                  </SegmentedButton>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1.5">
                <StudioSlider
                  label="Point Size"
                  value={params.pointSize}
                  min={0.35}
                  max={2.4}
                  step={0.05}
                  onChange={(v) => onUpdate('pointSize', v)}
                />
                <StudioSlider
                  label="Fur Length"
                  value={params.furLength}
                  min={1.0}
                  max={6.0}
                  step={0.1}
                  disabled={params.impostorMode !== 'capsule'}
                  onChange={(v) => onUpdate('furLength', v)}
                />
                <StudioSlider
                  label="Roughness"
                  value={params.roughness}
                  min={0}
                  max={1}
                  step={0.02}
                  disabled={params.impostorMode === 'disc' || params.shadingMode !== 'pbr'}
                  onChange={(v) => onUpdate('roughness', v)}
                />
                <StudioSlider
                  label="Metallic"
                  value={params.metallic}
                  min={0}
                  max={1}
                  step={0.02}
                  disabled={params.impostorMode === 'disc' || params.shadingMode !== 'pbr'}
                  onChange={(v) => onUpdate('metallic', v)}
                />
                <StudioSlider
                  label="Noise Amp"
                  value={params.noiseAmp}
                  min={0}
                  max={0.65}
                  step={0.01}
                  onChange={(v) => onUpdate('noiseAmp', v)}
                />
                <StudioSlider
                  label="Noise Freq"
                  value={params.noiseFreq}
                  min={0.3}
                  max={4.0}
                  step={0.1}
                  onChange={(v) => onUpdate('noiseFreq', v)}
                />
                <StudioSlider
                  label="Ripple Amp"
                  value={params.rippleAmp}
                  min={0}
                  max={0.35}
                  step={0.01}
                  onChange={(v) => onUpdate('rippleAmp', v)}
                />
                <StudioSlider
                  label="Ripple Freq"
                  value={params.rippleFreq}
                  min={1.0}
                  max={12.0}
                  step={0.25}
                  onChange={(v) => onUpdate('rippleFreq', v)}
                />
              </div>
            </div>
          )}

          {activeTab === 'crop' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-10 grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-2">
                <StudioSlider
                  label="Min X"
                  value={params.crop.minX}
                  min={-1}
                  max={0.96}
                  step={0.02}
                  onChange={(v) => onUpdateCrop({ minX: v })}
                />
                <StudioSlider
                  label="Min Y"
                  value={params.crop.minY}
                  min={-1}
                  max={0.96}
                  step={0.02}
                  onChange={(v) => onUpdateCrop({ minY: v })}
                />
                <StudioSlider
                  label="Min Z"
                  value={params.crop.minZ}
                  min={-1}
                  max={0.96}
                  step={0.02}
                  onChange={(v) => onUpdateCrop({ minZ: v })}
                />
                <StudioSlider
                  label="Max X"
                  value={params.crop.maxX}
                  min={-0.96}
                  max={1}
                  step={0.02}
                  onChange={(v) => onUpdateCrop({ maxX: v })}
                />
                <StudioSlider
                  label="Max Y"
                  value={params.crop.maxY}
                  min={-0.96}
                  max={1}
                  step={0.02}
                  onChange={(v) => onUpdateCrop({ maxY: v })}
                />
                <StudioSlider
                  label="Max Z"
                  value={params.crop.maxZ}
                  min={-0.96}
                  max={1}
                  step={0.02}
                  onChange={(v) => onUpdateCrop({ maxZ: v })}
                />
              </div>
              <div className="md:col-span-2 flex flex-row md:flex-col gap-1.5">
                <SegmentedButton
                  active={params.showCropBox}
                  onClick={() => onUpdate('showCropBox', !params.showCropBox)}
                >
                  {params.showCropBox ? 'Hide Box' : 'Show Box'}
                </SegmentedButton>
                <button
                  type="button"
                  onClick={onResetCrop}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-medium text-[#edf0f5] cursor-pointer whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset Bounds</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'audio' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-4 flex flex-col gap-2">
                <div className="flex flex-wrap gap-1.5">
                  <SegmentedButton
                    active={params.audioMode === 'synth'}
                    onClick={() => onSetAudioMode(params.audioMode === 'synth' ? 'off' : 'synth')}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Play className="w-3 h-3" />
                      Pulse Synth
                    </span>
                  </SegmentedButton>
                  <SegmentedButton
                    active={params.audioMode === 'file'}
                    onClick={onTriggerAudioUpload}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Upload className="w-3 h-3" />
                      Audio File
                    </span>
                  </SegmentedButton>
                  <SegmentedButton
                    active={params.audioMode === 'mic'}
                    onClick={() => onSetAudioMode(params.audioMode === 'mic' ? 'off' : 'mic')}
                  >
                    <span className="inline-flex items-center gap-1">
                      <Mic className="w-3 h-3" />
                      Mic
                    </span>
                  </SegmentedButton>
                  {params.audioMode !== 'off' && (
                    <button
                      type="button"
                      onClick={() => onSetAudioMode('off')}
                      aria-label="Stop audio reactivity"
                      className="px-2 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#c7cfdb] cursor-pointer"
                    >
                      <VolumeX className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {audioError && (
                  <p role="alert" className="text-[11px] text-[#f49d6e]">
                    {audioError}
                  </p>
                )}
              </div>

              <div className="md:col-span-5 grid grid-cols-3 gap-3">
                <StudioSlider
                  label="Gain"
                  value={params.audioGain}
                  min={0.1}
                  max={3.0}
                  step={0.05}
                  onChange={(v) => onUpdate('audioGain', v)}
                />
                <StudioSlider
                  label="Wave Speed"
                  value={params.audioWaveSpeed}
                  min={0.2}
                  max={3.0}
                  step={0.1}
                  onChange={(v) => onUpdate('audioWaveSpeed', v)}
                />
                <StudioSlider
                  label="Scale Boost"
                  value={params.audioScaleBoost}
                  min={0}
                  max={2.0}
                  step={0.05}
                  onChange={(v) => onUpdate('audioScaleBoost', v)}
                />
              </div>

              <div className="md:col-span-3">
                <SpectrumVisualizer
                  active={params.audioMode !== 'off'}
                  getSpectrum={getSpectrum}
                />
              </div>
            </div>
          )}

          {activeTab === 'post' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1.5">
                <StudioSlider
                  label="Bloom"
                  value={params.bloomStrength}
                  min={0}
                  max={1.2}
                  step={0.02}
                  disabled={!params.bloomEnabled}
                  onChange={(v) => onUpdate('bloomStrength', v)}
                />
                <StudioSlider
                  label="Bloom Radius"
                  value={params.bloomRadius}
                  min={0}
                  max={1.0}
                  step={0.02}
                  disabled={!params.bloomEnabled}
                  onChange={(v) => onUpdate('bloomRadius', v)}
                />
                <StudioSlider
                  label="DoF Focus"
                  value={params.dofFocus}
                  min={2.0}
                  max={12.0}
                  step={0.1}
                  disabled={!params.dofEnabled}
                  onChange={(v) => onUpdate('dofFocus', v)}
                />
                <StudioSlider
                  label="Vignette"
                  value={params.vignette}
                  min={0}
                  max={1.0}
                  step={0.02}
                  onChange={(v) => onUpdate('vignette', v)}
                />
                <div className="col-span-2 flex items-center gap-1.5 pt-1">
                  <SegmentedButton
                    active={params.bloomEnabled}
                    onClick={() => onUpdate('bloomEnabled', !params.bloomEnabled)}
                  >
                    {params.bloomEnabled ? 'Glow On' : 'Glow Off'}
                  </SegmentedButton>
                  <SegmentedButton
                    active={params.dofEnabled}
                    onClick={() => onUpdate('dofEnabled', !params.dofEnabled)}
                  >
                    {params.dofEnabled ? 'Bokeh DoF On' : 'Bokeh DoF Off'}
                  </SegmentedButton>
                </div>
                <div className="col-span-2">
                  <StudioSlider
                    label="Aperture"
                    value={params.dofAperture}
                    min={0.0005}
                    max={0.01}
                    step={0.0005}
                    format={(v) => (v * 1000).toFixed(1)}
                    disabled={!params.dofEnabled}
                    onChange={(v) => onUpdate('dofAperture', v)}
                  />
                </div>
              </div>

              <div className="md:col-span-4 flex flex-col gap-1.5">
                <span className="text-[11px] text-[#9aa4b4]">Color Grade</span>
                <div className="flex flex-wrap gap-1.5">
                  {GRADE_OPTIONS.map((g) => (
                    <SegmentedButton
                      key={g.id}
                      active={params.colorGrade === g.id}
                      onClick={() => onUpdate('colorGrade', g.id)}
                    >
                      {g.label}
                    </SegmentedButton>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'camera' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-5 flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={onAddKeyframe}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#e08a47] hover:bg-[#f0a261] text-[#111318] text-[11px] font-semibold cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Keyframe</span>
                  </button>
                  <SegmentedButton
                    active={params.splinePlaying}
                    onClick={() => onUpdate('splinePlaying', !params.splinePlaying)}
                  >
                    <span className="inline-flex items-center gap-1">
                      {params.splinePlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      {params.splinePlaying ? 'Stop Flight' : 'Fly Spline'}
                    </span>
                  </SegmentedButton>
                  <SegmentedButton
                    active={params.showSplinePath}
                    onClick={() => onUpdate('showSplinePath', !params.showSplinePath)}
                  >
                    {params.showSplinePath ? 'Hide Path' : 'Show Path'}
                  </SegmentedButton>
                </div>
                <div className="grid grid-cols-2 gap-3 items-center">
                  <StudioSlider
                    label="Flight Speed"
                    value={params.splineSpeed}
                    min={0.02}
                    max={0.35}
                    step={0.01}
                    onChange={(v) => onUpdate('splineSpeed', v)}
                  />
                  <div className="flex items-center gap-1.5 pt-2">
                    <SegmentedButton
                      active={params.splineLoop}
                      onClick={() => onUpdate('splineLoop', !params.splineLoop)}
                    >
                      {params.splineLoop ? 'Loop On' : 'Once'}
                    </SegmentedButton>
                    <button
                      type="button"
                      onClick={keyframes.length > 0 ? onClearKeyframes : onResetKeyframes}
                      className="px-2 py-1.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-[#c7cfdb] cursor-pointer whitespace-nowrap"
                    >
                      {keyframes.length > 0 ? 'Clear' : 'Presets'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="md:col-span-7 flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {keyframes.length === 0 ? (
                  <p className="text-xs text-[#8d97a8]">
                    Orbit to an angle and click Add Keyframe to build a smooth camera spline.
                  </p>
                ) : (
                  keyframes.map((kf, idx) => (
                    <div
                      key={kf.id}
                      className="flex items-center gap-2 px-2.5 py-2 rounded-md bg-white/[0.05] border border-white/10 shrink-0"
                    >
                      <button
                        type="button"
                        onClick={() => onJumpKeyframe(kf)}
                        className="text-left cursor-pointer"
                      >
                        <div className="text-[11px] font-medium text-white whitespace-nowrap">
                          {idx + 1}. {kf.label}
                        </div>
                        <div className="text-[10px] font-mono tabular-nums text-[#8d97a8] whitespace-nowrap">
                          {formatVec3(kf.position)}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteKeyframe(kf.id)}
                        aria-label={`Delete keyframe ${kf.label}`}
                        className="p-1 text-[#8d97a8] hover:text-[#f49d6e] cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {activeTab === 'webcam' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-5 flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleWebcam}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                      params.webcamActive
                        ? 'bg-[#d9534f] text-white'
                        : 'bg-[#e08a47] hover:bg-[#f0a261] text-[#111318]'
                    }`}
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>{params.webcamActive ? 'Stop Webcam' : 'Enable Webcam Depth'}</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <SegmentedButton
                      active={params.depthEngine === 'luma'}
                      onClick={() => onSelectDepthEngine('luma')}
                    >
                      Luma + Edge
                    </SegmentedButton>
                    <SegmentedButton
                      active={params.depthEngine === 'depth-anything'}
                      onClick={() => onSelectDepthEngine('depth-anything')}
                    >
                      Depth Anything V2
                    </SegmentedButton>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#9aa4b4] leading-snug">
                  {params.depthEngine === 'luma' ? (
                    <span>Streams live brightness and edge relief into a 19.2k point cloud.</span>
                  ) : (
                    <>
                      {depthBackend && (
                        <span className="font-mono text-[#c7cfdb] whitespace-nowrap">
                          Backend: {depthBackend}
                        </span>
                      )}
                      {depthModelStatus === 'idle' && (
                        <button
                          type="button"
                          onClick={onLoadDepthModel}
                          className="text-[#e08a47] hover:text-[#f0a261] cursor-pointer whitespace-nowrap"
                        >
                          Preload model
                        </button>
                      )}
                      {depthModelStatus === 'loading' && (
                        <span className="text-[#c7cfdb]">Loading model...</span>
                      )}
                      {depthModelStatus === 'ready' && (
                        <span className="text-[#9fd4b1]">Model ready</span>
                      )}
                    </>
                  )}
                </div>

                {depthModelStatus === 'error' && depthModelError && params.depthEngine === 'depth-anything' && (
                  <p role="alert" className="text-[11px] text-[#f49d6e]">
                    {depthModelError}
                  </p>
                )}
                {webcamError && (
                  <p role="alert" className="text-[11px] text-[#f49d6e]">
                    {webcamError}
                  </p>
                )}
              </div>

              <div className="md:col-span-4 grid grid-cols-2 gap-4">
                <StudioSlider
                  label="Depth Relief"
                  value={params.webcamRelief}
                  min={0.4}
                  max={3.5}
                  step={0.1}
                  onChange={(v) => onUpdate('webcamRelief', v)}
                />
                <StudioSlider
                  label="Edge Weight"
                  value={params.webcamEdgeWeight}
                  min={0}
                  max={1}
                  step={0.05}
                  disabled={params.depthEngine === 'depth-anything'}
                  onChange={(v) => onUpdate('webcamEdgeWeight', v)}
                />
              </div>

              <div className="md:col-span-3 flex flex-wrap gap-1.5 justify-start md:justify-end">
                <SegmentedButton
                  active={params.webcamMirror}
                  onClick={() => onUpdate('webcamMirror', !params.webcamMirror)}
                >
                  {params.webcamMirror ? 'Mirror: On' : 'Mirror: Off'}
                </SegmentedButton>
                <SegmentedButton
                  active={params.webcamInvert}
                  onClick={() => onUpdate('webcamInvert', !params.webcamInvert)}
                >
                  {params.webcamInvert ? 'Inverted' : 'Normal Depth'}
                </SegmentedButton>
              </div>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
