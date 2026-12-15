/** One distinct icon per move label — quality is never shown by color alone. */
import {
  BookOpen,
  Check,
  CircleHelp,
  Crown,
  Lock,
  OctagonX,
  Sparkles,
  Star,
  ThumbsUp,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type { MoveLabel } from '../lib/types';
import { LABEL_COLORS } from '../lib/analysis';

/**
 * Every move label has its own icon, so meaning never depends on color alone.
 * This keeps the review readable for colorblind players: icon + text + color.
 */
export const LABEL_ICONS: Record<MoveLabel, LucideIcon> = {
  Brilliant: Sparkles,
  Great: Star,
  Best: Crown,
  Excellent: ThumbsUp,
  Good: Check,
  Book: BookOpen,
  Forced: Lock,
  Inaccuracy: CircleHelp,
  Mistake: TriangleAlert,
  Blunder: OctagonX,
};

export function LabelIcon({ label, size = 14 }: { label: MoveLabel; size?: number }) {
  const Icon = LABEL_ICONS[label];
  return (
    <span
      className="label-icon"
      style={{ color: LABEL_COLORS[label] }}
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon size={size} strokeWidth={2.4} aria-hidden="true" />
    </span>
  );
}
