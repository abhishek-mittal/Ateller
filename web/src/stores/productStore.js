// Product store — active product interaction state.
//
// Schema is exact, per __specs__/domains/svelte-ui.md "Zustand store schema"
// and __specs__/tasks/T011-product-cards.md: hoveredProductId,
// selectedProductId, activeCardLayer, setHovered, setSelected, setCardLayer,
// clearSelection.
//
// Three.js objects are NEVER stored here — only IDs and a layer-name string.
// CameraController (web/src/three/CameraController.js) is the sole writer:
// it calls setHovered/setSelected/setCardLayer/clearSelection in response to
// dwell timing and gesture engine intent events. ProductCard.svelte is the
// sole reader.
import { create } from "zustand";

export const useProductStore = create((set) => ({
  hoveredProductId: null, // product camera is resting on
  selectedProductId: null, // product in select/inspect state
  activeCardLayer: null, // 'initial' | 'detail' | 'deep'

  setHovered: (id) => set({ hoveredProductId: id }),
  setSelected: (id) => set({ selectedProductId: id }),
  setCardLayer: (layer) => set({ activeCardLayer: layer }),
  clearSelection: () => set({ selectedProductId: null, activeCardLayer: null }),
}));

export default useProductStore;
