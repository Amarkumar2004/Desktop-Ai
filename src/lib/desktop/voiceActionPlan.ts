import { parseNativePcAction } from './consolePcActions';

/** Convert supported structured actions into the SAME permission-checked native queue. */
export function voiceActionsToPlan(actions: Array<{ type: string; payload?: Record<string, unknown> }>): string {
  if (!actions.length || actions.length > 20) throw new Error('Choose between 1 and 20 PC actions.');
  const quote = (value: unknown) => {
    if (typeof value !== 'string' || !value.trim() || value.length > 2000 || /[\r\n\0]/u.test(value)) throw new Error('The PC action has a missing or invalid target.');
    return JSON.stringify(value.trim());
  };
  return actions.map(({ type, payload = {} }) => {
    let label: string;
    switch (type) {
      case 'OPEN_APP':
        label = `open app ${quote(payload.appName ?? payload.target)}`;
        // Several steps in one name were not understood.
        if (/\s(?:then|phir|फिर)\s/iu.test(label)) throw new Error('This is not the name of an app.');
        break;
      case 'OPEN_URL': label = `open ${quote(payload.url ?? payload.target)}`; break;
      case 'OPEN_SPECIAL_FOLDER': label = `open folder ${quote(payload.folder)}`; break;
      case 'TAKE_SCREENSHOT': label = 'take a screenshot'; break;
      case 'CLIPBOARD_ACTION':
        if (payload.action !== 'read') throw new Error('Only reading the clipboard is supported here.');
        label = 'read clipboard'; break;
      case 'VOLUME_CONTROL':
        if (!['up', 'down', 'mute'].includes(String(payload.action))) throw new Error('Unsupported volume operation.');
        label = `volume ${payload.action}`; break;
      case 'MEDIA_CONTROL':
        if (!['play_pause', 'next', 'prev', 'previous'].includes(String(payload.action))) throw new Error('Unsupported media operation.');
        label = payload.action === 'play_pause' ? 'play music' : payload.action === 'next' ? 'next track' : 'previous track'; break;
      default: throw new Error(`This PC action is not supported yet: ${type}.`);
    }
    // Validate the entire plan before any step executes. No arbitrary commands.
    parseNativePcAction(label);
    return label;
  }).join(' then ');
}
