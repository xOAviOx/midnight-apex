import * as THREE from 'three';
import type { Ctx } from '../types';

/**
 * Compile every program before the boot curtain lifts. Binding a 1x1 render
 * target first matters: three compiles the sRGB/tonemapped variants when the
 * target is the canvas, and the composer never uses those variants.
 */
export async function prewarm(ctx: Ctx): Promise<void> {
  const scratch = new THREE.WebGLRenderTarget(1, 1);
  try {
    ctx.renderer.setRenderTarget(scratch);
    await ctx.renderer.compileAsync(ctx.scene, ctx.camera);
    // One real render also builds the shadow maps and uploads all vertex buffers.
    ctx.renderer.render(ctx.scene, ctx.camera);
    ctx.renderer.setRenderTarget(null);
  } catch (e) {
    console.warn('[prewarm] compile failed', e);
    ctx.renderer.setRenderTarget(null);
  } finally {
    scratch.dispose();
  }
}
