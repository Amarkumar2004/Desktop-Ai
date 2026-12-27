/**
 * Approval Service & Multi-Channel Synchronizer
 * Bridges Desktop GUI Popup, Voice Assistant (Hindi & English), and Chat Interface.
 * Ensures an approval or denial in any one channel instantly synchronizes across all channels.
 */

import { permissionManager } from './permissionManager';
import { PermissionRequest, PermissionChannel } from './types';

// Keywords for voice recognition in Hindi & English
const AFFIRMATIVE_KEYWORDS = [
  'haan',
  'ha',
  'yes',
  'allow',
  'bhej do',
  'theek hai',
  'manzoor hai',
  'permission granted',
  'proceed',
  'approved',
  'ok kar do',
];

const NEGATIVE_KEYWORDS = [
  'nahi',
  'nahin',
  'na',
  'no',
  'not',
  'never',
  'deny',
  'cancel',
  'mat',
  'rok do',
  'rehne do',
  'reject',
  'disallow',
  'stop',
  'don\'t',
  'mana hai',
  'नहीं',
  'नही',
  'ना',
  'मत',
  'रोक दो',
  'रहने दो',
  'कैंसल',
  'कैंसिल',
  'रद्द',
  'मना है',
];

// Speech recognition writes Hindi replies in Devanagari with varying spellings.
function normalizeReply(transcript: string): string {
  return transcript.normalize('NFC').replace(/\u093C/g, '').replace(/ँ/g, 'ं').replace(/’/g, "'").toLowerCase().trim();
}

// "हां" or "ठीक है" must open the reply, so a passing mention never approves.
const HINDI_APPROVAL = /^(?:(?:जी|अरे|बिल्कुल)[\s,]+)?(?:हां|हा|यस|ओके|ठीक है|मंजूर है|अनुमति है|इजाजत है)(?=[\s,.!।]|$)/u;
// "कर दो" ends most commands ("volume kam kar do"), so it approves only on its own.
const BARE_APPROVAL = /^(?:karo|kar do|kar dijiye|जी|करो|कर दो|कर दीजिए|कर दीजिये|भेज दो)[\s,.!।]*$/u;

function containsKeyword(reply: string, keywords: string[]): boolean {
  return keywords.some((keyword) => new RegExp(`(^|[\\s,])${keyword}([\\s,.!।]|$)`, 'i').test(reply));
}

export class ApprovalService {
  /**
   * Evaluates spoken utterance against active permission request.
   * Returns true if utterance was recognized as a definitive decision.
   */
  public static handleVoiceInput(transcript: string): {
    handled: boolean;
    decision?: 'APPROVED' | 'DENIED';
    requestId?: string;
  } {
    const activeReq = permissionManager.getActiveRequest();
    if (!activeReq || activeReq.status !== 'PENDING') {
      return { handled: false };
    }

    if (!transcript || typeof transcript !== 'string') {
      return { handled: false };
    }

    const clean = normalizeReply(transcript);

    // Check for explicit rejection first
    if (containsKeyword(clean, NEGATIVE_KEYWORDS)) {
      console.log(`[ApprovalService] Voice DENIAL recognized: "${clean}"`);
      permissionManager.deny(activeReq.id, 'VOICE');
      return { handled: true, decision: 'DENIED', requestId: activeReq.id };
    }

    // Check for explicit approval
    const isAffirmative = containsKeyword(clean, AFFIRMATIVE_KEYWORDS)
      || HINDI_APPROVAL.test(clean) || BARE_APPROVAL.test(clean);

    if (isAffirmative) {
      console.log(`[ApprovalService] Voice APPROVAL recognized: "${clean}"`);
      permissionManager.approve(activeReq.id, 'VOICE');
      return { handled: true, decision: 'APPROVED', requestId: activeReq.id };
    }

    // Unclear speech, noise, or other speech -> DO NOT APPROVE!
    return { handled: false };
  }

  /**
   * Approve via Desktop GUI Popup
   */
  public static approveByGui(requestId: string): boolean {
    return permissionManager.approve(requestId, 'GUI');
  }

  /**
   * Deny via Desktop GUI Popup
   */
  public static denyByGui(requestId: string): boolean {
    return permissionManager.deny(requestId, 'GUI');
  }

  /**
   * Approve via Chat Card
   */
  public static approveByChat(requestId: string): boolean {
    return permissionManager.approve(requestId, 'CHAT');
  }

  /**
   * Deny via Chat Card
   */
  public static denyByChat(requestId: string): boolean {
    return permissionManager.deny(requestId, 'CHAT');
  }

  /**
   * Subscribe to active permission changes
   */
  public static onPermissionChange(
    callback: (req: PermissionRequest | null) => void
  ): () => void {
    return permissionManager.subscribe(callback);
  }
}
