import { RingExpansionScreen } from '../games/ring-expansion/ringExpansion';

export function RingExpansionPlayScreen({ ctx, sessionId, onExit }: { ctx: any; sessionId: string; onExit: () => void }) {
  return <RingExpansionScreen ctx={ctx} sessionId={sessionId} onExit={onExit} />;
}