import { Quality, clamp } from '../types';

export interface Settings {
  quality: Quality;
  qualityNum: number;
  shadows: boolean;
  ssao: boolean;
  bloom: boolean;
  motionBlur: boolean;
  dof: boolean;
  particleDensity: number;
  trafficDensity: number;
  maxPixelRatio: number;
  renderScale: number;
  pixelBudgetMpx: number;
  textureCap: number;
  steering: number;
  masterVolume: number;
  music: boolean;
}

const PRESETS: Record<Quality, Omit<Settings, 'quality' | 'qualityNum' | 'renderScale' | 'masterVolume' | 'music' | 'steering'>> = {
  low:    { shadows: false, ssao: false, bloom: true,  motionBlur: false, dof: false, particleDensity: 0.4,  trafficDensity: 0.5, maxPixelRatio: 1.5, pixelBudgetMpx: 1.0, textureCap: 256 },
  medium: { shadows: true,  ssao: false, bloom: true,  motionBlur: true,  dof: false, particleDensity: 0.7,  trafficDensity: 0.8, maxPixelRatio: 1.75, pixelBudgetMpx: 1.8, textureCap: 512 },
  high:   { shadows: true,  ssao: true,  bloom: true,  motionBlur: true,  dof: false, particleDensity: 1.0,  trafficDensity: 1.0, maxPixelRatio: 2, pixelBudgetMpx: 2.4, textureCap: 2048 },
  ultra:  { shadows: true,  ssao: true,  bloom: true,  motionBlur: true,  dof: false,  particleDensity: 1.3,  trafficDensity: 1.0, maxPixelRatio: 2, pixelBudgetMpx: 2.6, textureCap: 4096 },
};

const ORDER: Quality[] = ['low', 'medium', 'high', 'ultra'];

function detectQuality(): Quality {
  if (typeof navigator === 'undefined') return 'high';
  let rendererStr = '';
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) rendererStr = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string;
    }
  } catch { /* ignore */ }
  const touch = matchMedia('(pointer: coarse)').matches;
  const mem = ((navigator as any).deviceMemory as number | undefined) ?? 8;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (touch && Math.min(window.innerWidth, window.innerHeight) <= 500) return 'low';
  if (/SwiftShader|Software|llvmpipe/i.test(rendererStr)) return 'low';
  if (cores <= 4 || mem <= 4) return 'medium';
  if (/Apple M[0-9]|RTX|Radeon RX|Arc A/i.test(rendererStr)) return 'ultra';
  return 'high';
}

export function createSettings(): Settings {
  const params = new URLSearchParams(location.search);
  let quality: Quality = detectQuality();
  const pref = (key:string) => {try {return localStorage.getItem('apex.'+key)} catch {return null}};
  const q = params.get('quality') || pref('quality');
  if (q && ORDER.includes(q as Quality)) quality = q as Quality;
  const preset = PRESETS[quality];
  const blur = pref('blur');
  return {
    quality,
    qualityNum: ORDER.indexOf(quality),
    ...preset,
    music: pref('music')!=='0',
    motionBlur: blur === null ? preset.motionBlur : blur === '1',
    renderScale: 1,
    steering: clamp(Number(pref('steering')) || 125, 75, 165),
    masterVolume: 0.52,
  };
}

/** Cap the device pixel ratio to the tier's megapixel budget. */
export function pixelRatioCeiling(s: Settings, cssW: number, cssH: number): number {
  const cssPx = Math.max(1, cssW * cssH);
  const ceiling = Math.sqrt((s.pixelBudgetMpx * 1e6) / cssPx);
  return clamp(Math.min(s.maxPixelRatio, ceiling), 0.75, s.maxPixelRatio);
}
