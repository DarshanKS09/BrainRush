import { RingExpansionScreen } from '../games/ring-expansion/ringExpansion';

export function RingExpansionPlayScreen({ ctx, onExit }: { ctx: any; onExit: () => void }) {
  return <RingExpansionScreen ctx={ctx} onExit={onExit} />;
}