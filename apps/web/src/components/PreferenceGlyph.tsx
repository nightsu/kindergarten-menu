import { ShieldAlert } from 'lucide-react';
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
import { Badge } from '@/components/ui/badge';
import type { DietaryMatchResult, DietaryVerdict } from '@kabu-menu/shared';
import styles from './PreferenceGlyph.module.css';

export interface PreferenceGlyphProps {
  match: DietaryMatchResult;
  size?: 'sm' | 'md';
}

type FaceVerdict = Exclude<DietaryVerdict, 'neutral' | 'allergy'>;

interface LegoMinifigFaceSpec {
  base: string;
  edge: string;
  studHighlight: string;
  ink: string;
}

const LEGO_FACE_PALETTE: Record<FaceVerdict, LegoMinifigFaceSpec> = {
  liked: {
    base: '#F23D6B',
    edge: '#B01642',
    studHighlight: '#FF9EB5',
    ink: '#FFFFFF',
  },
  maybe_liked: {
    base: '#2E9E5B',
    edge: '#1E7340',
    studHighlight: '#8CE6B0',
    ink: '#FFFFFF',
  },
  maybe_disliked: {
    base: '#F4B400',
    edge: '#BA8200',
    studHighlight: '#FFE58F',
    ink: '#382600',
  },
  disliked: {
    base: '#56667F',
    edge: '#374357',
    studHighlight: '#9AA9C2',
    ink: '#FFFFFF',
  },
};

function LegoPreferenceStudSvg({
  verdict,
  pixelSize,
}: {
  verdict: FaceVerdict;
  pixelSize: number;
}) {
  const palette = LEGO_FACE_PALETTE[verdict];

  return (
    <svg
      width={pixelSize}
      height={pixelSize}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      data-lego-face={verdict}
      className={styles.studSvg}
    >
      {/* Top LEGO Head Stud */}
      <rect x="9.5" y="1.5" width="9" height="4" rx="1.8" fill={palette.edge} />
      <rect x="9.5" y="1" width="9" height="3.2" rx="1.6" fill={palette.base} />
      <rect
        x="11"
        y="1.7"
        width="6"
        height="1"
        rx="0.5"
        fill={palette.studHighlight}
        opacity="0.8"
      />

      {/* 3D LEGO Minifig Head Block (extruded bottom lip + main face + top specular highlight) */}
      <rect x="3" y="6.5" width="22" height="19.5" rx="6.5" fill={palette.edge} />
      <rect x="3" y="4.5" width="22" height="19" rx="6.5" fill={palette.base} />
      <rect
        x="6.5"
        y="6.2"
        width="15"
        height="1.6"
        rx="0.8"
        fill="#FFFFFF"
        opacity={verdict === 'maybe_disliked' ? '0.45' : '0.34'}
      />

      {verdict === 'liked' ? (
        <>
          <path
            d="M8.2 13.2C9 11.4 11 11.4 11.8 13.2"
            stroke={palette.ink}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M16.2 13.2C17 11.4 19 11.4 19.8 13.2"
            stroke={palette.ink}
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M9.3 15.8H18.7C18.7 19.1 16.6 20.8 14 20.8C11.4 20.8 9.3 19.1 9.3 15.8Z"
            fill={palette.ink}
          />
        </>
      ) : verdict === 'maybe_liked' ? (
        <>
          <circle cx="10" cy="12.8" r="1.75" fill={palette.ink} />
          <circle cx="18" cy="12.8" r="1.75" fill={palette.ink} />
          <path
            d="M9.6 16.8C11.2 19.3 16.8 19.3 18.4 16.8"
            stroke={palette.ink}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </>
      ) : verdict === 'maybe_disliked' ? (
        <>
          <circle cx="10" cy="13" r="1.65" fill={palette.ink} />
          <circle cx="18" cy="13" r="1.65" fill={palette.ink} />
          <path
            d="M9 18.2C10.4 16.9 12.1 19.5 14 18.2C15.9 16.9 17.6 19.5 19 18.2"
            stroke={palette.ink}
            strokeWidth="2"
            strokeLinecap="round"
          />
        </>
      ) : (
        <>
          <path
            d="M8.4 11.1L11.6 12"
            stroke={palette.ink}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <path
            d="M19.6 11.1L16.4 12"
            stroke={palette.ink}
            strokeWidth="1.7"
            strokeLinecap="round"
          />
          <circle cx="10.2" cy="14.2" r="1.45" fill={palette.ink} />
          <circle cx="17.8" cy="14.2" r="1.45" fill={palette.ink} />
          <path
            d="M9.8 19.6C11.3 17.3 16.7 17.3 18.2 19.6"
            stroke={palette.ink}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}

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
      const inWrap = Boolean(
        wrapRef.current && target && wrapRef.current.contains(target),
      );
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
  const studPixelSize = size === 'sm' ? 24 : 27;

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

  return (
    <span ref={wrapRef} className={styles.wrap} data-verdict={match.verdict}>
      <button
        ref={triggerRef}
        type="button"
        className={[
          styles.glyphBtn,
          size === 'sm' ? styles.sizeSm : styles.sizeMd,
        ]
          .filter(Boolean)
          .join(' ')}
        title={explanation}
        aria-label={explanation}
        aria-expanded={open}
        aria-describedby={open ? popoverId : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        <LegoPreferenceStudSvg
          verdict={match.verdict}
          pixelSize={studPixelSize}
        />
      </button>
      {popoverNode}
    </span>
  );
}
