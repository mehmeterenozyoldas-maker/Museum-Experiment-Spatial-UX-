import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, RotateCcw, Upload } from 'lucide-react';
import {
  PointCloudCanvas,
  type DepthModelStatusInfo,
  type PointCloudCanvasHandle,
} from './components/PointCloudCanvas';
import { ControlDock } from './components/ControlDock';
import {
  CLOUD_PRESETS,
  DEFAULT_CROP,
  DEFAULT_STUDIO_PARAMS,
  type AudioSourceMode,
  type CameraKeyframe,
  type CloudPresetId,
  type DepthEngineMode,
  type DockTab,
  type PointCloudData,
  type StudioParams,
} from './types/studio';
import { formatDepthDevice, pickDepthDevice } from './engine/depthDevice';
import { ingestPointCloudBuffer } from './utils/pointCloudParser';
import { resamplePointCloud, sanitizeCropBounds, sortPointCloud } from './utils/mortonAndSort';
import { generateProceduralCloud } from './utils/proceduralClouds';
import { DEFAULT_KEYFRAMES } from './utils/splineMath';

export default function App() {
  const canvasRef = useRef<PointCloudCanvasHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetRef = useRef<'A' | 'B'>('A');

  const [params, setParams] = useState<StudioParams>(DEFAULT_STUDIO_PARAMS);
  const [activeTab, setActiveTab] = useState<DockTab>('cloud');
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [keyframes, setKeyframes] = useState<CameraKeyframe[]>(DEFAULT_KEYFRAMES);
  const [fps, setFps] = useState(60);
  const [isDragging, setIsDragging] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'info' | 'error'; text: string } | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [webcamError, setWebcamError] = useState<string | null>(null);
  const [depthModelStatus, setDepthModelStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [depthBackend, setDepthBackend] = useState<string | null>(null);
  const [depthModelError, setDepthModelError] = useState<string | null>(null);

  // Store raw parsed custom clouds separately so re-sorting & resampling never loses precision
  const [rawCloudA, setRawCloudA] = useState<PointCloudData>(() =>
    generateProceduralCloud('nautilus', DEFAULT_STUDIO_PARAMS.density, 'original'),
  );
  const [rawCloudB, setRawCloudB] = useState<PointCloudData>(() =>
    generateProceduralCloud('pavilion', DEFAULT_STUDIO_PARAMS.density, 'original'),
  );

  // Derived GPU-ready Cloud A and Cloud B synchronized by density & spatial sort mode
  const cloudA = useMemo(() => {
    const sized =
      rawCloudA.count === params.density
        ? rawCloudA
        : resamplePointCloud(rawCloudA, params.density);
    return sortPointCloud(sized, params.sortMode);
  }, [rawCloudA, params.density, params.sortMode]);

  const cloudB = useMemo(() => {
    const sized =
      rawCloudB.count === params.density
        ? rawCloudB
        : resamplePointCloud(rawCloudB, params.density);
    return sortPointCloud(sized, params.sortMode);
  }, [rawCloudB, params.density, params.sortMode]);

  const showNotice = useCallback((kind: 'info' | 'error', text: string) => {
    setNotice({ kind, text });
  }, []);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 4200);
    return () => window.clearTimeout(t);
  }, [notice]);

  const updateParam = useCallback(
    <K extends keyof StudioParams>(key: K, value: StudioParams[K]) => {
      setParams((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const updateCrop = useCallback((patch: Partial<StudioParams['crop']>) => {
    setParams((prev) => ({
      ...prev,
      showCropBox: true,
      crop: sanitizeCropBounds({ ...prev.crop, ...patch }),
    }));
  }, []);

  const resetCrop = useCallback(() => {
    setParams((prev) => ({
      ...prev,
      crop: { ...DEFAULT_CROP },
      showCropBox: false,
    }));
  }, []);

  const handleSelectCloudPreset = useCallback(
    (slot: 'A' | 'B', preset: CloudPresetId) => {
      const meta = CLOUD_PRESETS.find((p) => p.id === preset);
      const generated = generateProceduralCloud(preset, params.density, 'original');
      if (slot === 'A') {
        setRawCloudA(generated);
        setParams((prev) => ({
          ...prev,
          cloudAPreset: preset,
          cloudAName: meta?.label ?? preset,
        }));
      } else {
        setRawCloudB(generated);
        setParams((prev) => ({
          ...prev,
          cloudBPreset: preset,
          cloudBName: meta?.label ?? preset,
        }));
      }
      showNotice('info', `Loaded ${meta?.label ?? preset} into Cloud ${slot}.`);
    },
    [params.density, showNotice],
  );

  const handleIngestFile = useCallback(
    async (file: File, target: 'A' | 'B') => {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.mp3') || lower.endsWith('.wav') || lower.endsWith('.ogg') || lower.endsWith('.m4a')) {
        try {
          setAudioError(null);
          await canvasRef.current?.startAudioFile(file);
          setParams((prev) => ({ ...prev, audioMode: 'file' }));
          setActiveTab('audio');
          showNotice('info', `Playing audio: ${file.name}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Could not decode audio file.';
          setAudioError(msg);
          showNotice('error', msg);
        }
        return;
      }

      try {
        const buffer = await file.arrayBuffer();
        const parsed = ingestPointCloudBuffer(
          buffer,
          file.name,
          params.density,
          params.sortMode,
        );
        if (target === 'A') {
          setRawCloudA(parsed);
          setParams((prev) => ({
            ...prev,
            cloudAPreset: 'custom',
            cloudAName: parsed.name,
          }));
        } else {
          setRawCloudB(parsed);
          setParams((prev) => ({
            ...prev,
            cloudBPreset: 'custom',
            cloudBName: parsed.name,
          }));
        }
        showNotice(
          'info',
          `Loaded ${parsed.name} (${parsed.count.toLocaleString()} pts) into Cloud ${target}.`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to parse point cloud file.';
        showNotice('error', msg);
      }
    },
    [params.density, params.sortMode, showNotice],
  );

  const handleTriggerUpload = useCallback((target: 'A' | 'B') => {
    uploadTargetRef.current = target;
    fileInputRef.current?.click();
  }, []);

  const handleSetAudioMode = useCallback(
    async (mode: AudioSourceMode) => {
      setAudioError(null);
      if (mode === 'off') {
        canvasRef.current?.stopAudio();
        setParams((prev) => ({ ...prev, audioMode: 'off' }));
        return;
      }
      if (mode === 'synth') {
        try {
          canvasRef.current?.startAudioSynth();
          setParams((prev) => ({ ...prev, audioMode: 'synth' }));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Audio synthesizer unavailable.';
          setAudioError(msg);
        }
        return;
      }
      if (mode === 'mic') {
        try {
          await canvasRef.current?.startAudioMic();
          setParams((prev) => ({ ...prev, audioMode: 'mic' }));
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Microphone permission denied or unavailable.';
          setAudioError(msg);
          setParams((prev) => ({ ...prev, audioMode: 'off' }));
        }
      }
    },
    [],
  );

  const handleToggleWebcam = useCallback(async () => {
    setWebcamError(null);
    if (params.webcamActive) {
      canvasRef.current?.stopWebcam();
      setParams((prev) => ({ ...prev, webcamActive: false }));
      return;
    }
    try {
      await canvasRef.current?.startWebcam();
      setParams((prev) => ({ ...prev, webcamActive: true }));
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Camera access denied or no webcam detected.';
      setWebcamError(msg);
      setParams((prev) => ({ ...prev, webcamActive: false }));
    }
  }, [params.webcamActive]);

  const handleDepthModelStatus = useCallback((info: DepthModelStatusInfo) => {
    setDepthModelStatus(info.status);
    if (info.backend) setDepthBackend(info.backend);
    setDepthModelError(info.error ?? null);
  }, []);

  const handleSelectDepthEngine = useCallback(
    async (mode: DepthEngineMode) => {
      setParams((prev) => ({ ...prev, depthEngine: mode }));
      if (mode === 'depth-anything') {
        const config = await pickDepthDevice();
        setDepthBackend(formatDepthDevice(config));
        if (params.webcamActive) {
          void canvasRef.current?.prepareDepthModel();
        }
      }
    },
    [params.webcamActive],
  );

  const handleLoadDepthModel = useCallback(() => {
    void canvasRef.current?.prepareDepthModel();
  }, []);

  const handleAddKeyframe = useCallback(() => {
    const pose = canvasRef.current?.captureCameraPose();
    if (!pose) return;
    setKeyframes((prev) => [
      ...prev,
      {
        id: `kf-${Date.now()}`,
        label: `View ${prev.length + 1}`,
        position: pose.position,
        target: pose.target,
      },
    ]);
    showNotice('info', 'Saved camera keyframe.');
  }, [showNotice]);

  const handleStats = useCallback((nextFps: number, morphVal?: number) => {
    setFps(nextFps);
    if (morphVal !== undefined) {
      setParams((prev) => (prev.autoMorph ? { ...prev, morph: morphVal } : prev));
    }
  }, []);

  // Keyboard shortcuts: H toggles Zen Mode (dock collapse), Space toggles animation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((c) => !c);
      } else if (e.code === 'Space') {
        e.preventDefault();
        setParams((prev) => ({ ...prev, animateEffects: !prev.animateEffects }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Drag-and-drop file ingestion over the entire studio viewport
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) setIsDragging(false);
  };
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) {
      void handleIngestFile(file, params.morph > 0.5 ? 'B' : 'A');
    }
  };

  const activeName =
    params.webcamActive
      ? 'Live Depth Cam'
      : params.morph > 0.5
        ? params.cloudBName
        : params.cloudAName;

  return (
    <main
      className="relative w-screen h-screen overflow-hidden bg-[#0c0e12]"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {/* Hidden native file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".ply,.xyz,.pts,.txt,.asc"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleIngestFile(file, uploadTargetRef.current);
          e.target.value = '';
        }}
      />
      <input
        ref={audioInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.ogg,.m4a"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleIngestFile(file, 'A');
          e.target.value = '';
        }}
      />

      {/* Full-viewport 3D WebGL Point Cloud Canvas */}
      <PointCloudCanvas
        ref={canvasRef}
        cloudA={cloudA}
        cloudB={cloudB}
        params={params}
        keyframes={keyframes}
        onStats={handleStats}
        onSplineStop={() => updateParam('splinePlaying', false)}
        onWebcamError={(msg) => setWebcamError(msg)}
        onDepthModelStatus={handleDepthModelStatus}
      />

      {/* Minimal Top-Left Brand + Quiet Unboxed Readout (no pills, no pulsing dots) */}
      <header className="pointer-events-none fixed top-0 left-0 right-0 z-10 flex items-center justify-between gap-6 px-5 py-4">
        <div className="pointer-events-auto flex items-baseline gap-3 min-w-0">
          <h1
            className="text-lg font-semibold tracking-tight text-[#edf0f5] whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Lidar Atelier
          </h1>
          <div className="hidden sm:flex items-center gap-2 text-xs text-[#9aa4b4] font-mono tabular-nums whitespace-nowrap truncate">
            <span>{cloudA.count.toLocaleString()} pts</span>
            <span aria-hidden="true">·</span>
            <span className="font-sans text-[#c7cfdb]">{activeName}</span>
            <span aria-hidden="true">·</span>
            <span>{fps} fps</span>
          </div>
        </div>

        {/* Quiet top-right utility actions */}
        <div className="pointer-events-auto flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => handleTriggerUpload(params.morph > 0.5 ? 'B' : 'A')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#0e1116]/85 border border-white/12 text-xs font-medium text-[#edf0f5] hover:border-[#e08a47]/60 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-[#e08a47]" />
            <span className="hidden sm:inline">Load Scan</span>
          </button>
          <button
            type="button"
            onClick={() => canvasRef.current?.exportPng()}
            aria-label="Capture PNG snapshot"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#0e1116]/85 border border-white/12 text-xs font-medium text-[#c7cfdb] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <Camera className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Snapshot</span>
          </button>
          <button
            type="button"
            onClick={() => canvasRef.current?.resetCamera()}
            aria-label="Reset camera view"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-[#0e1116]/85 border border-white/12 text-xs font-medium text-[#c7cfdb] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Reset</span>
          </button>
        </div>
      </header>

      {/* Transient status / parse error notice */}
      {notice && (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`fixed top-16 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-md text-xs font-medium border ${
            notice.kind === 'error'
              ? 'bg-[#2a1414]/95 border-[#d9534f]/60 text-[#ffd4d2]'
              : 'bg-[#12161d]/95 border-white/15 text-[#edf0f5]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[#0c0e12]/80 border-2 border-dashed border-[#e08a47]">
          <div className="text-center">
            <p className="text-lg font-semibold text-white">Drop to load into Lidar Atelier</p>
            <p className="text-xs text-[#b8c1cf] mt-1">
              Supports .PLY (ASCII/Binary), .XYZ, .PTS point clouds or .MP3 / .WAV audio tracks
            </p>
          </div>
        </div>
      )}

      {/* Unified Collapsible Bottom Control Dock */}
      <ControlDock
        activeTab={activeTab}
        onTabChange={setActiveTab}
        collapsed={dockCollapsed}
        onToggleCollapsed={() => setDockCollapsed((c) => !c)}
        params={params}
        onUpdate={updateParam}
        onUpdateCrop={updateCrop}
        onResetCrop={resetCrop}
        onSelectCloudPreset={handleSelectCloudPreset}
        onTriggerUpload={handleTriggerUpload}
        onTriggerAudioUpload={() => audioInputRef.current?.click()}
        onSetAudioMode={handleSetAudioMode}
        audioError={audioError}
        getSpectrum={() => canvasRef.current?.getSpectrum() ?? null}
        keyframes={keyframes}
        onAddKeyframe={handleAddKeyframe}
        onDeleteKeyframe={(id) => setKeyframes((prev) => prev.filter((k) => k.id !== id))}
        onJumpKeyframe={(kf) => canvasRef.current?.jumpToKeyframe(kf)}
        onClearKeyframes={() => {
          setParams((prev) => ({ ...prev, splinePlaying: false }));
          setKeyframes([]);
        }}
        onResetKeyframes={() => setKeyframes(DEFAULT_KEYFRAMES)}
        onToggleWebcam={handleToggleWebcam}
        webcamError={webcamError}
        depthModelStatus={depthModelStatus}
        depthBackend={depthBackend}
        depthModelError={depthModelError}
        onSelectDepthEngine={(mode) => void handleSelectDepthEngine(mode)}
        onLoadDepthModel={handleLoadDepthModel}
      />
    </main>
  );
}
