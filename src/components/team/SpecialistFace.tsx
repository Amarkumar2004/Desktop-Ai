'use client';

import React, { useEffect, useRef } from 'react';
import { dress, FACE_HEIGHT, FACE_WIDTH, FACE_FRAMES, PEOPLE_SHEET, personLook } from '@/lib/agentTeam/looks';

/** Head and shoulders are enough for a small picture. */
const SIDE = FACE_WIDTH;
const ABOVE_HEAD = 3;

let sheet: Promise<HTMLImageElement | null> | null = null;

/** Every face comes from the same small picture, so it is loaded only once. */
function loadSheet(): Promise<HTMLImageElement | null> {
  sheet ??= new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => {
      sheet = null;
      resolve(null);
    };
    image.src = PEOPLE_SHEET;
  });
  return sheet;
}

/** The face of a specialist, the same one as in Agent Town. */
export default function SpecialistFace({ id, size = 40, className = '' }: { id: string; size?: number; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let shown = true;
    void loadSheet().then((image) => {
      const context = canvas.current?.getContext('2d', { willReadFrequently: true });
      if (!shown || !image || !context) return;
      const look = personLook(id);
      context.clearRect(0, 0, SIDE, SIDE);
      context.drawImage(image, look.character * FACE_WIDTH * FACE_FRAMES, ABOVE_HEAD, SIDE, SIDE, 0, 0, SIDE, SIDE);
      const picture = context.getImageData(0, 0, SIDE, SIDE);
      dress(picture, look);
      context.putImageData(picture, 0, 0);
    });
    return () => { shown = false; };
  }, [id]);
  return (
    <canvas ref={canvas} width={SIDE} height={Math.min(SIDE, FACE_HEIGHT)} aria-hidden="true"
      className={`shrink-0 rounded-lg bg-stone-200 ${className}`} style={{ width: size, height: size, imageRendering: 'pixelated' }} />
  );
}
