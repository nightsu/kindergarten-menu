import {
  Frown,
  Laugh,
  Meh,
  ShieldAlert,
  Smile,
  type LucideIcon,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { Badge } from '@/components/arc/badge/badge';
import type { DietaryMatchResult, DietaryVerdict } from '@kabu-menu/shared';
import styles from './PreferenceGlyph.module.css';

export interface PreferenceGlyphProps {
  match: DietaryMatchResult;
  size?: 'sm' | 'md';
}

type FaceVerdict = Exclude<DietaryVerdict, 'neutral' | 'allergy'>;

const FACE_VERDICT_META: Record<
  FaceVerdict,
  { Icon: LucideIcon; toneClass: string }
> = {
  liked: { Icon: Laugh, toneClass: styles.toneLiked ?? '' },
  maybe_liked: { Icon: Smile, toneClass: styles.toneMaybeLiked ?? '' },
  maybe_disliked: { Icon: Meh, toneClass: styles.toneMaybeDisliked ?? '' },
  disliked: { Icon: Frown, toneClass: styles.toneDisliked ?? '' },
};

export const POPOVER_MARGIN = 8;
export const POPOVER_GAP = 6;
export const POPOVER_FLIP_THRESHOLD = 56;

export function computeClampedPopoverStyle(
  rect: Pick<DOMRect, 'left' | 'top' | 'bottom' | 'width'>,
  viewportWidth: number,
  viewportHeight: number,
  popoverWidth: number,
): CSSProperties {
  const vw = viewportWidth || 375;
  const popWidth = popoverWidth || Math.min(240, Math.round(vw * 0.72));
  const centerX = rect.left + rect.width / 2;
  const clampedLeft = Math.max(
    POPOVER_MARGIN,
    Math.min(centerX - popWidth / 2, vw - POPOVER_MARGIN - popWidth),
  );
  const placeBelow = rect.top < POPOVER_FLIP_THRESHOLD;

  if (placeBelow) {
    return {
      left: `${Math.round(clampedLeft)}px`,
      top: `${Math.round(rect.bottom + POPOVER_GAP)}px`,
    };
  }
  const bottomOffset = Math.max(
    POPOVER_MARGIN,
    viewportHeight - rect.top + POPOVER_GAP,
  );
  return {
    left: `${Math.round(clampedLeft)}px`,
    bottom: `${Math.round(bottomOffset)}px`,
  };
}

export function buildPreferenceExplanation(match: DietaryMatchResult): string {
  const allergyText = match.allergy.matchedKeywords.join('、');
  const likedText = match.liked.matchedKeywords.join('、');
  const dislikeText = match.dislike.matchedKeywords.join('、');

  switch (match.verdict) {
    case 'allergy':
      return `过敏预警：含「${allergyText}」`;
    case 'liked':
      return `喜欢：命中「${likedText}」`;
    case 'maybe_liked':
      return `可能喜欢：爱吃「${likedText}」，含「${dislikeText}」（可挑出）`;
    case 'maybe_disliked':
      return `可能不喜欢：含「${dislikeText}」（虽有「${likedText}」）`;
    case 'disliked':
      return `不喜欢：命中「${dislikeText}」`;
    default:
      return '';
  }
}

export function PreferenceGlyph({ match, size = 'md' }: PreferenceGlyphProps) {
  const [open, setOpen] = useState(false);
  const [popoverStyle, setPopoverStyle] = useState<CSSProperties | undefined>(
    undefined,
  );
  const wrapRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLSpanElement>(null);
  const popoverId = useId();

  const updatePopoverPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    setPopoverStyle(
      computeClampedPopoverStyle(
        rect,
        window.innerWidth,
        window.innerHeight,
        popoverRef.current?.offsetWidth ?? 0,
      ),
    );
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    updatePopoverPosition();
  }, [open, updatePopoverPosition]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const timer = window.setTimeout(() => setOpen(false), 2800);
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      const inWrap = Boolean(wrapRef.current && target && wrapRef.current.contains(target));
      const inPopover = Boolean(
        popoverRef.current && target && popoverRef.current.contains(target),
      );
      if (!inWrap && !inPopover) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    const onReposition = () => updatePopoverPosition();
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onReposition, true);
    window.addEventListener('resize', onReposition);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onReposition, true);
      window.removeEventListener('resize', onReposition);
    };
  }, [open, updatePopoverPosition]);

  if (match.verdict === 'neutral') {
    return null;
  }

  const explanation = buildPreferenceExplanation(match);
  const iconSize = size === 'sm' ? 13 : 14;

  const popoverNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <span
            ref={popoverRef}
            id={popoverId}
            role="status"
            className={styles.popover}
            style={popoverStyle}
          >
            {explanation}
          </span>,
          document.body,
        )
      : null;

  if (match.verdict === 'allergy') {
    const rawAllergyText = match.allergy.matchedKeywords.join('、');
    const maxLen = size === 'sm' ? 10 : 12;
    const allergyText =
      rawAllergyText.length > maxLen
        ? `${rawAllergyText.slice(0, maxLen - 1)}…`
        : rawAllergyText;

    return (
      <span ref={wrapRef} className={styles.wrap} data-verdict="allergy">
        <button
          ref={triggerRef}
          type="button"
          className={styles.allergyTrigger}
          title={explanation}
          aria-label={`过敏 · ${rawAllergyText}`}
          aria-expanded={open}
          aria-describedby={open ? popoverId : undefined}
          onClick={() => setOpen((v) => !v)}
        >
          <Badge
            tone="danger"
            size={size}
            pill
            outline
            icon={
              <ShieldAlert
                size={size === 'sm' ? 11 : 12}
                strokeWidth={1.85}
              />
            }
          >
            {`过敏 · ${allergyText}`}
          </Badge>
        </button>
        {popoverNode}
      </span>
    );
  }

  const { Icon, toneClass } = FACE_VERDICT_META[match.verdict];

  return (
    <span ref={wrapRef} className={styles.wrap} data-verdict={match.verdict}>
      <button
        ref={triggerRef}
        type="button"
        className={[
          styles.glyphBtn,
          size === 'sm' ? styles.sizeSm : styles.sizeMd,
          toneClass,
        ]
          .filter(Boolean)
          .join(' ')}
        title={explanation}
        aria-label={explanation}
        aria-expanded={open}
        aria-describedby={open ? popoverId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon size={iconSize} strokeWidth={1.9} aria-hidden="true" />
      </button>
      {popoverNode}
    </span>
  );
}
