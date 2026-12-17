
import { RingExpansionScreen } from '../games/ring-expansion/ringExpansion';

export function RingExpansionPlayScreen({
  onExit,
}: {
  onExit: () => void;
}) {
  return <RingExpansionScreen onExit={onExit} />;
}
