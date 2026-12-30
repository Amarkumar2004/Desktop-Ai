import { useSyncExternalStore } from 'react';
import { isNativeDesktop } from '@/lib/desktop/DesktopSetupGate';

const never = () => () => {};

/** Whether this is the Windows app. A browser can neither control nor measure the PC. */
export const useInApp = () => useSyncExternalStore(never, isNativeDesktop, () => false);
