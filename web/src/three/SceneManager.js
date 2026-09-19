// SceneManager — owns the entire Three.js scene graph. Nothing outside this
// module (and its siblings in /web/src/three/) touches the renderer, scene,
// camera, or any mesh. Public API (exact, per T009 task spec):
//
//   const scene = new SceneManager(canvasEl, containerEl)
//   await scene.loadSpace(spaceId)   // fetches config, builds scene
//   scene.dispose()                   // clean up renderer, remove listeners
//
// Init sequence (per task spec):
//   1. Create THREE.WebGLRenderer with settings from domain spec
//   2. Create THREE.CSS3DRenderer, append its DOM element over the canvas
//      (absolute positioned, pointer-events: none on the container)
//   3. Create perspective camera at navigation.defaultCameraPosition
//   4. Create CameraController, pass it the camera and navigation config
//   5. Call SpaceLoader.load(spaceConfig) to build the scene
//
// Render loop (exact, per task spec):
//   function animate() {
//     requestAnimationFrame(animate)
//     cameraController.update()
//     renderer.render(scene, camera)
//     css3dRenderer.render(css3dScene, camera)
//     cardPositioner.update(camera)
//     performanceMonitor.tick()
//   }
//
// Renderer init settings (per __specs__/domains/three-js-renderer.md
// "Renderer init" — exact values, never deviate):
//   antialias: true, alpha: false, powerPreference: 'high-performance'
//   pixelRatio capped at 2 (never exceed)
//   shadowMap enabled, type PCFSoftShadowMap
//   toneMapping ACESFilmicToneMapping, exposure 1.0
//   outputColorSpace SRGBColorSpace

import * as THREE from "three";
import { CSS3DRenderer } from "three/examples/jsm/renderers/CSS3DRenderer.js";
import { CameraController } from "./CameraController.js";
import { SpaceLoader } from "./SpaceLoader.js";
import { ProductLoader } from "./ProductLoader.js";
import { CardPositioner } from "./CardPositioner.js";
import { PerformanceMonitor } from "./PerformanceMonitor.js";

const PIXEL_RATIO_CAP = 2;

const IS_DEV =
  typeof import.meta !== "undefined" &&
  (import.meta.env?.VITE_DEV_MODE === true || import.meta.env?.DEV === true);

export class SceneManager {
  /**
   * @param {HTMLCanvasElement} canvasEl - WebGL canvas
   * @param {HTMLElement} containerEl - wraps the canvas; the CSS3DRenderer
   *   DOM element is appended here, absolutely positioned over the canvas
   * @param {object} [deps] - injectable dependencies for testing
   */
  constructor(canvasEl, containerEl, deps = {}) {
    this._canvasEl = canvasEl;
    this._containerEl = containerEl;
    this._deps = deps;

    this._scene = new THREE.Scene();
    this._css3dScene = new THREE.Scene();

    this._renderer = this._createRenderer(canvasEl, deps);
    this._css3dRenderer = this._createCSS3DRenderer(containerEl, deps);

    this._camera = null;
    this._cameraController = null;
    this._spaceLoader = deps.spaceLoader ?? new SpaceLoader({ productLoader: deps.productLoader ?? new ProductLoader() });
    this._cardPositioner = deps.cardPositioner ?? new CardPositioner();
    this._performanceMonitor = deps.performanceMonitor ?? new PerformanceMonitor(this._renderer);

    this._gestureEngine = deps.gestureEngine ?? null;

    this._animationFrameId = null;
    this._disposed = false;
    this._resizeHandler = () => this._handleResize();

    if (typeof window !== "undefined") {
      window.addEventListener("resize", this._resizeHandler);
    }
  }

  _createRenderer(canvasEl, deps) {
    if (deps.renderer) return deps.renderer;

    const renderer = new THREE.WebGLRenderer({
      canvas: canvasEl,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });

    const devicePixelRatio = typeof window !== "undefined" ? window.devicePixelRatio : 1;
    renderer.setPixelRatio(Math.min(devicePixelRatio, PIXEL_RATIO_CAP));

    const { width, height } = this._viewportSize();
    renderer.setSize(width, height, false);

    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    return renderer;
  }

  _createCSS3DRenderer(containerEl, deps) {
    const css3dRenderer = deps.css3dRenderer ?? new CSS3DRenderer();

    if (!deps.css3dRenderer) {
      const { width, height } = this._viewportSize();
      css3dRenderer.setSize(width, height);

      const el = css3dRenderer.domElement;
      el.style.position = "absolute";
      el.style.top = "0";
      el.style.left = "0";
      el.style.pointerEvents = "none";
    }

    // Appending to the container (and locking down pointer-events on both
    // the container and the CSS3D element) always happens, whether the
    // renderer was just created or injected — the container/overlay
    // relationship is independent of who constructed the renderer.
    if (containerEl) {
      containerEl.style.pointerEvents = "none";
      containerEl.appendChild(css3dRenderer.domElement);
    }

    return css3dRenderer;
  }

  _viewportSize() {
    if (this._containerEl && this._containerEl.clientWidth && this._containerEl.clientHeight) {
      return { width: this._containerEl.clientWidth, height: this._containerEl.clientHeight };
    }
    if (typeof window !== "undefined") {
      return { width: window.innerWidth, height: window.innerHeight };
    }
    return { width: 1, height: 1 };
  }

  _handleResize() {
    const { width, height } = this._viewportSize();

    if (this._camera) {
      this._camera.aspect = width / height;
      this._camera.updateProjectionMatrix();
    }

    const devicePixelRatio = typeof window !== "undefined" ? window.devicePixelRatio : 1;
    this._renderer.setPixelRatio(Math.min(devicePixelRatio, PIXEL_RATIO_CAP));
    this._renderer.setSize(width, height, false);
    this._css3dRenderer.setSize(width, height);
  }

  /**
   * Fetches the space config and builds the full scene: camera, camera
   * controller (wired to the gesture engine if one was provided), lights,
   * fog, bounds, and products.
   * @param {string} spaceId
   */
  async loadSpace(spaceId) {
    const config = await this._spaceLoader.fetchConfig(spaceId);
    const navigation = config.navigation ?? {};

    const { width, height } = this._viewportSize();
    const [px, py, pz] = navigation.defaultCameraPosition ?? [0, 1.6, 4];

    this._camera = new THREE.PerspectiveCamera(
      navigation.fovDefault ?? 60,
      width / height,
      0.1,
      1000
    );
    this._camera.position.set(px, py, pz);

    this._cameraController = new CameraController(this._camera, navigation, {
      productStore: this._deps.productStore,
    });

    if (this._gestureEngine) {
      this._cameraController.connect(this._gestureEngine);
    }

    const result = await this._spaceLoader.build(this._scene, config, {
      cameraController: this._cameraController,
    });

    // Dev mode: when no real products loaded, populate the scene with
    // placeholder geometry so pan/zoom/select are immediately visible.
    // CameraController.setRaycastTargets is then re-pointed at the dev
    // meshes so the pedestal accents become selectable like real products.
    if (IS_DEV && result.products.length === 0) {
      const { applyDevScene } = await import("./DevSceneBuilder.js");
      const added = applyDevScene(this._scene);
      if (added) {
        const devTargets = [];
        this._scene.traverse((obj) => {
          if (obj.userData?.isDevPedestal || obj.userData?.isDevHero) {
            devTargets.push(obj);
          }
        });
        this._cameraController.setRaycastTargets(devTargets);
      }
    }

    this.start();

    return result;
  }

  /** Starts the render loop (idempotent). */
  start() {
    if (this._animationFrameId != null || this._disposed) return;
    const animate = () => {
      this._animationFrameId = requestAnimationFrame(animate);
      this._cameraController?.update();
      if (this._camera) {
        this._renderer.render(this._scene, this._camera);
        this._css3dRenderer.render(this._css3dScene, this._camera);
        this._cardPositioner.update(this._camera);
      }
      this._performanceMonitor.tick();
    };
    animate();
  }

  /** Stops the render loop without disposing the renderer/scene. */
  stop() {
    if (this._animationFrameId != null) {
      cancelAnimationFrame(this._animationFrameId);
      this._animationFrameId = null;
    }
  }

  get scene() {
    return this._scene;
  }

  get css3dScene() {
    return this._css3dScene;
  }

  get camera() {
    return this._camera;
  }

  get cameraController() {
    return this._cameraController;
  }

  get cardPositioner() {
    return this._cardPositioner;
  }

  get performanceMonitor() {
    return this._performanceMonitor;
  }

  /** Cleans up the renderer, removes listeners, and stops the render loop. */
  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    this.stop();

    if (typeof window !== "undefined") {
      window.removeEventListener("resize", this._resizeHandler);
    }

    this._cameraController?.dispose();
    this._cardPositioner?.dispose();
    this._performanceMonitor?.dispose();

    this._scene.traverse((obj) => {
      obj.geometry?.dispose?.();
      if (Array.isArray(obj.material)) {
        obj.material.forEach((m) => m.dispose?.());
      } else {
        obj.material?.dispose?.();
      }
    });

    this._renderer.dispose();

    if (this._css3dRenderer?.domElement?.parentNode) {
      this._css3dRenderer.domElement.parentNode.removeChild(this._css3dRenderer.domElement);
    }
  }
}

export default SceneManager;
