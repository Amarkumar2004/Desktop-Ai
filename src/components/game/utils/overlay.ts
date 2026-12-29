import type * as Phaser from "phaser";

const layers = new WeakMap<Phaser.Scene, HTMLElement>();

/** The place for plates, signs and bubbles that lie over the picture of a scene. */
export function overlayOf(scene: Phaser.Scene): HTMLElement {
  const known = layers.get(scene);
  if (known?.isConnected) return known;
  const layer = document.createElement("div");
  layer.className = "town-layer";
  const parent = scene.game.canvas.parentElement;
  if (parent) {
    parent.style.position = "relative";
    parent.append(layer);
  }
  const remove = () => {
    layer.remove();
    layers.delete(scene);
  };
  scene.events.once("shutdown", remove);
  scene.events.once("destroy", remove);
  layers.set(scene, layer);
  return layer;
}
