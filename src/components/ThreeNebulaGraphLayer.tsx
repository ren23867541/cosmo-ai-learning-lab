import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  computeNebulaZoomState,
  NEBULA_ZOOM_LIMITS,
  type KnowledgeParticleAnchor,
  type NebulaPatternMode,
  type NebulaPatternPoint,
} from '../lib/nebulaPatterns';
import {
  buildGpuParticleBuffers,
  buildNeuralPathRibbonBuffers,
  computeNeuralConductionPaths,
  computeQuadraticBezierWorld,
  enqueuePulseWave,
  fillNodeAssignmentBuffer,
  fillPatternBuffers,
  getMasteryRgbNormalized,
  GPU_PARTICLE_COUNT,
  GPU_PARTICLES_FRAGMENT_SHADER,
  GPU_PARTICLES_VERTEX_SHADER,
  MAX_GPU_NODES,
  MAX_NEURAL_EDGES,
  MAX_PULSE_WAVES,
  NEBULA_VORTEX_FRAGMENT_SHADER,
  NEBULA_VORTEX_VERTEX_SHADER,
  NEURAL_GOLD_PATH_FRAGMENT_SHADER,
  NEURAL_GOLD_PATH_VERTEX_SHADER,
  normToWorldX,
  normToWorldY,
  PULSE_DIFFUSION_FRAGMENT_SHADER,
  PULSE_DIFFUSION_VERTEX_SHADER,
  type NeuralConductionNetwork,
  type PulseWaveSlot,
} from '../lib/threeNebulaEngine';
import {
  computeLodDrawCount,
  computeLodPointSizeCompensation,
  getLodTier,
  getLodTierIndex,
  NebulaLodController,
  parseLodOverride,
  selectInitialLodTier,
  type NebulaLodTierId,
} from '../lib/nebulaLod';
import type { KnowledgeRelation } from '../types/domain';

export type NebulaLodPreference = 'auto' | NebulaLodTierId;

export interface NebulaLodInfo {
  tier: NebulaLodTierId;
  drawCount: number;
  source: 'auto' | 'adaptive' | 'manual' | 'url';
}

export interface ThreeNebulaGraphLayerProps {
  className?: string;
  testId?: string;
  /** Target normalized pattern points for Far View stardust formation */
  patternPoints: ReadonlyArray<NebulaPatternPoint>;
  /** Active pattern customization mode */
  patternMode: NebulaPatternMode;
  /** Whether to tint particles with sampled RGB colors from custom image */
  usePatternColors?: boolean;
  /** Live normalized screen positions & mastery metadata of visible knowledge nodes */
  knowledgeAnchors: ReadonlyArray<KnowledgeParticleAnchor>;
  /** Visible knowledge graph relations used to compute Neural Conduction Gold Paths */
  visibleRelations: ReadonlyArray<KnowledgeRelation>;
  /** Continuous zoom scale controlling Far Pattern -> Particle Fog -> Individual Knowledge Particles */
  zoomLevel?: number;
  /** Currently selected knowledge node ID */
  selectedNodeId: string;
  /** Curve intensity matching active ECharts layout mode (0.14 topology/force, 0.24 circular) */
  edgeCurveness?: number;
  /** Toggle for the GPU Nebula Vortex gas field & spiral turbulence */
  vortexEnabled?: boolean;
  /** Toggle for the Neural Conduction Gold Path ribbons & carrier sparks */
  neuralPathEnabled?: boolean;
  /** Incrementing counter to manually trigger a fresh Pulse Diffusion wave from selected node */
  pulseTriggerTick?: number;
  /** LOD quality preference: 'auto' (device + adaptive frame pacing) or a fixed tier */
  lodPreference?: NebulaLodPreference;
  /** Best LOD tier allowed (e.g. decorative backgrounds cap at 'high') */
  maxLodTier?: NebulaLodTierId;
  /** Periodic heartbeat pulse waves on the selected node (disable for decorative backdrops) */
  ambientPulses?: boolean;
  /** Notified when the active LOD tier or draw count changes */
  onLodChange?: (info: NebulaLodInfo) => void;
  /** Extra data-* attributes for test hooks */
  variantLabel?: string;
}

interface PendingEchoPulse {
  fireAtSec: number;
  x: number;
  y: number;
  intensity: number;
}

interface ThreeRuntimeHandles {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  vortexMaterial: THREE.ShaderMaterial;
  pulseMaterial: THREE.ShaderMaterial;
  ribbonGeometry: THREE.BufferGeometry;
  ribbonMaterial: THREE.ShaderMaterial;
  ribbonMesh: THREE.Mesh;
  particleGeometry: THREE.BufferGeometry;
  particleMaterial: THREE.ShaderMaterial;
  prevPatternPosAttr: THREE.BufferAttribute;
  patternPosAttr: THREE.BufferAttribute;
  prevPatternColAttr: THREE.BufferAttribute;
  patternColAttr: THREE.BufferAttribute;
  nodeIndexAttr: THREE.BufferAttribute;
  nodePosUniforms: THREE.Vector4[];
  nodeColUniforms: THREE.Vector3[];
  edgeStartUniforms: THREE.Vector2[];
  edgeCtrlUniforms: THREE.Vector2[];
  edgeEndUniforms: THREE.Vector2[];
  edgeMetaUniforms: THREE.Vector2[];
  pulseUniforms: THREE.Vector4[];
}

function createZeroVec2Array(len: number): THREE.Vector2[] {
  return Array.from({ length: len }, () => new THREE.Vector2(0, 0));
}

function createZeroVec3Array(len: number): THREE.Vector3[] {
  return Array.from({ length: len }, () => new THREE.Vector3(0.65, 0.78, 0.88));
}

function createZeroVec4Array(len: number): THREE.Vector4[] {
  return Array.from({ length: len }, () => new THREE.Vector4(0, 0, -999, 0));
}

export const ThreeNebulaGraphLayer: React.FC<ThreeNebulaGraphLayerProps> = ({
  className = '',
  testId = 'kg-nebula-starfield',
  patternPoints,
  patternMode,
  usePatternColors = true,
  knowledgeAnchors,
  visibleRelations,
  zoomLevel = NEBULA_ZOOM_LIMITS.farPreset,
  selectedNodeId,
  edgeCurveness = 0.14,
  vortexEnabled = true,
  neuralPathEnabled = true,
  pulseTriggerTick = 0,
  lodPreference = 'auto',
  maxLodTier = 'ultra',
  ambientPulses = true,
  onLodChange,
  variantLabel = 'graph',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const threeRef = useRef<ThreeRuntimeHandles | null>(null);

  const [rendererMode, setRendererMode] = useState<'three-webgl' | 'canvas-2d-fallback'>(
    'three-webgl'
  );
  const [pulseCount, setPulseCount] = useState<number>(1);
  const [lodInfo, setLodInfo] = useState<NebulaLodInfo>(() => ({
    tier: maxLodTier,
    drawCount: getLodTier(maxLodTier).particleBudget,
    source: 'auto',
  }));
  const onLodChangeRef = useRef(onLodChange);
  onLodChangeRef.current = onLodChange;

  const zoomState = useMemo(() => computeNebulaZoomState(zoomLevel), [zoomLevel]);

  const neuralNetwork: NeuralConductionNetwork = useMemo(
    () =>
      computeNeuralConductionPaths(
        selectedNodeId,
        visibleRelations,
        knowledgeAnchors,
        edgeCurveness,
        MAX_NEURAL_EDGES
      ),
    [selectedNodeId, visibleRelations, knowledgeAnchors, edgeCurveness]
  );

  // Reactive state ref read by the WebGL RAF loop without ever recreating the context
  const runtimeRef = useRef({
    patternPoints,
    patternMode,
    usePatternColors,
    knowledgeAnchors,
    neuralNetwork,
    zoomLevel,
    selectedNodeId,
    vortexEnabled,
    neuralPathEnabled,
    elapsedSec: 0,
    morphStartSec: -10,
    morphDurationSec: 0.68,
    lastPulseSec: 0,
    nextAmbientPulseSec: ambientPulses ? 5.5 : Number.POSITIVE_INFINITY,
    pulses: createInitialPulses(),
    pendingEchoes: [] as PendingEchoPulse[],
    aspect: 1.5,
    redrawOnce: null as (() => void) | null,
    lastAnchorSignature: '',
    ambientPulses,
    lodPreference,
    lodTier: maxLodTier as NebulaLodTierId,
    lodSource: 'auto' as NebulaLodInfo['source'],
    resolveLod: null as (() => void) | null,
  });

  function createInitialPulses(): PulseWaveSlot[] {
    return Array.from({ length: MAX_PULSE_WAVES }, (_, idx) =>
      idx === 0 && ambientPulses
        ? { x: 0, y: 0, startTime: 0.05, intensity: 0.95 }
        : { x: 0, y: 0, startTime: -999, intensity: 0 }
    );
  }

  // Sync reactive props into runtimeRef
  runtimeRef.current.patternPoints = patternPoints;
  runtimeRef.current.patternMode = patternMode;
  runtimeRef.current.usePatternColors = usePatternColors;
  runtimeRef.current.knowledgeAnchors = knowledgeAnchors;
  runtimeRef.current.neuralNetwork = neuralNetwork;
  runtimeRef.current.zoomLevel = zoomLevel;
  runtimeRef.current.selectedNodeId = selectedNodeId;
  runtimeRef.current.vortexEnabled = vortexEnabled;
  runtimeRef.current.neuralPathEnabled = neuralPathEnabled;
  runtimeRef.current.ambientPulses = ambientPulses;
  runtimeRef.current.lodPreference = lodPreference;

  // Helper: sync knowledge node uniform arrays & neural gold path ribbon buffers to GPU
  const syncGraphTopologyToGpu = () => {
    const handles = threeRef.current;
    if (!handles) return;

    const rt = runtimeRef.current;
    const anchors = rt.knowledgeAnchors;
    const net = rt.neuralNetwork;
    const nodeCount = Math.min(anchors.length, MAX_GPU_NODES);

    for (let i = 0; i < MAX_GPU_NODES; i++) {
      if (i < nodeCount) {
        const a = anchors[i];
        const hop = net.nodeHops[a.id];
        const highlight = hop === 0 ? 1.0 : hop !== undefined ? 0.55 : 0.0;
        const linkWeight = Math.min(1.0, a.linkedProblemCount / 5);
        handles.nodePosUniforms[i].set(normToWorldX(a.x), normToWorldY(a.y), linkWeight, highlight);
        const [r, g, b] = getMasteryRgbNormalized(a.status);
        handles.nodeColUniforms[i].set(r, g, b);
      } else {
        handles.nodePosUniforms[i].set(0, 0, 0, 0);
      }
    }
    handles.particleMaterial.uniforms.uNodeCount.value = nodeCount;

    // Reassign particle ownership only when anchor list or problem counts change
    const anchorSig = anchors.map((a) => `${a.id}:${a.linkedProblemCount}`).join('|');
    if (anchorSig !== rt.lastAnchorSignature) {
      rt.lastAnchorSignature = anchorSig;
      fillNodeAssignmentBuffer(anchors, handles.nodeIndexAttr.array as Float32Array);
      handles.nodeIndexAttr.needsUpdate = true;
    }

    // Update Neural Conduction Gold Path edge uniforms for gold carrier sparks
    const activeEdges = net.edges.slice(0, MAX_NEURAL_EDGES);
    const edgeCount = activeEdges.length;
    for (let e = 0; e < MAX_NEURAL_EDGES; e++) {
      if (e < edgeCount) {
        const edge = activeEdges[e];
        const src = anchors[edge.sourceIndex];
        const dst = anchors[edge.targetIndex];
        if (src && dst) {
          const bez = computeQuadraticBezierWorld(src.x, src.y, dst.x, dst.y, edge.curveness);
          handles.edgeStartUniforms[e].set(bez.start[0], bez.start[1]);
          handles.edgeCtrlUniforms[e].set(bez.ctrl[0], bez.ctrl[1]);
          handles.edgeEndUniforms[e].set(bez.end[0], bez.end[1]);
          handles.edgeMetaUniforms[e].set(edge.phaseDelay, edge.intensity);
        }
      } else {
        handles.edgeStartUniforms[e].set(0, 0);
        handles.edgeCtrlUniforms[e].set(0, 0);
        handles.edgeEndUniforms[e].set(0, 0);
        handles.edgeMetaUniforms[e].set(0, 0);
      }
    }
    handles.particleMaterial.uniforms.uEdgeCount.value = edgeCount;

    // Rebuild lightweight Neural Conduction Gold Ribbon BufferGeometry
    const ribbonData = buildNeuralPathRibbonBuffers(activeEdges, anchors, rt.aspect, 26, 0.0095);
    const geo = handles.ribbonGeometry;
    geo.setAttribute('position', new THREE.BufferAttribute(ribbonData.positions, 3));
    geo.setAttribute('aProgress', new THREE.BufferAttribute(ribbonData.progress, 1));
    geo.setAttribute('aHopDelay', new THREE.BufferAttribute(ribbonData.hopDelay, 1));
    geo.setAttribute('aIntensity', new THREE.BufferAttribute(ribbonData.intensity, 1));
    geo.setAttribute('aSide', new THREE.BufferAttribute(ribbonData.side, 1));
    geo.setIndex(new THREE.BufferAttribute(ribbonData.indices, 1));
    handles.ribbonMesh.visible = rt.neuralPathEnabled && ribbonData.edgeCount > 0;
  };

  // Fire a Pulse Diffusion wave centered on the selected node (+ staggered hop-1 neighbor echo)
  const firePulseFromSelected = (intensity = 1.15) => {
    const rt = runtimeRef.current;
    const anchors = rt.knowledgeAnchors;
    const selectedAnchor = anchors.find((a) => a.id === rt.selectedNodeId);
    const wx = selectedAnchor ? normToWorldX(selectedAnchor.x) : 0;
    const wy = selectedAnchor ? normToWorldY(selectedAnchor.y) : 0;
    const nowSec = rt.elapsedSec;

    rt.pulses = enqueuePulseWave(rt.pulses, wx, wy, nowSec, intensity);
    rt.lastPulseSec = nowSec;
    rt.nextAmbientPulseSec = rt.ambientPulses ? nowSec + 5.8 : Number.POSITIVE_INFINITY;

    // Schedule secondary cascade echo at the strongest hop-1 neighbor along the gold conduction path
    rt.pendingEchoes = [];
    if (rt.neuralPathEnabled && rt.neuralNetwork.edges.length > 0) {
      const firstEdge = rt.neuralNetwork.edges[0];
      const echoNodeId =
        firstEdge.sourceId === rt.selectedNodeId ? firstEdge.targetId : firstEdge.sourceId;
      const echoAnchor = anchors.find((a) => a.id === echoNodeId);
      if (echoAnchor) {
        rt.pendingEchoes.push({
          fireAtSec: nowSec + 0.42,
          x: normToWorldX(echoAnchor.x),
          y: normToWorldY(echoAnchor.y),
          intensity: 0.72,
        });
      }
    }

    setPulseCount((c) => c + 1);
    rt.redrawOnce?.();
  };

  // Trigger smooth GPU pattern morph whenever customizable pattern points or color flag change
  const patternChangeMountedRef = useRef(false);
  useEffect(() => {
    const handles = threeRef.current;
    if (!handles) return;

    if (!patternChangeMountedRef.current) {
      patternChangeMountedRef.current = true;
      return;
    }

    const rt = runtimeRef.current;
    const prevPos = handles.prevPatternPosAttr.array as Float32Array;
    const currPos = handles.patternPosAttr.array as Float32Array;
    const prevCol = handles.prevPatternColAttr.array as Float32Array;
    const currCol = handles.patternColAttr.array as Float32Array;

    // Snapshot current positions/colors into previous attributes for seamless GPU transition
    prevPos.set(currPos);
    prevCol.set(currCol);
    handles.prevPatternPosAttr.needsUpdate = true;
    handles.prevPatternColAttr.needsUpdate = true;

    const useImageRgb = patternMode === 'image' && usePatternColors;
    fillPatternBuffers(patternPoints, useImageRgb, currPos, currCol, 0x51a9d3 + patternPoints.length);
    handles.patternPosAttr.needsUpdate = true;
    handles.patternColAttr.needsUpdate = true;

    rt.morphStartSec = rt.elapsedSec;
    rt.redrawOnce?.();
  }, [patternPoints, patternMode, usePatternColors]);

  // Sync live ECharts node anchors and neural conduction gold paths to GPU
  useEffect(() => {
    syncGraphTopologyToGpu();
    runtimeRef.current.redrawOnce?.();
  }, [knowledgeAnchors, neuralNetwork, neuralPathEnabled]);

  // Fire a Pulse Diffusion wave + Neural Gold Surge whenever selectedNodeId changes or user clicks Pulse button
  const prevSelectionRef = useRef<{ nodeId: string; pulseTick: number }>({
    nodeId: selectedNodeId,
    pulseTick: pulseTriggerTick,
  });
  useEffect(() => {
    const prev = prevSelectionRef.current;
    if (prev.nodeId !== selectedNodeId || prev.pulseTick !== pulseTriggerTick) {
      prevSelectionRef.current = { nodeId: selectedNodeId, pulseTick: pulseTriggerTick };
      firePulseFromSelected(prev.pulseTick !== pulseTriggerTick ? 1.25 : 1.05);
    }
  }, [selectedNodeId, pulseTriggerTick]);

  // Redraw immediately when zoom or visual toggles update under reduced motion
  useEffect(() => {
    runtimeRef.current.redrawOnce?.();
  }, [zoomLevel, vortexEnabled, neuralPathEnabled]);

  // Re-resolve LOD tier when the user changes quality preference
  useEffect(() => {
    runtimeRef.current.resolveLod?.();
    runtimeRef.current.redrawOnce?.();
  }, [lodPreference]);

  // Initialize Three.js WebGL GPU pipeline once on mount
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const reducedMotionQuery =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let reducedMotion = reducedMotionQuery?.matches ?? false;

    let width = Math.max(container.clientWidth, 1);
    let height = Math.max(container.clientHeight, 1);
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    runtimeRef.current.aspect = width / Math.max(height, 1);

    const pointerTarget = { x: 0, y: 0 };
    const pointerCurrent = { x: 0, y: 0 };

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: false,
        powerPreference: 'high-performance',
        premultipliedAlpha: true,
      });
    } catch {
      renderer = null;
    }

    // Detect software WebGL (e.g. SwiftShader / llvmpipe) to pace frames smoothly without starving UI
    let isSoftwareWebGl = false;
    if (renderer) {
      try {
        const gl = renderer.getContext();
        const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
        const glRendererStr = String(
          debugExt
            ? gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL)
            : gl.getParameter(gl.RENDERER)
        );
        isSoftwareWebGl = /swiftshader|llvmpipe|software|mesa/i.test(glRendererStr);
        if (isSoftwareWebGl) {
          dpr = 1;
        }
      } catch {
        // Ignore debug info query errors
      }
    }

    // Graceful 2D Canvas fallback only if WebGL is unavailable in the host environment
    if (!renderer) {
      setRendererMode('canvas-2d-fallback');
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const drawFallback = () => {
        const rect = container.getBoundingClientRect();
        width = Math.max(Math.round(rect.width), 1);
        height = Math.max(Math.round(rect.height), 1);
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);

        const rt = runtimeRef.current;
        const pts = rt.patternPoints;
        const stride = Math.max(1, Math.floor(pts.length / 900));
        for (let i = 0; i < pts.length; i += stride) {
          const p = pts[i];
          ctx.fillStyle = 'rgba(186, 230, 253, 0.72)';
          ctx.beginPath();
          ctx.arc(p.x * width, p.y * height, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      };

      drawFallback();
      runtimeRef.current.redrawOnce = drawFallback;
      window.addEventListener('resize', drawFallback, { passive: true });
      return () => {
        runtimeRef.current.redrawOnce = null;
        window.removeEventListener('resize', drawFallback);
      };
    }

    setRendererMode('three-webgl');

    // ---- LOD: resolve tier from URL override > user preference > device capability ----
    const urlLodOverride = parseLodOverride(window.location?.search ?? '');
    const lodCapIdx = getLodTierIndex(maxLodTier);
    const capTier = (id: NebulaLodTierId): NebulaLodTierId =>
      getLodTierIndex(id) < lodCapIdx ? maxLodTier : id;
    const nav = navigator as Navigator & { deviceMemory?: number };
    let lodController: NebulaLodController | null = null;

    const resolveLod = () => {
      const rt = runtimeRef.current;
      let tier: NebulaLodTierId;
      let source: NebulaLodInfo['source'];
      if (urlLodOverride) {
        tier = urlLodOverride;
        source = 'url';
      } else if (rt.lodPreference !== 'auto') {
        tier = capTier(rt.lodPreference);
        source = 'manual';
      } else {
        tier = capTier(
          selectInitialLodTier({
            isSoftwareWebGl,
            devicePixelRatio: window.devicePixelRatio || 1,
            viewportWidth: Math.max(container.clientWidth, 1),
            viewportHeight: Math.max(container.clientHeight, 1),
            hardwareConcurrency: nav.hardwareConcurrency,
            deviceMemory: nav.deviceMemory,
          })
        );
        source = 'auto';
      }
      rt.lodTier = tier;
      rt.lodSource = source;
      // Adaptive frame-pacing controller only in automatic mode on hardware GPUs with animation
      lodController =
        source === 'auto' && !isSoftwareWebGl && !reducedMotion
          ? new NebulaLodController({ initialTier: tier, maxTier: maxLodTier })
          : null;
    };
    resolveLod();

    const computeLodDpr = () =>
      Math.min(
        isSoftwareWebGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5),
        getLodTier(runtimeRef.current.lodTier).maxPixelRatio
      );
    dpr = computeLodDpr();

    let lastReportedLod: NebulaLodInfo | null = null;
    let lastLodReportMs = 0;
    const reportLod = (drawCount: number) => {
      const rt = runtimeRef.current;
      const prev = lastReportedLod;
      const tierChanged = !prev || prev.tier !== rt.lodTier || prev.source !== rt.lodSource;
      if (!tierChanged && prev.drawCount === drawCount) return;
      const nowMs = performance.now();
      // Throttle zoom-driven draw count updates to avoid React churn during fog transitions
      if (!tierChanged && nowMs - lastLodReportMs < 300) return;
      lastLodReportMs = nowMs;
      const info: NebulaLodInfo = { tier: rt.lodTier, drawCount, source: rt.lodSource };
      lastReportedLod = info;
      setLodInfo(info);
      if (tierChanged) onLodChangeRef.current?.(info);
    };
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, -10, 10);
    camera.position.z = 2;

    const initialZoom = computeNebulaZoomState(runtimeRef.current.zoomLevel);

    // Layer 1: Procedural Nebula Vortex Gas Quad
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const vortexMaterial = new THREE.ShaderMaterial({
      vertexShader: NEBULA_VORTEX_VERTEX_SHADER,
      fragmentShader: NEBULA_VORTEX_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAspect: { value: runtimeRef.current.aspect },
        uPatternWeight: { value: initialZoom.patternWeight },
        uFogWeight: { value: initialZoom.fogWeight },
        uKnowledgeWeight: { value: initialZoom.knowledgeWeight },
        uVortexStrength: { value: runtimeRef.current.vortexEnabled ? 1.0 : 0.0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
      },
    });
    const vortexMesh = new THREE.Mesh(quadGeo, vortexMaterial);
    vortexMesh.frustumCulled = false;
    vortexMesh.renderOrder = 0;
    scene.add(vortexMesh);

    // Layer 2: Pulse Diffusion Expanding Wave Field Quad
    const pulseUniforms = createZeroVec4Array(MAX_PULSE_WAVES);
    const pulseQuadGeo = new THREE.PlaneGeometry(2, 2);
    const pulseMaterial = new THREE.ShaderMaterial({
      vertexShader: PULSE_DIFFUSION_VERTEX_SHADER,
      fragmentShader: PULSE_DIFFUSION_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uAspect: { value: runtimeRef.current.aspect },
        uPulses: { value: pulseUniforms },
      },
    });
    const pulseMesh = new THREE.Mesh(pulseQuadGeo, pulseMaterial);
    pulseMesh.frustumCulled = false;
    pulseMesh.renderOrder = 1;
    scene.add(pulseMesh);

    // Layer 3: Neural Conduction Gold Path Glowing Conduits
    const ribbonGeometry = new THREE.BufferGeometry();
    const ribbonMaterial = new THREE.ShaderMaterial({
      vertexShader: NEURAL_GOLD_PATH_VERTEX_SHADER,
      fragmentShader: NEURAL_GOLD_PATH_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uNeuralOpacity: { value: 0.72 },
        uLastPulseTime: { value: 0 },
      },
    });
    const ribbonMesh = new THREE.Mesh(ribbonGeometry, ribbonMaterial);
    ribbonMesh.frustumCulled = false;
    ribbonMesh.renderOrder = 2;
    scene.add(ribbonMesh);

    // Layer 4: 20,000 GPU Stardust, Nebula Vortex, Neural Gold Carrier & Knowledge Particles
    const useImageRgb =
      runtimeRef.current.patternMode === 'image' && runtimeRef.current.usePatternColors;
    const gpuBuffers = buildGpuParticleBuffers(
      runtimeRef.current.patternPoints,
      runtimeRef.current.knowledgeAnchors,
      {
        count: GPU_PARTICLE_COUNT,
        usePatternColors: useImageRgb,
      }
    );

    const particleGeometry = new THREE.BufferGeometry();
    const prevPosCopy = new Float32Array(gpuBuffers.patternPos);
    const prevColCopy = new Float32Array(gpuBuffers.patternColor);

    const prevPatternPosAttr = new THREE.BufferAttribute(prevPosCopy, 3);
    const patternPosAttr = new THREE.BufferAttribute(gpuBuffers.patternPos, 3);
    const prevPatternColAttr = new THREE.BufferAttribute(prevColCopy, 3);
    const patternColAttr = new THREE.BufferAttribute(gpuBuffers.patternColor, 3);
    const nodeIndexAttr = new THREE.BufferAttribute(gpuBuffers.nodeIndex, 1);

    // Keep 'position' bound to patternPos for Three.js draw count resolution
    particleGeometry.setAttribute('position', patternPosAttr);
    particleGeometry.setAttribute('aPrevPatternPos', prevPatternPosAttr);
    particleGeometry.setAttribute('aPatternPos', patternPosAttr);
    particleGeometry.setAttribute('aPrevPatternColor', prevPatternColAttr);
    particleGeometry.setAttribute('aPatternColor', patternColAttr);
    particleGeometry.setAttribute('aNodeIndex', nodeIndexAttr);
    particleGeometry.setAttribute('aOrbitParams', new THREE.BufferAttribute(gpuBuffers.orbitParams, 4));
    particleGeometry.setAttribute('aVortexParams', new THREE.BufferAttribute(gpuBuffers.vortexParams, 4));
    particleGeometry.setAttribute('aSeed', new THREE.BufferAttribute(gpuBuffers.seedParams, 4));
    particleGeometry.setAttribute('aEdgeParams', new THREE.BufferAttribute(gpuBuffers.edgeParams, 4));

    const nodePosUniforms = createZeroVec4Array(MAX_GPU_NODES);
    const nodeColUniforms = createZeroVec3Array(MAX_GPU_NODES);
    const edgeStartUniforms = createZeroVec2Array(MAX_NEURAL_EDGES);
    const edgeCtrlUniforms = createZeroVec2Array(MAX_NEURAL_EDGES);
    const edgeEndUniforms = createZeroVec2Array(MAX_NEURAL_EDGES);
    const edgeMetaUniforms = createZeroVec2Array(MAX_NEURAL_EDGES);

    const particleMaterial = new THREE.ShaderMaterial({
      vertexShader: GPU_PARTICLES_VERTEX_SHADER,
      fragmentShader: GPU_PARTICLES_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: dpr },
        uAspect: { value: runtimeRef.current.aspect },
        uZoom: { value: initialZoom.zoom },
        uPatternWeight: { value: initialZoom.patternWeight },
        uFogWeight: { value: initialZoom.fogWeight },
        uKnowledgeWeight: { value: initialZoom.knowledgeWeight },
        uMorphProgress: { value: 1.0 },
        uVortexStrength: { value: runtimeRef.current.vortexEnabled ? 1.0 : 0.0 },
        uNeuralEnabled: { value: runtimeRef.current.neuralPathEnabled ? 1.0 : 0.0 },
        uNodeCount: { value: Math.min(runtimeRef.current.knowledgeAnchors.length, MAX_GPU_NODES) },
        uEdgeCount: { value: 0 },
        uPointer: { value: new THREE.Vector2(0, 0) },
        uLodSizeComp: { value: 1.0 },
        uNodePos: { value: nodePosUniforms },
        uNodeColor: { value: nodeColUniforms },
        uEdgeStart: { value: edgeStartUniforms },
        uEdgeCtrl: { value: edgeCtrlUniforms },
        uEdgeEnd: { value: edgeEndUniforms },
        uEdgeMeta: { value: edgeMetaUniforms },
        uPulses: { value: pulseUniforms },
      },
    });

    const points = new THREE.Points(particleGeometry, particleMaterial);
    points.frustumCulled = false;
    points.renderOrder = 3;
    scene.add(points);

    threeRef.current = {
      renderer,
      scene,
      camera,
      vortexMaterial,
      pulseMaterial,
      ribbonGeometry,
      ribbonMaterial,
      ribbonMesh,
      particleGeometry,
      particleMaterial,
      prevPatternPosAttr,
      patternPosAttr,
      prevPatternColAttr,
      patternColAttr,
      nodeIndexAttr,
      nodePosUniforms,
      nodeColUniforms,
      edgeStartUniforms,
      edgeCtrlUniforms,
      edgeEndUniforms,
      edgeMetaUniforms,
      pulseUniforms,
    };

    // Initial sync of node anchors & neural gold paths
    syncGraphTopologyToGpu();

    const syncViewportSize = () => {
      const rect = container.getBoundingClientRect();
      const nextW = Math.max(Math.round(rect.width), 1);
      const nextH = Math.max(Math.round(rect.height), 1);
      const nextDpr = computeLodDpr();
      if (nextW === width && nextH === height && nextDpr === dpr) return;

      width = nextW;
      height = nextH;
      dpr = nextDpr;
      runtimeRef.current.aspect = width / Math.max(height, 1);

      renderer!.setPixelRatio(dpr);
      renderer!.setSize(width, height, false);
      vortexMaterial.uniforms.uAspect.value = runtimeRef.current.aspect;
      pulseMaterial.uniforms.uAspect.value = runtimeRef.current.aspect;
      particleMaterial.uniforms.uAspect.value = runtimeRef.current.aspect;
      particleMaterial.uniforms.uPixelRatio.value = dpr;
      syncGraphTopologyToGpu();
    };

    let smoothedVortex = runtimeRef.current.vortexEnabled ? 1.0 : 0.0;
    let smoothedZoom = runtimeRef.current.zoomLevel;

    const renderFrame = (elapsedSec: number, dtSec: number) => {
      const rt = runtimeRef.current;
      rt.elapsedSec = elapsedSec;

      // Smooth pointer parallax & zoom interpolation
      const lerpFactor = reducedMotion ? 1 : Math.min(1, dtSec * 6.5);
      pointerCurrent.x += (pointerTarget.x - pointerCurrent.x) * lerpFactor;
      pointerCurrent.y += (pointerTarget.y - pointerCurrent.y) * lerpFactor;
      smoothedZoom += (rt.zoomLevel - smoothedZoom) * (reducedMotion ? 1 : Math.min(1, dtSec * 8.5));

      const targetVortex = rt.vortexEnabled ? 1.0 : 0.0;
      smoothedVortex += (targetVortex - smoothedVortex) * (reducedMotion ? 1 : Math.min(1, dtSec * 5.0));

      const zState = computeNebulaZoomState(smoothedZoom);

      // Process scheduled cascade echo pulses along the neural gold path
      if (!reducedMotion && rt.pendingEchoes.length > 0) {
        const remaining: PendingEchoPulse[] = [];
        for (const echo of rt.pendingEchoes) {
          if (elapsedSec >= echo.fireAtSec) {
            rt.pulses = enqueuePulseWave(rt.pulses, echo.x, echo.y, elapsedSec, echo.intensity);
          } else {
            remaining.push(echo);
          }
        }
        rt.pendingEchoes = remaining;
      }

      // Periodic subtle neural heartbeat pulse on selected node
      if (!reducedMotion && elapsedSec >= rt.nextAmbientPulseSec) {
        const selAnchor = rt.knowledgeAnchors.find((a) => a.id === rt.selectedNodeId);
        const wx = selAnchor ? normToWorldX(selAnchor.x) : 0;
        const wy = selAnchor ? normToWorldY(selAnchor.y) : 0;
        rt.pulses = enqueuePulseWave(rt.pulses, wx, wy, elapsedSec, 0.78);
        rt.lastPulseSec = elapsedSec;
        rt.nextAmbientPulseSec = elapsedSec + 5.8;
      }

      // Copy pulse ring buffer to shared uniform array
      for (let i = 0; i < MAX_PULSE_WAVES; i++) {
        const slot = rt.pulses[i];
        pulseUniforms[i].set(slot.x, slot.y, slot.startTime, slot.intensity);
      }

      const morphProgress = reducedMotion
        ? 1.0
        : Math.max(0, Math.min(1, (elapsedSec - rt.morphStartSec) / rt.morphDurationSec));

      // Update Nebula Vortex uniforms
      vortexMaterial.uniforms.uTime.value = elapsedSec;
      vortexMaterial.uniforms.uPatternWeight.value = zState.patternWeight;
      vortexMaterial.uniforms.uFogWeight.value = zState.fogWeight;
      vortexMaterial.uniforms.uKnowledgeWeight.value = zState.knowledgeWeight;
      vortexMaterial.uniforms.uVortexStrength.value = smoothedVortex;
      vortexMaterial.uniforms.uPointer.value.set(pointerCurrent.x, pointerCurrent.y);

      // Update Pulse Diffusion uniforms
      pulseMaterial.uniforms.uTime.value = elapsedSec;

      // Update Neural Conduction Gold Path Ribbon uniforms
      ribbonMaterial.uniforms.uTime.value = elapsedSec;
      ribbonMaterial.uniforms.uLastPulseTime.value = rt.lastPulseSec;
      const neuralVisibility = rt.neuralPathEnabled
        ? 0.24 + zState.fogWeight * 0.42 + zState.knowledgeWeight * 0.76
        : 0.0;
      ribbonMaterial.uniforms.uNeuralOpacity.value = Math.min(1.0, neuralVisibility);
      ribbonMesh.visible = rt.neuralPathEnabled && rt.neuralNetwork.edges.length > 0;

      // Update 20,000 GPU Particle uniforms
      particleMaterial.uniforms.uTime.value = elapsedSec;
      particleMaterial.uniforms.uZoom.value = zState.zoom;
      particleMaterial.uniforms.uPatternWeight.value = zState.patternWeight;
      particleMaterial.uniforms.uFogWeight.value = zState.fogWeight;
      particleMaterial.uniforms.uKnowledgeWeight.value = zState.knowledgeWeight;
      particleMaterial.uniforms.uMorphProgress.value = morphProgress;
      particleMaterial.uniforms.uVortexStrength.value = smoothedVortex;
      particleMaterial.uniforms.uNeuralEnabled.value = rt.neuralPathEnabled ? 1.0 : 0.0;
      particleMaterial.uniforms.uPointer.value.set(pointerCurrent.x, pointerCurrent.y);

      // LOD: stratified buffer prefix draw range + point-size compensation
      const drawCount = computeLodDrawCount(rt.lodTier, zState, GPU_PARTICLE_COUNT);
      particleGeometry.setDrawRange(0, drawCount);
      particleMaterial.uniforms.uLodSizeComp.value = computeLodPointSizeCompensation(
        drawCount,
        GPU_PARTICLE_COUNT
      );
      reportLod(drawCount);

      renderer!.render(scene, camera);
    };

    runtimeRef.current.resolveLod = () => {
      resolveLod();
      syncViewportSize();
    };

    syncViewportSize();
    renderFrame(0.06, 0.016);

    runtimeRef.current.redrawOnce = () => {
      if (reducedMotion || document.hidden) {
        renderFrame(runtimeRef.current.elapsedSec, 0.016);
      }
    };

    let rafId: number | null = null;
    let isInViewport = true;
    let startTime = performance.now();
    let lastTime = startTime;
    let lastRenderWallMs = 0;
    const minFrameIntervalMs = isSoftwareWebGl ? 80 : 0;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (minFrameIntervalMs > 0 && now - lastRenderWallMs < minFrameIntervalMs) {
        return;
      }
      lastRenderWallMs = now;
      const elapsedSec = (now - startTime) / 1000;
      const rawDtMs = now - lastTime;
      const dtSec = Math.min(0.08, Math.max(0.001, rawDtMs / 1000));
      lastTime = now;
      if (lodController) {
        const nextTier = lodController.recordFrame(rawDtMs);
        if (nextTier) {
          runtimeRef.current.lodTier = nextTier;
          runtimeRef.current.lodSource = 'adaptive';
          syncViewportSize();
        }
      }
      renderFrame(elapsedSec, dtSec);
    };

    const startLoop = () => {
      if (reducedMotion || document.hidden || !isInViewport || rafId !== null) return;
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    startLoop();

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          isInViewport = entry.isIntersecting;
          if (isInViewport) startLoop();
          else stopLoop();
        },
        { threshold: 0.01 }
      );
      intersectionObserver.observe(container);
    }

    const handleVisibility = () => {
      if (document.hidden) stopLoop();
      else startLoop();
    };
    document.addEventListener('visibilitychange', handleVisibility);

    const handleReducedMotionChange = (ev: MediaQueryListEvent) => {
      reducedMotion = ev.matches;
      if (reducedMotion) {
        stopLoop();
        renderFrame(runtimeRef.current.elapsedSec, 0.016);
      } else {
        startTime = performance.now() - runtimeRef.current.elapsedSec * 1000;
        startLoop();
      }
    };
    reducedMotionQuery?.addEventListener?.('change', handleReducedMotionChange);

    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      stopLoop();
    };
    const handleContextRestored = () => {
      startLoop();
    };
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);

    const parallaxHost = container.parentElement;
    const handlePointerMove = (ev: PointerEvent) => {
      if (!parallaxHost || reducedMotion || ev.pointerType === 'touch') return;
      const rect = parallaxHost.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerTarget.x = ((ev.clientX - rect.left) / rect.width - 0.5) * 2;
      pointerTarget.y = -((ev.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    const handlePointerLeave = () => {
      pointerTarget.x = 0;
      pointerTarget.y = 0;
    };
    if (parallaxHost) {
      parallaxHost.addEventListener('pointermove', handlePointerMove, { passive: true });
      parallaxHost.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncViewportSize();
        if (reducedMotion) renderFrame(runtimeRef.current.elapsedSec, 0.016);
      });
      resizeObserver.observe(container);
    }
    const handleWindowResize = () => {
      syncViewportSize();
      if (reducedMotion) renderFrame(runtimeRef.current.elapsedSec, 0.016);
    };
    window.addEventListener('resize', handleWindowResize, { passive: true });

    return () => {
      runtimeRef.current.redrawOnce = null;
      runtimeRef.current.resolveLod = null;
      stopLoop();
      document.removeEventListener('visibilitychange', handleVisibility);
      reducedMotionQuery?.removeEventListener?.('change', handleReducedMotionChange);
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      if (parallaxHost) {
        parallaxHost.removeEventListener('pointermove', handlePointerMove);
        parallaxHost.removeEventListener('pointerleave', handlePointerLeave);
      }
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      window.removeEventListener('resize', handleWindowResize);

      quadGeo.dispose();
      vortexMaterial.dispose();
      pulseQuadGeo.dispose();
      pulseMaterial.dispose();
      ribbonGeometry.dispose();
      ribbonMaterial.dispose();
      particleGeometry.dispose();
      particleMaterial.dispose();
      renderer?.dispose();
      threeRef.current = null;
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`nebula-starfield nebula-starfield-graph nebula-gpu-stage ${className}`.trim()}
      aria-hidden="true"
      data-testid={testId}
      data-renderer={rendererMode}
      data-particle-count={GPU_PARTICLE_COUNT}
      data-lod-tier={lodInfo.tier}
      data-lod-source={lodInfo.source}
      data-lod-draw-count={lodInfo.drawCount}
      data-variant={variantLabel}
      data-zoom-stage={zoomState.stage}
      data-zoom-level={zoomState.zoom.toFixed(2)}
      data-pattern-mode={patternMode}
      data-pattern-count={patternPoints.length}
      data-anchor-count={knowledgeAnchors.length}
      data-neural-edge-count={neuralNetwork.edges.length}
      data-pulse-count={pulseCount}
      data-vortex-enabled={vortexEnabled ? 'true' : 'false'}
      data-neural-enabled={neuralPathEnabled ? 'true' : 'false'}
    >
      <div className="nebula-veil nebula-veil-primary" />
      <div className="nebula-veil nebula-veil-secondary" />
      <div className="nebula-veil nebula-veil-aurora" />
      <canvas ref={canvasRef} className="nebula-starfield-canvas" />
    </div>
  );
};
