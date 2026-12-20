import { X } from 'lucide-react';
import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { cn } from '@/lib/cn';
import styles from './tag-input.module.css';

export interface TagInputProps {
  label?: string;
  description?: string;
  placeholder?: string;
  value: string[];
  onValueChange: (next: string[]) => void;
  disabled?: boolean;
  className?: string;
}

function splitKeywords(raw: string): string[] {
  return raw
    .split(/[,，、\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function TagInput({
  label,
  description,
  placeholder = '输入后按回车添加',
  value,
  onValueChange,
  disabled = false,
  className,
}: TagInputProps) {
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const descId = description ? `${inputId}-desc` : undefined;

  const commitText = (raw: string) => {
    const incoming = splitKeywords(raw);
    if (incoming.length === 0) {
      setDraft('');
      return;
    }
    const existing = new Set(value);
    const next = [...value];
    for (const item of incoming) {
      if (!existing.has(item)) {
        existing.add(item);
        next.push(item);
      }
    }
    onValueChange(next);
    setDraft('');
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault();
      commitText(draft);
      return;
    }
    if (event.key === 'Backspace' && draft === '' && value.length > 0) {
      onValueChange(value.slice(0, -1));
    }
  };

  const removeAt = (index: number) => {
    onValueChange(value.filter((_, idx) => idx !== index));
  };

  return (
    <div className={cn(styles.field, className)}>
      {label ? (
        <label htmlFor={inputId} className={styles.label}>
          {label}
        </label>
      ) : null}

      <div
        className={styles.box}
        onClick={() => inputRef.current?.focus()}
      >
        {value.map((tag, idx) => (
          <span key={`${tag}-${idx}`} className={styles.tag}>
            <span className={styles.tagText}>{tag}</span>
            <button
              type="button"
              className={styles.removeBtn}
              aria-label={`移除 ${tag}`}
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                removeAt(idx);
              }}
            >
              <X size={12} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </span>
        ))}

        <input
          ref={inputRef}
          id={inputId}
          type="text"
          value={draft}
          disabled={disabled}
          placeholder={value.length === 0 ? placeholder : '继续输入…'}
          aria-describedby={descId}
          className={styles.input}
          onChange={(e) => {
            const val = e.target.value;
            if (/[,，、]/.test(val)) {
              commitText(val);
            } else {
              setDraft(val);
            }
          }}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (draft.trim()) {
              commitText(draft);
            }
          }}
        />
      </div>

      {description ? (
        <p id={descId} className={styles.description}>
          {description}
        </p>
      ) : null}
    </div>
  );
}
