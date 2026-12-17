import { RingExpansionScreen } from '../games/ring-expansion/ringExpansion';

export type RingExpansionPlayScreenProps = {
  onExit: () => void;
};

export function RingExpansionPlayScreen({ onExit }: RingExpansionPlayScreenProps) {
  return <RingExpansionScreen onExit={onExit} />;
}
