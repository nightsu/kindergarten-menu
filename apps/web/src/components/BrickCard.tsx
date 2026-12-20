import type { FormEventHandler, ReactNode } from 'react';
import styles from './BrickCard.module.css';

export type BrickTone =
  | 'yellow'
  | 'green'
  | 'red'
  | 'blue'
  | 'indigo'
  | 'neutral';

export type BrickVariant = 'brick' | 'hero' | 'compact' | 'plate';

export interface BrickCardProps {
  as?: 'section' | 'form';
  tone?: BrickTone;
  studs?: 0 | 2 | 3 | 4;
  variant?: BrickVariant;
  active?: boolean;
  header?: ReactNode;
  children: ReactNode;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  'aria-labelledby'?: string;
  'data-slot'?: string;
  onSubmit?: FormEventHandler<HTMLFormElement>;
}

const TONE_CLASS: Record<BrickTone, string> = {
  yellow: styles.toneYellow ?? '',
  green: styles.toneGreen ?? '',
  red: styles.toneRed ?? '',
  blue: styles.toneBlue ?? '',
  indigo: styles.toneIndigo ?? '',
  neutral: styles.toneNeutral ?? '',
};

const VARIANT_CLASS: Record<BrickVariant, string> = {
  brick: styles.variantBrick ?? '',
  hero: styles.variantHero ?? '',
  compact: styles.variantCompact ?? '',
  plate: styles.variantPlate ?? '',
};

export function BrickCard({
  as = 'section',
  tone = 'neutral',
  studs = 0,
  variant = 'brick',
  active = false,
  header,
  children,
  className,
  headerClassName,
  bodyClassName,
  'aria-labelledby': ariaLabelledBy,
  'data-slot': dataSlot,
  onSubmit,
}: BrickCardProps) {
  const showStuds = studs > 0 && tone !== 'neutral' && variant !== 'plate';
  const isPlateHeader = variant === 'plate' && Boolean(header);
  const rootClassName = [
    styles.card,
    TONE_CLASS[tone],
    VARIANT_CLASS[variant],
    showStuds ? styles.hasStuds : '',
    active ? styles.active : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const content = (
    <>
      {showStuds ? (
        <div className={styles.studs} aria-hidden="true">
          {Array.from({ length: studs }, (_, idx) => (
            <span key={idx} className={styles.stud} />
          ))}
        </div>
      ) : null}

      {header ? (
        <header
          data-brick-plate-header={isPlateHeader ? 'true' : undefined}
          className={[
            isPlateHeader ? styles.headPlate : styles.head,
            headerClassName ?? '',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {header}
        </header>
      ) : null}

      <div
        className={[styles.body, bodyClassName ?? '']
          .filter(Boolean)
          .join(' ')}
      >
        {children}
      </div>
    </>
  );

  const sharedDataAttrs = {
    'aria-labelledby': ariaLabelledBy,
    'data-slot': dataSlot,
    'data-brick-tone': tone,
    'data-brick-studs': String(showStuds ? studs : 0),
    'data-brick-variant': variant,
  };

  if (as === 'form') {
    return (
      <form {...sharedDataAttrs} onSubmit={onSubmit} className={rootClassName}>
        {content}
      </form>
    );
  }

  return (
    <section {...sharedDataAttrs} className={rootClassName}>
      {content}
    </section>
  );
}
