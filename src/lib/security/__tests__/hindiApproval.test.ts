import { afterEach, describe, expect, it } from 'vitest';
import { ApprovalService } from '../approvalService';
import { permissionManager } from '../permissionManager';

function requestDeletion() {
  return permissionManager.requestPermission({ actionType: 'DELETE_FILE', target: 'sample.txt' });
}

afterEach(() => {
  const active = permissionManager.getActiveRequest();
  if (active) permissionManager.deny(active.id, 'GUI');
});

describe('spoken Hindi permission replies', () => {
  it.each(['हाँ', 'हां, कर दो।', 'जी हाँ', 'ठीक है', 'मंज़ूर है', 'कर दो', 'kar do', 'Yes, please.'])('approves %s', async (text) => {
    const outcome = requestDeletion();
    expect(ApprovalService.handleVoiceInput(text)).toMatchObject({ handled: true, decision: 'APPROVED' });
    expect((await outcome).approved).toBe(true);
  });

  it.each(['नहीं', 'नहीं, मत करो।', 'जी नहीं', 'हाँ, नहीं', 'रहने दो', 'nahin', 'do not allow', 'don’t allow it'])('denies %s', async (text) => {
    const outcome = requestDeletion();
    expect(ApprovalService.handleVoiceInput(text)).toMatchObject({ handled: true, decision: 'DENIED' });
    expect((await outcome).approved).toBe(false);
  });

  it.each(['वॉल्यूम कम कर दो', 'volume kam kar do', 'chrome open karo', 'हाँ?', 'आज मौसम ठीक है', 'मौसम कैसा है'])(
    'does not decide on %s', (text) => {
      void requestDeletion();
      expect(ApprovalService.handleVoiceInput(text).handled).toBe(false);
      expect(permissionManager.getActiveRequest()?.status).toBe('PENDING');
    },
  );
});
