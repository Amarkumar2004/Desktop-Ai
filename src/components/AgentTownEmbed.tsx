"use client";

import "./hud/hud.css";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { StudioProvider } from "@/lib/store";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { GameErrorBoundary } from "@/components/game/GameErrorBoundary";
import ManagerWindow from "@/components/hud/ManagerWindow";
import MapControls from "@/components/hud/MapControls";
import { useTownRuntime } from "@/components/hud/useTownRuntime";

const PhaserGame = dynamic(() => import("@/components/game/PhaserGame"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center gap-2 bg-[#1a1814] font-mono text-xs text-amber-400">
      <span className="h-2.5 w-2.5 animate-ping rounded-full bg-amber-500 motion-reduce:animate-none" />
      Loading Agent Town
    </div>
  ),
});

/** The map of the team. With `ownPage` it fills the window, and the button for the small view leads back to SUSI. */
export default function AgentTownEmbed({ ownPage = false }: { ownPage?: boolean }) {
  const router = useRouter();
  const [enlarged, setEnlarged] = useState(false);
  const large = ownPage || enlarged;
  useTownRuntime();

  useEffect(() => {
    if (!enlarged) return;
    // Asked before the window over the map gets the key, because the window is closed first.
    const press = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.querySelector('[role="dialog"]')) setEnlarged(false);
    };
    // The page behind the map does not scroll.
    const { overflow } = document.documentElement.style;
    document.documentElement.style.overflow = "hidden";
    window.addEventListener("keydown", press, true);
    return () => {
      document.documentElement.style.overflow = overflow;
      window.removeEventListener("keydown", press, true);
    };
  }, [enlarged]);

  return (
    <ErrorBoundary>
      <StudioProvider>
        <div
          className={`overflow-hidden bg-[#1a1814] ${large ? "fixed inset-0 z-50" : "relative h-full w-full rounded-xl"}`}
        >
          <div className="absolute inset-0">
            <GameErrorBoundary>
              <PhaserGame />
            </GameErrorBoundary>
          </div>
          <MapControls large={large} onResize={() => (ownPage ? router.push("/") : setEnlarged(!enlarged))} />
          <ManagerWindow />
        </div>
      </StudioProvider>
    </ErrorBoundary>
  );
}
