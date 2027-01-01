import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  generatePresetPatternPoints,
  MINGYUE_MOON_GEOMETRY,
  NEBULA_GPU_PARTICLE_COUNT,
  NEBULA_ZOOM_LIMITS,
  type KnowledgeParticleAnchor,
} from '../lib/nebulaPatterns';
import type { KnowledgeRelation } from '../types/domain';
import { ThreeNebulaGraphLayer, type NebulaLodInfo } from './ThreeNebulaGraphLayer';

const EMPTY_ANCHORS: ReadonlyArray<KnowledgeParticleAnchor> = [];
const EMPTY_RELATIONS: ReadonlyArray<KnowledgeRelation> = [];

/** Scroll distance (px) over which the homepage moon dissolves from far pattern into particle fog */
const SCROLL_FOG_DISTANCE_PX = 720;
const HOME_FAR_ZOOM = NEBULA_ZOOM_LIMITS.farPreset;
const HOME_FOG_ZOOM = 0.84;

export interface MingyuePlacement {
  aspect: number;
  centerX: number;
  centerY: number;
  scale: number;
}

/**
 * Responsive MINGYUE moon placement: upper-right over the hero on wide screens,
 * top-center-right on portrait mobile. Aspect correction keeps the moon perfectly round.
 */
export function computeMingyuePlacement(width: number, height: number): MingyuePlacement {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const aspect = w / h;
  if (aspect >= 1.15) {
    return { aspect, centerX: 0.72, centerY: 0.34, scale: 1.0 };
  }
  if (aspect >= 0.8) {
    return { aspect, centerX: 0.64, centerY: 0.3, scale: 0.92 };
  }
  // Portrait phones: moon rises behind the hero card near the top
  return { aspect, centerX: 0.6, centerY: 0.22, scale: 0.78 };
}

/** Map scroll offset to a continuous zoom: far moon pattern -> dispersing particle fog */
export function computeScrollFogZoom(scrollTop: number): number {
  const t = Math.max(0, Math.min(1, scrollTop / SCROLL_FOG_DISTANCE_PX));
  const eased = t * t * (3 - 2 * t);
  return Number((HOME_FAR_ZOOM + (HOME_FOG_ZOOM - HOME_FAR_ZOOM) * eased).toFixed(3));
}

interface MingyueHomeBackdropProps {
  testId?: string;
}

/**
 * Homepage MINGYUE (明月) background: the Three.js LOD GPU particle nebula forms a luminous
 * crescent moon with lunar halo and drifting cloud wisps. Scrolling the homepage zooms the
 * nebula from the far-view moon pattern into soft particle fog.
 */
export const MingyueHomeBackdrop: React.FC<MingyueHomeBackdropProps> = ({
  testId = 'home-mingyue-nebula',
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }));
  const [zoomLevel, setZoomLevel] = useState<number>(HOME_FAR_ZOOM);
  const [lodInfo, setLodInfo] = useState<NebulaLodInfo | null>(null);

  // Debounced viewport tracking -> aspect-correct moon regeneration (GPU morphs smoothly)
  useEffect(() => {
    let timer: number | null = null;
    const onResize = () => {
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setViewport((prev) =>
          Math.abs(prev.width - window.innerWidth) < 24 && Math.abs(prev.height - window.innerHeight) < 24
            ? prev
            : { width: window.innerWidth, height: window.innerHeight }
        );
      }, 220);
    };
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Scroll-driven zoom: far moon pattern -> particle fog (rAF-coalesced)
  useEffect(() => {
    let raf: number | null = null;
    const update = () => {
      raf = null;
      const scroller = document.scrollingElement ?? document.documentElement;
      setZoomLevel(computeScrollFogZoom(scroller.scrollTop || window.scrollY || 0));
    };
    const onScroll = () => {
      if (raf === null) raf = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    update();
    return () => {
      if (raf !== null) window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
    };
  }, []);

  const placement = useMemo(
    () => computeMingyuePlacement(viewport.width, viewport.height),
    [viewport.width, viewport.height]
  );

  const moonPoints = useMemo(
    () =>
      generatePresetPatternPoints('moon', NEBULA_GPU_PARTICLE_COUNT, 0x6d1e7a, {
        aspect: placement.aspect,
        centerX: placement.centerX,
        centerY: placement.centerY + (MINGYUE_MOON_GEOMETRY.cy - 0.5) * -placement.scale,
        scale: placement.scale,
      }),
    [placement]
  );

  // CSS moonlight glow aligned with the particle moon disc
  const moonGlowStyle = useMemo(() => {
    const radiusPx = MINGYUE_MOON_GEOMETRY.radius * placement.scale * viewport.height;
    return {
      left: `${placement.centerX * 100}%`,
      top: `${placement.centerY * 100}%`,
      width: `${radiusPx * 5.2}px`,
      height: `${radiusPx * 5.2}px`,
    } as React.CSSProperties;
  }, [placement, viewport.height]);

  return (
    <div
      ref={hostRef}
      className="mingyue-home-backdrop"
      aria-hidden="true"
      data-testid={`${testId}-host`}
      data-lod-tier={lodInfo?.tier ?? 'pending'}
    >
      <div className="mingyue-moonlight" style={moonGlowStyle} />
      <ThreeNebulaGraphLayer
        className="mingyue-home-nebula"
        testId={testId}
        variantLabel="home-mingyue"
        patternPoints={moonPoints}
        patternMode="preset"
        usePatternColors={false}
        knowledgeAnchors={EMPTY_ANCHORS}
        visibleRelations={EMPTY_RELATIONS}
        zoomLevel={zoomLevel}
        selectedNodeId=""
        vortexEnabled
        neuralPathEnabled={false}
        ambientPulses={false}
        maxLodTier="high"
        onLodChange={setLodInfo}
      />
      <div className="mingyue-home-vignette" />
    </div>
  );
};
