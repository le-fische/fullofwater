import * as THREE from 'three';

export class RearViewMirrorRenderer {
  private renderTarget: THREE.WebGLRenderTarget;
  private rearCamera: THREE.PerspectiveCamera;
  private screenMaterial: THREE.MeshBasicMaterial | null = null;
  private targetMesh: THREE.Mesh | null = null;
  private isEnabled = true;
  private frameCount = 0;
  private readonly width = 1024;
  private readonly height = 512;
  private msaaUpgraded = false;
  private activeSamples = 0;
  private readonly scratchRearOffset = new THREE.Vector3();
  private readonly scratchCamPos = new THREE.Vector3();
  private readonly scratchLookDir = new THREE.Vector3();
  private readonly scratchLookTarget = new THREE.Vector3();

  constructor() {
    // 1024x512 2:1 widescreen aspect ratio for sharp, crisp digital rear-view mirror
    this.renderTarget = this.createTarget(0);
    // Rear camera facing backward out the rear window (tight 220m frustum skips distant terrain)
    this.rearCamera = new THREE.PerspectiveCamera(65, this.width / this.height, 0.2, 220);
  }

  private createTarget(samples: number): THREE.WebGLRenderTarget {
    const rt = new THREE.WebGLRenderTarget(this.width, this.height, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      generateMipmaps: false,
      samples,
    });
    rt.texture.anisotropy = 8;
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.activeSamples = samples;
    return rt;
  }

  public getResolution(): { width: number; height: number; samples: number } {
    return {
      width: this.width,
      height: this.height,
      samples: this.activeSamples,
    };
  }

  /**
   * Bind a cockpit's rear-view screen mesh to receive the live rear-camera feed.
   */
  bindScreen(mesh: THREE.Mesh | null): void {
    this.targetMesh = mesh;
    if (mesh) {
      this.screenMaterial = new THREE.MeshBasicMaterial({
        map: this.renderTarget.texture,
      });
      mesh.material = this.screenMaterial;
    }
  }

  setEnabled(enabled: boolean): void {
    this.isEnabled = enabled;
  }

  /**
   * Render the rear-view feed before the main camera renders.
   */
  render(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    carPos: THREE.Vector3,
    carQuat: THREE.Quaternion,
    carRootGroup?: THREE.Group
  ): void {
    if (!this.isEnabled || !this.targetMesh) return;

    // Lazy upgrade to 4x WebGL2 MSAA so mirror barrier/kerb edges are smooth
    if (!this.msaaUpgraded && renderer.capabilities?.isWebGL2) {
      this.msaaUpgraded = true;
      const oldRT = this.renderTarget;
      this.renderTarget = this.createTarget(4);
      if (this.screenMaterial) {
        this.screenMaterial.map = this.renderTarget.texture;
        this.screenMaterial.needsUpdate = true;
      }
      oldRT.dispose();
    }

    // Alternate frame updates: 30-60 Hz mirror update rate saves 50% GPU/CPU geometry passes
    this.frameCount++;
    if (this.frameCount % 2 !== 0) return;

    this.scratchRearOffset.set(0, 1.05, -2.25).applyQuaternion(carQuat);
    this.scratchCamPos.copy(carPos).add(this.scratchRearOffset);
    this.rearCamera.position.copy(this.scratchCamPos);

    this.scratchLookDir.set(0, -0.04, -50).applyQuaternion(carQuat);
    this.scratchLookTarget.copy(this.scratchCamPos).add(this.scratchLookDir);
    this.rearCamera.lookAt(this.scratchLookTarget);

    if (carRootGroup) {
      carRootGroup.visible = false;
    }

    const currentRenderTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.renderTarget);
    renderer.render(scene, this.rearCamera);
    renderer.setRenderTarget(currentRenderTarget);

    if (carRootGroup) {
      carRootGroup.visible = true;
    }
  }

  dispose(): void {
    this.renderTarget.dispose();
    if (this.screenMaterial) {
      this.screenMaterial.dispose();
    }
  }
}
