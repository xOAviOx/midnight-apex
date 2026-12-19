import * as THREE from 'three';
import { EffectComposer } from 'postprocessing';
import { type Ctx, type System } from '../types';
import { pixelRatioCeiling, type Settings } from '../core/Settings';
import { PostFX } from './PostFX';

type Rung = 'hdr' | 'direct' | 'safe';

const SCALE_RUNGS = [1, 0.85, 0.72, 0.6, 0.5];

/**
 * Owns the WebGLRenderer and the effect composer. Resolution is governed by a
 * megapixel budget plus a rung ladder the frame loop can step down under load.
 */
export class RenderPipeline implements System {
  renderer!: THREE.WebGLRenderer;
  composer: EffectComposer | null = null;
  readonly post = new PostFX();

  private rung: Rung = 'hdr';
  private failCount = 0;
  private directFails = 0;
  private cssW = 1;
  private cssH = 1;
  private dynamicScale = 1;
  private msaa = 0;
  private measuredSeconds = 0;
  private samples = 0;
  private fastWindows = 0;
  private disposed = false;
  private ctx: Ctx | null = null;

  init(ctx: Ctx): void {
    this.ctx = ctx;
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
      depth: true,
      alpha: false,
      preserveDrawingBuffer: new URLSearchParams(location.search).has('debug'),
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = ctx.settings.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.info.autoReset = false;

    const host = document.getElementById('app');
    (host ?? document.body).appendChild(this.renderer.domElement);
    ctx.renderer = this.renderer;

    const lose = (e: Event) => { e.preventDefault(); console.warn('[render] context lost'); };
    this.renderer.domElement.addEventListener('webglcontextlost', lose);
    this.renderer.domElement.addEventListener('webglcontextrestored', () => {
      console.warn('[render] context restored — reloading');
      location.reload();
    });

    try {
      this.composer = new EffectComposer(this.renderer, {
        depthBuffer: true,
        stencilBuffer: false,
        multisampling: 0,
        frameBufferType: THREE.HalfFloatType,
      });
      this.post.build(ctx, this.composer);
      this.msaa = this.computeMsaa(ctx.settings);
      this.composer.multisampling = this.msaa;
    } catch (e) {
      console.error('[render] composer build failed, direct path', e);
      this.composer = null;
      this.rung = 'direct';
    }
  }

  private computeMsaa(s: Settings): number {
    if (s.ssao) return 0;               // the AO pass reads the input buffer as a texture
    if (s.qualityNum <= 0) return 0;
    if (s.qualityNum === 1) return 2;
    const ratio = this.renderer.getPixelRatio();
    return ratio < 1.5 ? 4 : 2;
  }

  resize(w: number, h: number): void {
    if (w < 16 || h < 16) return;
    this.cssW = w; this.cssH = h;
    if (this.ctx) this.applyRatio(this.ctx);
  }

  setDynamicScale(scale: number, ctx: Ctx): void {
    const clamped = THREE.MathUtils.clamp(scale, 0.4, 1);
    if (Math.abs(clamped - this.dynamicScale) < 0.01) return;
    this.dynamicScale = clamped;
    this.applyRatio(ctx);
  }

  get rungIndex(): number { return Math.max(0,SCALE_RUNGS.indexOf(this.dynamicScale)); }

  private adapt(ctx:Ctx,dt:number) {
    this.measuredSeconds+=dt;
    this.samples++;
    if(this.measuredSeconds<1.65)return;
    const fps=this.samples/this.measuredSeconds;
    this.samples=this.measuredSeconds=0;
    this.fastWindows=fps>=57?this.fastWindows+1:0;
    if(fps<42 && this.rungIndex<SCALE_RUNGS.length-1)
      this.setDynamicScale(SCALE_RUNGS[this.rungIndex+1],ctx);
    else if(this.fastWindows>=5 && this.rungIndex>0){
      this.fastWindows=0;
      this.setDynamicScale(SCALE_RUNGS[this.rungIndex-1],ctx);
    }
  }

  private applyRatio(ctx: Ctx): void {
    const ceiling = pixelRatioCeiling(ctx.settings, this.cssW, this.cssH);
    const dpr = window.devicePixelRatio || 1;
    const ratio = THREE.MathUtils.clamp(
      Math.min(dpr, ctx.settings.maxPixelRatio, ceiling) * this.dynamicScale, 0.4, 4);
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.cssW, this.cssH, false);
    this.composer?.setSize(this.cssW, this.cssH);
  }

  render(ctx: Ctx, dt: number): void {
    if (ctx.race.racing) this.adapt(ctx,dt);
    if (this.rung === 'hdr' && this.composer) {
      this.renderer.info.reset();
      try {
        this.post.sync(ctx, dt);
        this.composer.render(dt);
        this.failCount = 0;
        return;
      } catch (e) {
        this.failCount++;
        console.error('[render] composer frame failed', e);
        if (this.failCount >= 4) {
          console.warn('[render] degrading to direct');
          this.rung = 'direct';
        }
        return;
      }
    }
    if (this.rung === 'direct' || this.rung === 'safe') {
      this.renderer.info.reset();
      try {
        if (this.rung === 'safe') {
          if (!this.safeMat) {
            this.safeMat = new THREE.MeshLambertMaterial({ color: 0xb9b2a6 });
            ctx.scene.overrideMaterial = this.safeMat;
          }
        }
        this.renderer.render(ctx.scene, ctx.camera);
        this.directFails = 0;
      } catch (e) {
        this.directFails++;
        console.error('[render] direct frame failed', e);
        if (this.directFails >= 24) {
          this.rung = 'safe';
          ctx.scene.overrideMaterial = new THREE.MeshLambertMaterial({ color: 0xb9b2a6 });
        }
      }
    }
  }

  private safeMat: THREE.MeshLambertMaterial | null = null;

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.post.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
  }
}
