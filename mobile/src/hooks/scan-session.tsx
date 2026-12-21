import { useScan, type ScanController } from '@/hooks/use-scan';
import { createContext, use, useMemo, useState, type ReactNode } from 'react';

/**
 * One scan shared by the camera screen and the result sheet of the Scan tab. "Choose Photo" in the
 * sheet asks for the library once the sheet has closed, so the two never fight over the screen.
 */
export type ScanSession = ScanController & {
  pickAfterClose: boolean;
  setPickAfterClose: (on: boolean) => void;
};

const ScanContext = createContext<ScanSession | null>(null);

export function ScanProvider({ children }: { children: ReactNode }) {
  const scan = useScan();
  const [pickAfterClose, setPickAfterClose] = useState(false);
  const session = useMemo(
    () => ({ ...scan, pickAfterClose, setPickAfterClose }),
    [scan, pickAfterClose],
  );
  return <ScanContext value={session}>{children}</ScanContext>;
}

export function useScanSession(): ScanSession {
  const session = use(ScanContext);
  if (!session) throw new Error('useScanSession needs a ScanProvider (the Scan tab layout).');
  return session;
}
