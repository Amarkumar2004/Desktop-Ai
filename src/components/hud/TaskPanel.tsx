"use client";

import type { TaskItem } from "@/types/game";
import { currentWork, runStatus } from "@/components/team/look";
import { openTeamTask } from "@/lib/agentTeam/client";
import { AGENT_COLOUR } from "@/lib/agentTeam/townSeats";
import { isFinished, type TeamRunSummary } from "@/lib/agentTeam/types";
import { formatRelativeTime } from "@/lib/constants";
import HudFlyout from "./HudFlyout";

function taskStatusLabel(status: TaskItem["status"]) {
  switch (status) {
    case "queued":
      return "queued";
    case "returning":
      return "returning";
    case "submitted":
      return "sending";
    case "stopped":
      return "stopped";
    default:
      return status;
  }
}

/** A task of the agent team, with how much of it is done. */
function TeamTask({ run }: { run: TeamRunSummary }) {
  const now = currentWork(run);
  const tone = isFinished(run.status) ? run.status : run.status === "queued" ? "queued" : "working";
  return (
    <button
      type="button"
      className="hud-list__item hud-list__item--button"
      onClick={() => openTeamTask(run.taskId)}
    >
      <span className="hud-list__top">
        <span className={`hud-status hud-status--${tone}`}>{runStatus(run).text}</span>
        <span>{formatRelativeTime(run.updatedAt)}</span>
      </span>
      <span className="hud-list__title">{run.title}</span>
      {now && (
        <span className="hud-list__now">
          <b style={{ color: AGENT_COLOUR[now.agent] }}>{now.agent}</b> {now.activity}
        </span>
      )}
      <span className="hud-progress">
        <span className="hud-progress__bar">
          <i style={{ width: `${run.progress}%` }} />
        </span>
        {run.progress}%
      </span>
    </button>
  );
}

export default function TaskPanel({
  tasks,
  runs,
  onNewTask,
}: {
  tasks: TaskItem[];
  runs: TeamRunSummary[];
  onNewTask: () => void;
}) {
  const active =
    runs.filter((run) => !isFinished(run.status)).length +
    tasks.filter((task) => ["running", "submitted", "queued", "returning"].includes(task.status))
      .length;
  const total = runs.length + tasks.length;

  return (
    <HudFlyout
      title="Tasks"
      subtitle={`${active} active / ${total} total`}
      headerAction={
        <button type="button" className="pixel-button hud-list__new" onClick={onNewTask}>
          New task
        </button>
      }
    >
      <div className="hud-list">
        {runs.map((run) => (
          <TeamTask key={run.taskId} run={run} />
        ))}
        {total === 0 ? (
          <div className="hud-empty">No tasks yet.</div>
        ) : (
          tasks.map((task) => (
            <div key={task.taskId} className="hud-list__item">
              <div className="hud-list__top">
                <span className={`hud-status hud-status--${task.status}`}>
                  {taskStatusLabel(task.status)}
                </span>
                <span>{formatRelativeTime(task.completedAt ?? task.createdAt)}</span>
              </div>
              <div className="hud-list__title">{task.message}</div>
            </div>
          ))
        )}
      </div>
    </HudFlyout>
  );
}
