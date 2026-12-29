"use client";

import { useEffect, useRef } from "react";
import { House, Maximize2, Minimize2, Minus, Plus, Volume2, VolumeX } from "lucide-react";
import { specialist } from "@/data/specialists";
import { DEFAULT_BGM_VOLUME } from "@/lib/constants";
import { gameEvents } from "@/lib/events";
import { useBgm } from "@/lib/useBgm";

/** All that lies over the map: the volume of the music, the zoom and the size of the map. */
export default function MapControls({ large, onResize }: { large: boolean; onResize: () => void }) {
  const { volume, setVolume } = useBgm();
  const percent = Math.round(volume * 100);
  /** What the button brings back after it has switched the music off. */
  const louder = useRef(DEFAULT_BGM_VOLUME * 100);

  const switchMusic = () => {
    if (percent) louder.current = percent;
    setVolume(percent ? 0 : louder.current);
  };

  // The Agents page links to somebody: /agent-town?agent=... Then the map shows the cabin of the department.
  useEffect(
    () =>
      gameEvents.on("town-ready", () => {
        const linked = specialist(new URLSearchParams(window.location.search).get("agent"));
        if (linked) gameEvents.emit("show-department", linked.section);
      }),
    [],
  );

  const sizeLabel = large ? "Small view" : "Full screen";
  return (
    <div className="map-controls" role="group" aria-label="Map">
      {/* The people on the map can only be reached with the mouse. This does the same for the keyboard. */}
      <button type="button" className="map-controls__task" onClick={() => gameEvents.emit("open-manager")}>
        Give the manager a task
      </button>
      <button
        type="button"
        aria-label={percent ? "Switch the music off" : "Switch the music on"}
        title={percent ? "Music off" : "Music on"}
        onClick={switchMusic}
      >
        {percent ? <Volume2 size={15} /> : <VolumeX size={15} />}
      </button>
      <input
        type="range"
        min={0}
        max={100}
        value={percent}
        aria-label="Volume of the music"
        title={`Volume ${percent}%`}
        onChange={(event) => setVolume(Number(event.target.value))}
      />
      <button type="button" aria-label="Further away" title="Smaller" onClick={() => gameEvents.emit("zoom-town", -1)}>
        <Minus size={15} />
      </button>
      <button type="button" aria-label="Closer" title="Bigger" onClick={() => gameEvents.emit("zoom-town", 1)}>
        <Plus size={15} />
      </button>
      <button
        type="button"
        aria-label="Show the whole house"
        title="Whole house"
        onClick={() => gameEvents.emit("show-department", null)}
      >
        <House size={15} />
      </button>
      <button type="button" aria-label={sizeLabel} title={sizeLabel} onClick={onResize}>
        {large ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
      </button>
    </div>
  );
}
