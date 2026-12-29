"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { DEFAULT_BGM_VOLUME } from "@/lib/constants";
import { loadBgmVolume, saveBgmVolume } from "@/lib/persistence";
import { followTalking } from "@/lib/voice/talking";

const BGM_SRC = "/audio/bgm.mp3";
/** While SUSI listens or talks, nobody should have to speak against the music. */
const WHILE_TALKING = 0.15;

function clampVolume(value: number) {
  if (!Number.isFinite(value)) return DEFAULT_BGM_VOLUME;
  return Math.min(1, Math.max(0, value));
}

let sharedAudio: HTMLAudioElement | null = null;

function getAudio(): HTMLAudioElement {
  if (!sharedAudio) {
    sharedAudio = new Audio(BGM_SRC);
    sharedAudio.loop = true;
    sharedAudio.preload = "auto";
  }
  return sharedAudio;
}

export interface BgmState {
  volume: number;
  setVolume: (percent: number) => void;
}

export function useBgm(): BgmState {
  const [volume, setVolume] = useState(() => clampVolume(loadBgmVolume()));
  const volumeRef = useRef(volume);
  const talkingRef = useRef(false);

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  useEffect(() => followTalking((talking) => {
    talkingRef.current = talking;
    getAudio().volume = volumeRef.current * (talking ? WHILE_TALKING : 1);
  }), []);

  useEffect(() => {
    const audio = getAudio();
    if (volume > 0) {
      audio.play().catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only run on mount
  }, []);

  useEffect(() => {
    if (volume <= 0) return;
    const audio = getAudio();
    if (audio.paused) {
      const unlock = () => {
        if (volumeRef.current > 0) audio.play().catch(() => {});
      };
      window.addEventListener("pointerdown", unlock, { once: true, passive: true });
      window.addEventListener("keydown", unlock, { once: true });
      return () => {
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("keydown", unlock);
      };
    }
  }, [volume]);

  const changeVolume = useCallback((percent: number) => {
    const v = clampVolume(percent / 100);
    setVolume(v);
    saveBgmVolume(v);
    const audio = getAudio();
    audio.volume = v * (talkingRef.current ? WHILE_TALKING : 1);
    if (v > 0 && audio.paused) {
      audio.play().catch(() => {});
    }
  }, []);

  return { volume, setVolume: changeVolume };
}
