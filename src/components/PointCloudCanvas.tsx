import { useEffect, useImperativeHandle, useRef, useState, forwardRef } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  IMPOSTOR_FRAGMENT_SHADER,
  IMPOSTOR_VERTEX_SHADER,
} from '../engine/impostorShaders';
import { StudioAudioEngine } from '../engine/audioEngine';
import { WebcamDepthCapture, WEBCAM_COUNT } from '../engine/webcamDepth';
import { ColorGradeShader } from '../engine/postShaders';
import type {
  CameraKeyframe,
  PointCloudData,
  StudioParams,
} from '../types/studio';
import { advanceSplineT } from '../utils/splineMath';

export interface DepthModelStatusInfo {
  status: 'idle' | 'loading' | 'ready' | 'error';
  backend?: string;
  error?: string;
}

export interface PointCloudCanvasHandle {
  resetCamera: () => void;
  captureCameraPose: () => { position: [number, number, number]; target: [number, number, number] };
  jumpToKeyframe: (kf: CameraKeyframe) => void;
  startAudioSynth: () => void;
  startAudioFile: (file: File) => Promise<void>;
  startAudioMic: () => Promise<void>;
  stopAudio: () => void;
  getSpectrum: () => Uint8Array | null;
  startWebcam: () => Promise<void>;
  stopWebcam: () => void;
  prepareDepthModel: () => Promise<void>;
  exportPng: () => void;
}

interface PointCloudCanvasProps {
  cloudA: PointCloudData;
  cloudB: PointCloudData;
  params: StudioParams;
  keyframes: CameraKeyframe[];
  onStats?: (fps: number, morphValue?: number) => void;
  onSplineStop?: () => void;
  onWebcamError?: (msg: string) => void;
  onDepthModelStatus?: (info: DepthModelStatusInfo) => void;
}

const DEFAULT_CAM_POS = new THREE.Vector3(4.3, 2.25, 4.85);
const DEFAULT_TARGET = new THREE.Vector3(0, -0.05, 0);

// Pre-allocated scratch math helpers (zero GC inside animation loop)
const _tmpPos = new THREE.Vector3();
const _tmpTarget = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

/**
 * Generates a crisp, calibrated architectural turntable floor reticle texture.
 */
function createTurntableTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;

  ctx.clearRect(0, 0, size, size);

  // Radial slate glow fade
  const grad = ctx.createRadialGradient(half, half, size * 0.04, half, half, half);
  grad.addColorStop(0, 'rgba(34, 41, 52, 0.58)');
  grad.addColorStop(0.55, 'rgba(18, 22, 28, 0.34)');
  grad.addColorStop(1, 'rgba(12, 14, 18, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  // Concentric calibrated measurement rings
  const radii = [0.16, 0.30, 0.44, 0.47];
  radii.forEach((rf, idx) => {
    ctx.beginPath();
    ctx.arc(half, half, size * rf, 0, Math.PI * 2);
    ctx.strokeStyle =
      idx === 2
        ? 'rgba(224, 138, 71, 0.30)'
        : idx === 3
          ? 'rgba(255, 255, 255, 0.08)'
          : 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = idx === 2 ? 2 : 1;
    ctx.stroke();
  });

  // Subtle angular degree ticks around outer ring
  for (let deg = 0; deg < 360; deg += 5) {
    const rad = (deg * Math.PI) / 180;
    const major = deg % 30 === 0;
    const r0 = size * (major ? 0.415 : 0.43);
    const r1 = size * 0.44;
    ctx.beginPath();
    ctx.moveTo(half + Math.cos(rad) * r0, half + Math.sin(rad) * r0);
    ctx.lineTo(half + Math.cos(rad) * r1, half + Math.sin(rad) * r1);
    ctx.strokeStyle = major ? 'rgba(255, 255, 255, 0.22)' : 'rgba(255, 255, 255, 0.09)';
    ctx.lineWidth = major ? 1.5 : 1;
    ctx.stroke();
  }

  // Orthogonal axis crosshairs
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.09)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(half - size * 0.46, half);
  ctx.lineTo(half + size * 0.46, half);
  ctx.moveTo(half, half - size * 0.46);
  ctx.lineTo(half, half + size * 0.46);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

/**
 * Generates a soft studio radial contact shadow directly beneath the sculpture.
 */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Builds the reusable 4-vertex quad InstancedBufferGeometry carrying both Cloud A & B.
 */
function buildInstancedCloudGeometry(
  cloudA: PointCloudData,
  cloudB: PointCloudData,
): THREE.InstancedBufferGeometry {
  const count = Math.min(cloudA.count, cloudB.count);
  const geom = new THREE.InstancedBufferGeometry();

  // Base unit billboard quad (2 triangles, 4 vertices)
  const quadVerts = new Float32Array([
    -1, -1, 0,
     1, -1, 0,
     1,  1, 0,
    -1,  1, 0,
  ]);
  const quadIndices = new Uint16Array([0, 1, 2, 0, 2, 3]);
  geom.setAttribute('position', new THREE.BufferAttribute(quadVerts, 3));
  geom.setIndex(new THREE.BufferAttribute(quadIndices, 1));

  // Per-instance attributes for dual-cloud morphing
  const sortU = new Float32Array(count);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    sortU[i] = count > 1 ? i / (count - 1) : 0;
    // Deterministic hash per instance for organic sphere radius variation
    const h = Math.sin(i * 12.9898 + 78.233) * 43758.5453;
    seed[i] = h - Math.floor(h);
  }

  geom.setAttribute('aPosA', new THREE.InstancedBufferAttribute(cloudA.positions.subarray(0, count * 3).slice(), 3));
  geom.setAttribute('aPosB', new THREE.InstancedBufferAttribute(cloudB.positions.subarray(0, count * 3).slice(), 3));
  geom.setAttribute('aColA', new THREE.InstancedBufferAttribute(cloudA.colors.subarray(0, count * 3).slice(), 3));
  geom.setAttribute('aColB', new THREE.InstancedBufferAttribute(cloudB.colors.subarray(0, count * 3).slice(), 3));
  geom.setAttribute('aNormA', new THREE.InstancedBufferAttribute(cloudA.normals.subarray(0, count * 3).slice(), 3));
  geom.setAttribute('aNormB', new THREE.InstancedBufferAttribute(cloudB.normals.subarray(0, count * 3).slice(), 3));
  geom.setAttribute('aSortU', new THREE.InstancedBufferAttribute(sortU, 1));
  geom.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
  geom.instanceCount = count;

  // Prevent frustum culling from hiding morphed or displaced points
  geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 8);
  return geom;
}

const IMPOSTOR_MODE_INDEX = { sphere: 0, capsule: 1, disc: 2 } as const;
const SHADING_MODE_INDEX = { pbr: 0, matcap: 1, normal: 2, elevation: 3 } as const;
const GRADE_MODE_INDEX = { neutral: 0, 'warm-film': 1, mineral: 2, noir: 3 } as const;

export const PointCloudCanvas = forwardRef<PointCloudCanvasHandle, PointCloudCanvasProps>(
  function PointCloudCanvas(
    { cloudA, cloudB, params, keyframes, onStats, onSplineStop, onWebcamError, onDepthModelStatus },
    ref,
  ) {
    const mountRef = useRef<HTMLDivElement | null>(null);
    const paramsRef = useRef(params);
    const keyframesRef = useRef(keyframes);
    const onStatsRef = useRef(onStats);
    const onSplineStopRef = useRef(onSplineStop);
    const onWebcamErrorRef = useRef(onWebcamError);
    const onDepthModelStatusRef = useRef(onDepthModelStatus);
    const cloudsRef = useRef({ cloudA, cloudB });

    const [contextLost, setContextLost] = useState(false);

    // Sync latest props into refs so the WebGL scene never tears down on UI updates
    paramsRef.current = params;
    keyframesRef.current = keyframes;
    onStatsRef.current = onStats;
    onSplineStopRef.current = onSplineStop;
    onWebcamErrorRef.current = onWebcamError;
    onDepthModelStatusRef.current = onDepthModelStatus;
    cloudsRef.current = { cloudA, cloudB };

    // Live references to mutable Three.js objects for imperative handle & prop sync
    const engineRef = useRef<{
      renderer: THREE.WebGLRenderer;
      scene: THREE.Scene;
      camera: THREE.PerspectiveCamera;
      controls: OrbitControls;
      composer: EffectComposer | null;
      bloomPass: UnrealBloomPass | null;
      bokehPass: BokehPass | null;
      gradePass: ShaderPass | null;
      material: THREE.ShaderMaterial;
      cloudMesh: THREE.Mesh;
      cropBoxLines: THREE.LineSegments;
      splineGroup: THREE.Group;
      audio: StudioAudioEngine;
      webcam: WebcamDepthCapture;
      webcamActive: boolean;
      webcamBackupPos: Float32Array | null;
      webcamBackupCol: Float32Array | null;
      webcamBackupNorm: Float32Array | null;
      camGoalPos: THREE.Vector3 | null;
      camGoalTarget: THREE.Vector3 | null;
      splineT: number;
      posCurve: THREE.CatmullRomCurve3 | null;
      tgtCurve: THREE.CatmullRomCurve3 | null;
      isSoftwareGl: boolean;
      requestImmediateRender: () => void;
      rebuildGeometry: (a: PointCloudData, b: PointCloudData) => void;
      rebuildSplineVisuals: (kfs: CameraKeyframe[]) => void;
    } | null>(null);

    // Initialize WebGL scene exactly once
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const isSoftwareGl = detectSoftwareWebGL();
      const width = container.clientWidth || window.innerWidth;
      const height = container.clientHeight || window.innerHeight;

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: false,
      });
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.setClearColor(0x0c0e12, 1);
      container.appendChild(renderer.domElement);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
      };
      renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0c0e12);
      scene.fog = new THREE.FogExp2(0x0c0e12, 0.055);

      // Studio environment reflections (RoomEnvironment)
      const pmrem = new THREE.PMREMGenerator(renderer);
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();

      // Balanced 3-point warm/cool studio rig
      const hemiLight = new THREE.HemisphereLight(0x88a8c8, 0x26221e, 0.85);
      scene.add(hemiLight);
      const keyLight = new THREE.DirectionalLight(0xffead2, 2.2);
      keyLight.position.set(5, 7, 5);
      scene.add(keyLight);
      const rimLight = new THREE.DirectionalLight(0x8cb3d9, 0.9);
      rimLight.position.set(-5, 3, -5);
      scene.add(rimLight);

      const camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 80);
      camera.position.copy(DEFAULT_CAM_POS);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.target.copy(DEFAULT_TARGET);
      controls.enableDamping = !isSoftwareGl;
      controls.dampingFactor = 0.06;
      controls.minDistance = 1.6;
      controls.maxDistance = 18;
      controls.maxPolarAngle = Math.PI * 0.62;
      controls.update();

      // Cancel scripted camera fly-to when user grabs the viewport
      controls.addEventListener('start', () => {
        if (engineRef.current) {
          engineRef.current.camGoalPos = null;
          engineRef.current.camGoalTarget = null;
        }
      });

      // Architectural studio stage plinth + calibrated turntable reticle
      const maxAniso = renderer.capabilities.getMaxAnisotropy();
      const stageGroup = new THREE.Group();
      const turntableTex = createTurntableTexture(maxAniso);
      const floorMat = new THREE.MeshBasicMaterial({
        map: turntableTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const floorDisc = new THREE.Mesh(new THREE.PlaneGeometry(11, 11), floorMat);
      floorDisc.rotation.x = -Math.PI / 2;
      floorDisc.position.y = -2.28;
      stageGroup.add(floorDisc);

      // Subtle machined metallic rim ring framing the specimen stage
      const rimRing = new THREE.Mesh(
        new THREE.TorusGeometry(2.85, 0.012, 12, 96),
        new THREE.MeshStandardMaterial({
          color: 0x3b424d,
          metalness: 0.85,
          roughness: 0.28,
        }),
      );
      rimRing.rotation.x = Math.PI / 2;
      rimRing.position.y = -2.26;
      stageGroup.add(rimRing);

      // Contact shadow disc directly beneath the point cloud
      const shadowTex = createContactShadowTexture();
      const contactShadow = new THREE.Mesh(
        new THREE.CircleGeometry(2.5, 48),
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
        }),
      );
      contactShadow.rotation.x = -Math.PI / 2;
      contactShadow.position.y = -2.265;
      stageGroup.add(contactShadow);
      scene.add(stageGroup);

      // Subtle GPU bounding-box crop gizmo
      const cropGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
      const cropMat = new THREE.LineBasicMaterial({
        color: 0xe08a47,
        transparent: true,
        opacity: 0.55,
      });
      const cropBoxLines = new THREE.LineSegments(cropGeo, cropMat);
      cropBoxLines.visible = false;
      scene.add(cropBoxLines);

      // Camera spline visualization group
      const splineGroup = new THREE.Group();
      scene.add(splineGroup);

      // Audio ring-buffer DataTexture engine & webcam capture
      const audio = new StudioAudioEngine();
      const webcam = new WebcamDepthCapture();

      // Custom GLSL3 analytical raycasted impostor ShaderMaterial
      const initialParams = paramsRef.current;
      const material = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        vertexShader: IMPOSTOR_VERTEX_SHADER,
        fragmentShader: IMPOSTOR_FRAGMENT_SHADER,
        transparent: false,
        depthTest: true,
        depthWrite: true,
        side: THREE.DoubleSide,
        uniforms: {
          uTime: { value: 0 },
          uMorph: { value: initialParams.morph },
          uMorphTurbulence: { value: initialParams.morphTurbulence },
          uPointSize: { value: initialParams.pointSize },
          uFurLength: { value: initialParams.furLength },
          uImpostorMode: { value: IMPOSTOR_MODE_INDEX[initialParams.impostorMode] },
          uShadingMode: { value: SHADING_MODE_INDEX[initialParams.shadingMode] },
          uRoughness: { value: initialParams.roughness },
          uMetallic: { value: initialParams.metallic },
          uNoiseAmp: { value: initialParams.noiseAmp },
          uNoiseFreq: { value: initialParams.noiseFreq },
          uRippleAmp: { value: initialParams.rippleAmp },
          uRippleFreq: { value: initialParams.rippleFreq },
          uCropMin: { value: new THREE.Vector3(-1, -1, -1) },
          uCropMax: { value: new THREE.Vector3(1, 1, 1) },
          uAudioTex: { value: audio.texture },
          uAudioActive: { value: 0 },
          uAudioGain: { value: initialParams.audioGain },
          uAudioRow: { value: 0 },
          uAudioScaleBoost: { value: initialParams.audioScaleBoost },
          uAudioWaveSpeed: { value: initialParams.audioWaveSpeed },
          uViewportHeight: { value: height },
          uIsWebcam: { value: 0 },
          uProjMatrix: { value: camera.projectionMatrix },
          uUseDepthWrite: { value: initialParams.useDepthWrite ? 1 : 0 },
          uDirectToScreen: { value: isSoftwareGl ? 1 : 0 },
        },
      });

      const geometry = buildInstancedCloudGeometry(cloudsRef.current.cloudA, cloudsRef.current.cloudB);
      const cloudMesh = new THREE.Mesh(geometry, material);
      cloudMesh.frustumCulled = false;
      scene.add(cloudMesh);

      // Post-processing composer (GPU only; bypassed on software WebGL per threejs skill)
      let composer: EffectComposer | null = null;
      let bloomPass: UnrealBloomPass | null = null;
      let bokehPass: BokehPass | null = null;
      let gradePass: ShaderPass | null = null;

      if (!isSoftwareGl) {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));

        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(width, height),
          initialParams.bloomStrength,
          initialParams.bloomRadius,
          initialParams.bloomThreshold,
        );
        bloomPass.enabled = initialParams.bloomEnabled;
        composer.addPass(bloomPass);

        bokehPass = new BokehPass(scene, camera, {
          focus: initialParams.dofFocus,
          aperture: initialParams.dofAperture,
          maxblur: 0.008,
        });
        bokehPass.enabled = initialParams.dofEnabled;
        composer.addPass(bokehPass);

        gradePass = new ShaderPass(ColorGradeShader);
        gradePass.uniforms.uVignette.value = initialParams.vignette;
        gradePass.uniforms.uGradeMode.value = GRADE_MODE_INDEX[initialParams.colorGrade];
        composer.addPass(gradePass);

        composer.addPass(new OutputPass());
      }

      const rebuildGeometry = (a: PointCloudData, b: PointCloudData) => {
        const prev = cloudMesh.geometry;
        cloudMesh.geometry = buildInstancedCloudGeometry(a, b);
        prev.dispose();
        if (engineRef.current) {
          engineRef.current.webcamBackupPos = null;
          engineRef.current.webcamBackupCol = null;
          engineRef.current.webcamBackupNorm = null;
        }
      };

      const markerGeo = new THREE.SphereGeometry(0.085, 14, 14);
      const markerMat = new THREE.MeshStandardMaterial({
        color: 0xe08a47,
        emissive: 0xe08a47,
        emissiveIntensity: 0.35,
        roughness: 0.3,
        metalness: 0.4,
      });

      const rebuildSplineVisuals = (kfs: CameraKeyframe[]) => {
        while (splineGroup.children.length > 0) {
          const child = splineGroup.children.pop()!;
          if ((child as THREE.Line).geometry && (child as THREE.Line).geometry !== markerGeo) {
            (child as THREE.Line).geometry.dispose();
          }
        }
        const eng = engineRef.current;
        if (kfs.length >= 2) {
          const posPts = kfs.map((k) => new THREE.Vector3(...k.position));
          const tgtPts = kfs.map((k) => new THREE.Vector3(...k.target));
          const closed = paramsRef.current.splineLoop && kfs.length >= 3;
          const posCurve = new THREE.CatmullRomCurve3(posPts, closed, 'centripetal', 0.5);
          const tgtCurve = new THREE.CatmullRomCurve3(tgtPts, closed, 'centripetal', 0.5);
          if (eng) {
            eng.posCurve = posCurve;
            eng.tgtCurve = tgtCurve;
          }

          const lineGeo = new THREE.BufferGeometry().setFromPoints(posCurve.getPoints(96));
          const lineMat = new THREE.LineBasicMaterial({
            color: 0xe08a47,
            transparent: true,
            opacity: 0.72,
          });
          splineGroup.add(new THREE.Line(lineGeo, lineMat));
        } else if (eng) {
          eng.posCurve = null;
          eng.tgtCurve = null;
        }

        kfs.forEach((kf) => {
          const dot = new THREE.Mesh(markerGeo, markerMat);
          dot.position.set(...kf.position);
          splineGroup.add(dot);
        });
      };

      const drawFrame = () => {
        const p = paramsRef.current;
        // Update post-processing parameters dynamically
        if (composer && !isSoftwareGl) {
          if (bloomPass) {
            bloomPass.enabled = p.bloomEnabled;
            bloomPass.strength = p.bloomStrength;
            bloomPass.radius = p.bloomRadius;
            bloomPass.threshold = p.bloomThreshold;
          }
          if (bokehPass) {
            bokehPass.enabled = p.dofEnabled;
            const bu = bokehPass.uniforms as Record<string, { value: number }>;
            bu.focus.value = p.dofFocus;
            bu.aperture.value = p.dofAperture;
          }
          if (gradePass) {
            gradePass.uniforms.uVignette.value = p.vignette;
            gradePass.uniforms.uGradeMode.value = GRADE_MODE_INDEX[p.colorGrade];
          }
          composer.render();
        } else {
          renderer.render(scene, camera);
        }
      };

      let frameId = 0;
      let disposed = false;
      let lastTs = performance.now();
      let simTime = 0;
      let autoMorphPhase = 0;
      let fpsFrames = 0;
      let fpsAccum = 0;

      const afterDraw = (cb: () => void) => {
        const gl = renderer.getContext() as WebGL2RenderingContext;
        const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
        gl.flush();
        if (!sync) {
          frameId = window.setTimeout(cb, 80);
          return;
        }
        const poll = () => {
          if (disposed) {
            gl.deleteSync(sync);
            return;
          }
          const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (state === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 5);
          } else {
            gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 80);
          }
        };
        frameId = window.setTimeout(poll, 5);
      };

      const requestImmediateRender = () => {
        // On software WebGL the paced loop already picks up uniform edits within ~80ms
        if (!isSoftwareGl && !disposed) {
          drawFrame();
        }
      };

      engineRef.current = {
        renderer,
        scene,
        camera,
        controls,
        composer,
        bloomPass,
        bokehPass,
        gradePass,
        material,
        cloudMesh,
        cropBoxLines,
        splineGroup,
        audio,
        webcam,
        webcamActive: false,
        webcamBackupPos: null,
        webcamBackupCol: null,
        webcamBackupNorm: null,
        camGoalPos: null,
        camGoalTarget: null,
        splineT: 0,
        posCurve: null,
        tgtCurve: null,
        isSoftwareGl,
        requestImmediateRender,
        rebuildGeometry,
        rebuildSplineVisuals,
      };

      rebuildSplineVisuals(keyframesRef.current);

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      // Main animation loop
      const tick = () => {
        if (disposed) return;
        const now = performance.now();
        const delta = Math.min(0.1, (now - lastTs) / 1000);
        lastTs = now;

        const p = paramsRef.current;
        const eng = engineRef.current;
        if (p.animateEffects) {
          simTime += delta * Math.max(0.1, p.noiseSpeed * 1.8);
        }

        // Audio rolling DataTexture update
        if (audio.isActive()) {
          audio.update();
          material.uniforms.uAudioActive.value = 1;
          material.uniforms.uAudioRow.value = audio.getRowNormalized();
        } else {
          material.uniforms.uAudioActive.value = 0;
        }

        // Webcam luma-to-depth live attribute streaming
        if (eng && eng.webcamActive && webcam.active) {
          const geom = cloudMesh.geometry as THREE.InstancedBufferGeometry;
          const posAttr = geom.getAttribute('aPosA') as THREE.InstancedBufferAttribute;
          const colAttr = geom.getAttribute('aColA') as THREE.InstancedBufferAttribute;
          const normAttr = geom.getAttribute('aNormA') as THREE.InstancedBufferAttribute;
          const updated = webcam.sampleFrame(
            posAttr.array as Float32Array,
            colAttr.array as Float32Array,
            normAttr.array as Float32Array,
            p.webcamRelief,
            p.webcamEdgeWeight,
            p.webcamInvert,
            p.webcamMirror,
            p.depthEngine,
          );
          if (updated) {
            posAttr.needsUpdate = true;
            colAttr.needsUpdate = true;
            normAttr.needsUpdate = true;
          }
          material.uniforms.uIsWebcam.value = 1;
        } else {
          material.uniforms.uIsWebcam.value = 0;
        }

        // Auto-morph oscillation
        let activeMorph = p.morph;
        if (p.autoMorph && !(eng && eng.webcamActive)) {
          autoMorphPhase += delta * 0.42;
          activeMorph = 0.5 - 0.5 * Math.cos(autoMorphPhase);
        }

        // Sync uniforms
        const u = material.uniforms;
        u.uTime.value = simTime;
        u.uMorph.value = activeMorph;
        u.uMorphTurbulence.value = p.morphTurbulence;
        u.uPointSize.value = p.pointSize;
        u.uFurLength.value = p.furLength;
        u.uImpostorMode.value = IMPOSTOR_MODE_INDEX[p.impostorMode];
        u.uShadingMode.value = SHADING_MODE_INDEX[p.shadingMode];
        u.uRoughness.value = p.roughness;
        u.uMetallic.value = p.metallic;
        u.uNoiseAmp.value = p.noiseAmp;
        u.uNoiseFreq.value = p.noiseFreq;
        u.uRippleAmp.value = p.rippleAmp;
        u.uRippleFreq.value = p.rippleFreq;
        u.uCropMin.value.set(p.crop.minX, p.crop.minY, p.crop.minZ);
        u.uCropMax.value.set(p.crop.maxX, p.crop.maxY, p.crop.maxZ);
        u.uAudioGain.value = p.audioGain;
        u.uAudioScaleBoost.value = p.audioScaleBoost;
        u.uAudioWaveSpeed.value = p.audioWaveSpeed;
        u.uUseDepthWrite.value = p.useDepthWrite ? 1 : 0;
        u.uProjMatrix.value = camera.projectionMatrix;

        // Bounding-box crop wireframe gizmo
        cropBoxLines.visible = p.showCropBox;
        if (p.showCropBox) {
          const sx = (p.crop.maxX - p.crop.minX) * 2.15;
          const sy = (p.crop.maxY - p.crop.minY) * 2.15;
          const sz = (p.crop.maxZ - p.crop.minZ) * 2.15;
          const cx = ((p.crop.minX + p.crop.maxX) * 0.5) * 2.15;
          const cy = ((p.crop.minY + p.crop.maxY) * 0.5) * 2.15;
          const cz = ((p.crop.minZ + p.crop.maxZ) * 0.5) * 2.15;
          cropBoxLines.scale.set(Math.max(0.05, sx), Math.max(0.05, sy), Math.max(0.05, sz));
          cropBoxLines.position.set(cx, cy, cz);
        }

        // Spline path visualization
        splineGroup.visible = p.showSplinePath;

        // Spline flight playback
        if (eng && p.splinePlaying && eng.posCurve && eng.tgtCurve) {
          const next = advanceSplineT(eng.splineT, delta, p.splineSpeed, p.splineLoop);
          eng.splineT = next.t;
          eng.posCurve.getPointAt(eng.splineT, _tmpPos);
          eng.tgtCurve.getPointAt(eng.splineT, _tmpTarget);
          camera.position.lerp(_tmpPos, 1 - Math.exp(-8 * delta));
          controls.target.lerp(_tmpTarget, 1 - Math.exp(-8 * delta));
          if (next.done) {
            onSplineStopRef.current?.();
          }
        } else if (eng && eng.camGoalPos && eng.camGoalTarget) {
          const k = 1 - Math.exp(-6.5 * delta);
          camera.position.lerp(eng.camGoalPos, k);
          controls.target.lerp(eng.camGoalTarget, k);
          if (camera.position.distanceTo(eng.camGoalPos) < 0.03) {
            eng.camGoalPos = null;
            eng.camGoalTarget = null;
          }
        }

        controls.update();
        drawFrame();

        // Low-frequency stats update (<= 4 Hz)
        fpsFrames++;
        fpsAccum += delta;
        if (fpsAccum >= 0.45) {
          const fps = Math.round(fpsFrames / fpsAccum);
          onStatsRef.current?.(fps, p.autoMorph ? activeMorph : undefined);
          fpsFrames = 0;
          fpsAccum = 0;
        }

        if (isSoftwareGl) {
          afterDraw(tick);
        } else {
          frameId = window.requestAnimationFrame(tick);
        }
      };

      // Kick off first frame cleanly
      tick();

      // Resize listener
      const onResize = () => {
        if (!container || disposed) return;
        const w = container.clientWidth || window.innerWidth;
        const h = container.clientHeight || window.innerHeight;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        material.uniforms.uViewportHeight.value = h;
        if (composer) {
          composer.setSize(w, h);
        }
        if (bloomPass) {
          bloomPass.resolution.set(w, h);
        }
      };
      window.addEventListener('resize', onResize);

      return () => {
        disposed = true;
        window.cancelAnimationFrame(frameId);
        window.clearTimeout(frameId);
        window.removeEventListener('resize', onResize);
        renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
        renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

        audio.dispose();
        webcam.dispose();
        controls.dispose();
        cloudMesh.geometry.dispose();
        material.dispose();
        turntableTex.dispose();
        floorMat.dispose();
        shadowTex.dispose();
        cropGeo.dispose();
        cropMat.dispose();
        markerGeo.dispose();
        markerMat.dispose();
        if (composer) composer.dispose();
        renderer.dispose();
        if (renderer.domElement.parentNode === container) {
          container.removeChild(renderer.domElement);
        }
        engineRef.current = null;
      };
    }, []);

    // Rebuild GPU buffers when Cloud A or Cloud B changes
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.rebuildGeometry(cloudA, cloudB);
      eng.requestImmediateRender();
    }, [cloudA, cloudB]);

    // Rebuild CatmullRom spline curve when keyframes or loop mode change
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.rebuildSplineVisuals(keyframes);
      eng.requestImmediateRender();
    }, [keyframes, params.splineLoop]);

    useImperativeHandle(ref, () => ({
      resetCamera: () => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.camGoalPos = DEFAULT_CAM_POS.clone();
        eng.camGoalTarget = DEFAULT_TARGET.clone();
        if (eng.isSoftwareGl) {
          eng.camera.position.copy(DEFAULT_CAM_POS);
          eng.controls.target.copy(DEFAULT_TARGET);
          eng.camGoalPos = null;
          eng.camGoalTarget = null;
          eng.controls.update();
        }
      },
      captureCameraPose: () => {
        const eng = engineRef.current;
        if (!eng) {
          return {
            position: [DEFAULT_CAM_POS.x, DEFAULT_CAM_POS.y, DEFAULT_CAM_POS.z],
            target: [DEFAULT_TARGET.x, DEFAULT_TARGET.y, DEFAULT_TARGET.z],
          };
        }
        return {
          position: [eng.camera.position.x, eng.camera.position.y, eng.camera.position.z],
          target: [eng.controls.target.x, eng.controls.target.y, eng.controls.target.z],
        };
      },
      jumpToKeyframe: (kf: CameraKeyframe) => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.camGoalPos = new THREE.Vector3(...kf.position);
        eng.camGoalTarget = new THREE.Vector3(...kf.target);
        if (eng.isSoftwareGl) {
          eng.camera.position.set(...kf.position);
          eng.controls.target.set(...kf.target);
          eng.camGoalPos = null;
          eng.camGoalTarget = null;
          eng.controls.update();
        }
      },
      startAudioSynth: () => engineRef.current?.audio.startSynth(),
      startAudioFile: async (file: File) => {
        if (!engineRef.current) return;
        await engineRef.current.audio.startFile(file);
      },
      startAudioMic: async () => {
        if (!engineRef.current) return;
        await engineRef.current.audio.startMic();
      },
      stopAudio: () => engineRef.current?.audio.stop(),
      getSpectrum: () => engineRef.current?.audio.update() ?? null,
      startWebcam: async () => {
        const eng = engineRef.current;
        if (!eng) return;
        try {
          await eng.webcam.start();
          const geom = eng.cloudMesh.geometry as THREE.InstancedBufferGeometry;
          const posAttr = geom.getAttribute('aPosA') as THREE.InstancedBufferAttribute;
          const colAttr = geom.getAttribute('aColA') as THREE.InstancedBufferAttribute;
          const normAttr = geom.getAttribute('aNormA') as THREE.InstancedBufferAttribute;
          if (!eng.webcamBackupPos) {
            eng.webcamBackupPos = (posAttr.array as Float32Array).slice();
            eng.webcamBackupCol = (colAttr.array as Float32Array).slice();
            eng.webcamBackupNorm = (normAttr.array as Float32Array).slice();
          }
          // Shrink instance count to webcam resolution when active
          geom.instanceCount = Math.min(geom.instanceCount, WEBCAM_COUNT);
          eng.webcamActive = true;
          if (paramsRef.current.depthEngine === 'depth-anything') {
            void eng.webcam.ensureDepthModel((info) => {
              onDepthModelStatusRef.current?.(info);
            });
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to start webcam.';
          onWebcamErrorRef.current?.(msg);
          throw err;
        }
      },
      prepareDepthModel: async () => {
        const eng = engineRef.current;
        if (!eng) return;
        await eng.webcam.ensureDepthModel((info) => {
          onDepthModelStatusRef.current?.(info);
        });
      },
      stopWebcam: () => {
        const eng = engineRef.current;
        if (!eng) return;
        eng.webcam.stop();
        eng.webcamActive = false;
        const geom = eng.cloudMesh.geometry as THREE.InstancedBufferGeometry;
        if (eng.webcamBackupPos && eng.webcamBackupCol && eng.webcamBackupNorm) {
          (geom.getAttribute('aPosA') as THREE.InstancedBufferAttribute).array.set(eng.webcamBackupPos);
          (geom.getAttribute('aColA') as THREE.InstancedBufferAttribute).array.set(eng.webcamBackupCol);
          (geom.getAttribute('aNormA') as THREE.InstancedBufferAttribute).array.set(eng.webcamBackupNorm);
          geom.getAttribute('aPosA').needsUpdate = true;
          geom.getAttribute('aColA').needsUpdate = true;
          geom.getAttribute('aNormA').needsUpdate = true;
          geom.instanceCount = Math.floor(eng.webcamBackupPos.length / 3);
        }
      },
      exportPng: () => {
        const eng = engineRef.current;
        if (!eng) return;
        if (eng.composer && !eng.isSoftwareGl) {
          eng.composer.render();
        } else {
          eng.renderer.render(eng.scene, eng.camera);
        }
        const url = eng.renderer.domElement.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = url;
        a.download = `lidar-atelier-${Date.now()}.png`;
        a.click();
      },
    }));

    return (
      <div className="relative w-full h-full">
        <div
          ref={mountRef}
          data-testid="point-cloud-canvas"
          className="w-full h-full"
        />
        {contextLost && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0c0e12]/95 text-[#edf0f5] p-6 z-30">
            <div className="max-w-sm text-center">
              <h2 className="text-lg font-semibold mb-2">WebGL context interrupted</h2>
              <p className="text-sm text-[#a6b0bf]">
                Your browser temporarily paused the graphics surface. Restore it or reload the page to resume rendering.
              </p>
            </div>
          </div>
        )}
      </div>
    );
  },
);
