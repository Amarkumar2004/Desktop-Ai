"use client";

import dynamic from "next/dynamic";

// The volume of the music and the window size are only known in the browser.
const AgentTownEmbed = dynamic(() => import("@/components/AgentTownEmbed"), { ssr: false });

/** The map of the team on a page of its own. */
export default function AgentTownPage() {
  return <AgentTownEmbed ownPage />;
}
