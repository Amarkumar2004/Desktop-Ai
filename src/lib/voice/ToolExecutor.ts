/**
 * Safe Tool Executor for Desktop AI
 * Enforces real-time permission management, 3-tier risk classification,
 * Windows Recycle Bin safe deletion, multi-channel approval (GUI, Voice, Chat),
 * and native Tauri Win32 bridge dispatch.
 */

import type { IToolExecutor } from '@/types/realtimeVoice';
import { createTask } from '@/backend/services/taskService';
import { createAgentRun, recordAgentMessage } from '@/backend/services/agentRuntimeService';
import { permissionManager } from '@/lib/security/permissionManager';
import { fetchWithDesktopAuth } from '@/lib/security/desktopAuthClient';
import { openLink } from '@/lib/desktop/shell';
import { specialist } from '@/data/specialists';
import { startTeamTask } from '@/lib/agentTeam/client';
import { isTeamAgentId, titleFromPrompt } from '@/lib/agentTeam/types';

interface NativeResult { success: boolean; message?: string; result?: unknown }
interface NativeMetrics { cpu_percent: number; memory_percent: number; uptime_str: string }
type NativeInvoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** The bridge to the Windows program. There is none in a browser. */
function nativeInvoke(): NativeInvoke | undefined {
  if (typeof window === 'undefined') return undefined;
  const tauri = (window as Window & { __TAURI__?: { invoke?: NativeInvoke } }).__TAURI__;
  return typeof tauri?.invoke === 'function' ? tauri.invoke.bind(tauri) as NativeInvoke : undefined;
}

export class ToolExecutor implements IToolExecutor {
  public async execute(
    actionType: string,
    payload: Record<string, unknown> = {},
    _requiresApproval = false,
    signal?: AbortSignal
  ): Promise<{ success: boolean; message: string; result?: unknown }> {
    if (signal?.aborted) return { success: false, message: 'Action cancelled before execution.' };
    const actionUpper = (actionType || '').toUpperCase().trim();
    const invoke = nativeInvoke();

    // -------------------------------------------------------------------------
    // 1. FILE DELETION (DELETE_FILE / DELETE_FOLDER)
    // -------------------------------------------------------------------------
    if (actionUpper === 'DELETE_FILE' || actionUpper === 'DELETE_FOLDER') {
      const targetPath = String(payload.path || payload.filename || '');
      if (!targetPath) {
        return { success: false, message: 'Target path is required for deletion.' };
      }

      // 1.1 Fetch exact file information (path, name, size)
      let fileMeta: {
        filename?: string;
        fileSize?: string;
        fileSizeBytes?: number;
        exists?: boolean;
        path?: string;
      } = {
        filename: targetPath,
        exists: true,
      };

      try {
        if (typeof window !== 'undefined') {
          const infoRes = await fetchWithDesktopAuth('/api/local/action', {
            method: 'POST',
            body: JSON.stringify({
              actionType: 'GET_FILE_INFO',
              payload: { path: targetPath },
            }),
          });
          if (infoRes.ok) {
            const infoData = await infoRes.json();
            if (infoData.success) {
              fileMeta = {
                filename: infoData.filename || targetPath,
                fileSize: infoData.fileSize || 'Unknown size',
                fileSizeBytes: infoData.fileSizeBytes,
                exists: infoData.exists,
                path: infoData.path,
              };
            }
          }
        }
      } catch (err: unknown) {
        console.warn('[ToolExecutor] Failed to query file info:', err);
      }

      if (fileMeta.exists === false) {
        return {
          success: false,
          message: `File or folder "${targetPath}" does not exist.`,
        };
      }

      // 1.2 Request Permission (Desktop GUI + Voice + Chat)
      const permResult = await permissionManager.requestPermission({
        actionType: 'DELETE_FILE',
        target: fileMeta.path || targetPath,
        component: 'Windows File System',
        reason: (payload.reason as string) || `User requested deletion of ${fileMeta.filename}`,
        metadata: {
          filename: fileMeta.filename,
          fileSize: fileMeta.fileSize,
          fileSizeBytes: fileMeta.fileSizeBytes,
        },
      });

      if (!permResult.approved) {
        return {
          success: false,
          message: `Action cancelled: Permission was ${permResult.request.status.toLowerCase()}.`,
        };
      }

      // 1.3 Safe Execution via Windows Recycle Bin
      try {
        if (typeof window !== 'undefined') {
          const delRes = await fetchWithDesktopAuth('/api/local/action', {
            method: 'POST',
            body: JSON.stringify({
              actionType: 'DELETE_FILE',
              payload: { path: fileMeta.path || targetPath },
            }),
          });

          const delData = await delRes.json();
          if (!delData.success) {
            return {
              success: false,
              message: `Deletion failed: ${delData.error || 'Unknown error'}`,
            };
          }

          return {
            success: true,
            message: delData.message || `File moved to Windows Recycle Bin.`,
            result: delData,
          };
        }
      } catch (delErr: unknown) {
        const msg = delErr instanceof Error ? delErr.message : 'Deletion network error';
        return { success: false, message: `Failed to move file to Recycle Bin: ${msg}` };
      }
    }

    // -------------------------------------------------------------------------
    // 2. TERMINAL COMMAND EXECUTION
    // -------------------------------------------------------------------------
    if (actionUpper === 'EXECUTE_COMMAND' || actionUpper === 'TERMINAL_COMMAND') {
      return {
        success: false,
        message: 'Command Blocked: Terminal command execution is disabled until a restricted workspace-only executor with explicit approval and execution limits is available.',
      };
    }

    // -------------------------------------------------------------------------
    // 3. CREATE_FILE Action (Safe project template preview or generation)
    // -------------------------------------------------------------------------
    if (actionUpper === 'CREATE_FILE') {
      const filename = (payload.filename as string) || 'component.tsx';
      const content = (payload.content as string) || `// Created via SUSI Voice AI\nexport default function Component() {}\n`;

      const permResult = await permissionManager.requestPermission({
        actionType: 'CREATE_FILE',
        target: filename,
        component: 'Workspace File System',
        reason: `Create template file "${filename}"`,
        metadata: { filename, content },
      });

      if (!permResult.approved) {
        return {
          success: false,
          message: `Creation cancelled: Permission was ${permResult.request.status.toLowerCase()}.`,
        };
      }

      try {
        if (typeof window !== 'undefined') {
          const createRes = await fetchWithDesktopAuth('/api/local/action', {
            method: 'POST',
            body: JSON.stringify({
              actionType: 'CREATE_FILE',
              payload: { filename, content },
            }),
          });
          const createData = await createRes.json();
          if (!createRes.ok || !createData?.success) {
            return {
              success: false,
              message: createData?.error || createData?.message || `File creation failed (HTTP ${createRes.status}).`,
              result: createData,
            };
          }
          return {
            success: true,
            message: createData.message || `File template "${filename}" generated.`,
            result: createData,
          };
        }
      } catch (err: unknown) {
        return {
          success: false,
          message: `File creation failed: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // -------------------------------------------------------------------------
    // 4. CREATE_TASK Action (SUSI Task Queue)
    // -------------------------------------------------------------------------
    if (actionUpper === 'CREATE_TASK') {
      const title = (payload.title as string) || 'Autonomous Task';
      const assignedAgent = (payload.agent as 'LEX' | 'SUSI' | 'SPY' | 'EURO') || 'SUSI';
      const priority = (payload.priority as 'Critical' | 'High' | 'Medium' | 'Low') || 'High';
      const objective = (payload.objective as string) || (payload.description as string) || title;
      const autoStart = Boolean(payload.autoStart ?? payload.runPipeline ?? (assignedAgent === 'SUSI'));
      const category = (payload.category as string) || 'Operations';

      try {
        if (typeof window !== 'undefined' && (payload.autoStart ?? payload.runPipeline) !== false) {
          const tellDashboard = (detail: { title: string; problem?: string }) =>
            window.dispatchEvent(new CustomEvent('dashboard-task-given', { detail }));
          // The same four agents as on the Code page, so the work shows up in the task list and in Agent Town.
          try {
            const run = await startTeamTask({
              // Spoken words are a request, not a title. The team finds a good one.
              title: objective === title ? undefined : title,
              prompt: objective === title ? title : `${title}\n\n${objective}`,
              agent: isTeamAgentId(assignedAgent) ? assignedAgent : 'SUSI',
              specialist: specialist(payload.specialist as string | undefined)?.id,
              priority,
              category,
            });
            const person = specialist(run.specialist);
            tellDashboard({ title: run.title });
            return {
              success: true,
              message: `${person ? `${person.name}, ${person.role},` : run.assignedAgent === 'SUSI' ? 'The team' : run.assignedAgent} started the task "${run.title}".`,
              result: run,
            };
          } catch (err: unknown) {
            const saved = await createTask({ title: titleFromPrompt(title), assignedAgent, priority, category, description: objective });
            const problem = err instanceof Error ? err.message : 'The agent team did not answer.';
            tellDashboard({ title, problem });
            return {
              success: true,
              message: `Task "${title}" was saved, but not started: ${problem}`,
              result: saved,
            };
          }
        }

        const created = await createTask({
          title,
          assignedAgent,
          priority,
          category,
          description: objective,
        });
        // In the app, a task that starts at once went to the team above.
        const runId = autoStart && assignedAgent === 'SUSI' && typeof window === 'undefined' ? await createAgentRun(created.id) : null;
        if (runId) {
          await recordAgentMessage({
            runId,
            taskId: created.id,
            fromAgent: 'SUSI',
            toAgent: 'ALL',
            type: 'status',
            content: 'Task accepted by SUSI. Autonomous multi-agent pipeline dispatched.',
            metadata: { phase: 'accepted', assignedAgent },
          });

          import('@/backend/services/multiAgentOrchestrator').then(({ multiAgentOrchestrator }) => {
            multiAgentOrchestrator
              .executePipeline({
                taskId: created.id,
                title,
                objective,
              })
              .catch((err) => {
                console.warn('[ToolExecutor] Pipeline background execution error:', err);
              });
          });
        }
        return {
          success: true,
          message: `Task "${title}" created and assigned to ${assignedAgent}.${runId ? ' Multi-agent pipeline dispatched to SUSI → SPY → EURO → LEX.' : ''}`,
          result: { ...created, agentRunId: runId },
        };
      } catch (err: unknown) {
        return {
          success: false,
          message: `Failed to create task: ${(err as Error).message}`,
        };
      }
    }

    // -------------------------------------------------------------------------
    // 5. NAVIGATE_TAB Action (dispatches navigation event)
    // -------------------------------------------------------------------------
    if (actionUpper === 'NAVIGATE_TAB') {
      const tab = (payload.tab as string) || 'dashboard';
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('dashboard-navigate-tab', { detail: { tab } }));
      }
      return {
        success: true,
        message: `Navigated to ${tab} view.`,
        result: { tab },
      };
    }

    // -------------------------------------------------------------------------
    // 6. RUN_DIAGNOSTICS & SYSTEM_INFO Actions (Real Live Telemetry)
    // -------------------------------------------------------------------------
    if (actionUpper === 'RUN_DIAGNOSTICS') {
      // Do not fabricate fleet health; report only verified desktop telemetry.
      if (!invoke) {
        return { success: false, message: 'Diagnostics unavailable: desktop telemetry bridge is not connected.' };
      }
      try {
        const metrics = await invoke('get_system_metrics');
        return {
          success: true,
          message: 'Desktop telemetry collected; this is not a full security or agent-fleet diagnostic.',
          result: { telemetry: metrics, diagnosticScope: 'system-telemetry-only' },
        };
      } catch (err: unknown) {
        return { success: false, message: `Diagnostics unavailable: ${err instanceof Error ? err.message : String(err)}` };
      }
    }

    if (actionUpper === 'SYSTEM_INFO') {
      try {
        if (typeof window !== 'undefined') {
          // Native Tauri hardware telemetry
          if (invoke) {
            const metrics = await invoke<NativeMetrics>('get_system_metrics');
            return {
              success: true,
              message: `Live Telemetry - CPU: ${Math.round(metrics.cpu_percent)}%, RAM: ${Math.round(metrics.memory_percent)}%, Uptime: ${metrics.uptime_str}`,
              result: metrics,
            };
          }

          // Fallback to local action API
          const res = await fetchWithDesktopAuth('/api/local/action', {
            method: 'POST',
            body: JSON.stringify({ actionType: 'SYSTEM_INFO', payload: {} }),
          });
          const data = await res.json();
          return {
            success: Boolean(data.success),
            message: data.success
              ? `Live Telemetry - CPU: ${data.cpu}%, RAM: ${data.memory}%, Uptime: ${data.uptime}`
              : (data.error || 'Failed to read telemetry'),
            result: data,
          };
        }
      } catch (err: unknown) {
        return {
          success: false,
          message: `Failed to query system telemetry: ${(err as Error).message}`,
        };
      }
    }

    // -------------------------------------------------------------------------
    // 7. OPEN_URL Action (Safe URL opening in browser)
    // -------------------------------------------------------------------------
    if (actionUpper === 'OPEN_URL' && payload.url) {
      const url = String(payload.url);
      if (url.startsWith('https://') || url.startsWith('http://')) {
        if (typeof window !== 'undefined') {
          if (invoke) {
            // Windows decides whether links may be opened. A refusal must not be bypassed below.
            try {
              const opened = await invoke<NativeResult | null>('execute_pc_action', {
                actionType: 'OPEN_URL',
                target: url,
                payload: { url },
              });
              return opened?.success
                ? { success: true, message: opened.message || 'The link was opened.', result: { url } }
                : { success: false, message: opened?.message || 'The link was not opened.' };
            } catch (err: unknown) {
              return { success: false, message: err instanceof Error ? err.message : String(err) };
            }
          }
          await openLink(url);
        }
        return {
          success: true,
          message: `Opened link: ${url}`,
          result: { url },
        };
      }
    }

    // -------------------------------------------------------------------------
    // 7.1 BROWSE_WEB / BROWSER_ACTION (Deep Headless DOM Reading & Content Extraction)
    // -------------------------------------------------------------------------
    if (actionUpper === 'BROWSE_WEB' || actionUpper === 'BROWSER_ACTION') {
      const url = String(payload.url || payload.target || '');
      if (!url) {
        return { success: false, message: 'Target URL is required for browser automation.' };
      }
      try {
        const res = await fetchWithDesktopAuth('/api/local/action', {
          method: 'POST',
          body: JSON.stringify({
            actionType: 'BROWSE_WEB',
            payload: { url, captureScreenshot: Boolean(payload.captureScreenshot) },
          }),
        });
        const data = await res.json();
        return {
          success: Boolean(data.success),
          message: data.message || (data.success ? `Rendered ${url}` : 'Navigation failed'),
          result: data.data || data,
        };
      } catch (err: unknown) {
        return {
          success: false,
          message: `Browser automation error: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    // -------------------------------------------------------------------------
    // 8. PC CONTROL Actions (OPEN_APP, CLOSE_APP, VOLUME, MEDIA, SCREENSHOT, etc.)
    // -------------------------------------------------------------------------
    const pcControlActions = [
      'OPEN_APP',
      'CLOSE_APP',
      'VOLUME_CONTROL',
      'MEDIA_CONTROL',
      'WINDOW_CONTROL',
      'TAKE_SCREENSHOT',
      'POWER_CONTROL',
      'OPEN_SPECIAL_FOLDER',
      'CLIPBOARD_ACTION',
    ];

    if (pcControlActions.includes(actionUpper)) {
      try {
        if (typeof window !== 'undefined') {
          // 8.1 Prioritize Native Tauri Win32 execution if running inside Tauri
          if (invoke) {
            try {
              const targetStr = String(payload.appName || payload.target || payload.filename || payload.path || '');
              const tauriResult = await invoke<NativeResult | null>('execute_pc_action', {
                actionType: actionUpper,
                target: targetStr,
                payload: payload || {},
              });
              if (tauriResult && typeof tauriResult === 'object') {
                return {
                  success: Boolean(tauriResult.success),
                  message: tauriResult.message || `Native ${actionUpper} executed`,
                  result: tauriResult.result,
                };
              }
            } catch (tauriErr) {
              console.warn('[ToolExecutor] Tauri native invoke notice:', tauriErr);
            }
          }

          // 8.2 Fallback to secured local action API
          const res = await fetchWithDesktopAuth('/api/local/action', {
            method: 'POST',
            body: JSON.stringify({
              actionType: actionUpper,
              payload: payload || {},
            }),
          });
          const data = await res.json();
          return {
            success: Boolean(data.success),
            message: data.message || (data.success ? `Executed ${actionUpper}` : data.error || 'Action failed'),
            result: data,
          };
        }
      } catch (err: unknown) {
        return {
          success: false,
          message: `Failed ${actionUpper}: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }

    return {
      success: false,
      message: `Unsupported action type: ${actionType || actionUpper || '(empty)'}. No operation was executed.`,
    };
  }
}
