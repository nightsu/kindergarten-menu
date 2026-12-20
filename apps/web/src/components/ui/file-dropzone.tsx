import {
  AlertCircle,
  CheckCircle2,
  Image as ImageIcon,
  ImagePlus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { cn } from '@/lib/cn';
import { Button } from './button.js';
import styles from './file-dropzone.module.css';

export interface FileDropzoneItem {
  id: string;
  file?: File;
  preview?: string;
  name: string;
  size: number;
  status: 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
  retryable?: boolean;
}

export interface FileDropzoneProps {
  accept?: string;
  multiple?: boolean;
  maxFiles?: number;
  maxSize?: number;
  compactAt?: number;
  label?: string;
  description?: string;
  dropLabel?: string;
  note?: string;
  className?: string;
  onUpload: (
    item: FileDropzoneItem,
    helpers: { onProgress: (percent: number) => void; signal: AbortSignal },
  ) => Promise<void>;
}

let itemSeq = 0;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') {
    return true;
  }
  return target.closest('[contenteditable="true"]') !== null;
}

function createPreviewUrl(file: File): string | undefined {
  if (
    file.type.startsWith('image/') &&
    typeof URL !== 'undefined' &&
    typeof URL.createObjectURL === 'function'
  ) {
    return URL.createObjectURL(file);
  }
  return undefined;
}

function revokePreviewUrl(preview: string | undefined): void {
  if (
    preview &&
    typeof URL !== 'undefined' &&
    typeof URL.revokeObjectURL === 'function'
  ) {
    URL.revokeObjectURL(preview);
  }
}

export function FileDropzone({
  accept = 'image/*',
  multiple = false,
  maxFiles = 3,
  maxSize = 10 * 1024 * 1024,
  compactAt = 1,
  label = '拖放、点击选图或粘贴图片',
  description = '支持 JPG、PNG、WebP 图片',
  dropLabel = '松开即可上传',
  note,
  className,
  onUpload,
}: FileDropzoneProps) {
  const [items, setItems] = useState<FileDropzoneItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const previewsRef = useRef<Map<string, string>>(new Map());

  const cleanupItemResources = (id: string) => {
    controllersRef.current.get(id)?.abort();
    controllersRef.current.delete(id);
    const preview = previewsRef.current.get(id);
    if (preview) {
      revokePreviewUrl(preview);
      previewsRef.current.delete(id);
    }
  };

  const runUpload = (entry: FileDropzoneItem) => {
    controllersRef.current.get(entry.id)?.abort();
    const controller = new AbortController();
    controllersRef.current.set(entry.id, controller);

    const updateProgress = (percent: number) => {
      if (controller.signal.aborted) {
        return;
      }
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      setItems((prev) =>
        prev.map((it) =>
          it.id === entry.id ? { ...it, progress: clamped } : it,
        ),
      );
    };

    void onUpload(entry, {
      onProgress: updateProgress,
      signal: controller.signal,
    })
      .then(() => {
        if (controllersRef.current.get(entry.id) === controller) {
          controllersRef.current.delete(entry.id);
        }
        if (controller.signal.aborted) {
          return;
        }
        setItems((prev) =>
          prev.map((it) =>
            it.id === entry.id
              ? { ...it, status: 'done', progress: 100, error: undefined }
              : it,
          ),
        );
      })
      .catch((err) => {
        if (controllersRef.current.get(entry.id) === controller) {
          controllersRef.current.delete(entry.id);
        }
        if (controller.signal.aborted) {
          return;
        }
        const message =
          err instanceof Error ? err.message : '上传失败，请重试';
        setItems((prev) =>
          prev.map((it) =>
            it.id === entry.id
              ? { ...it, status: 'error', error: message, retryable: true }
              : it,
          ),
        );
      });
  };

  const enqueueFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const selected = multiple ? incoming.slice(0, maxFiles) : incoming.slice(0, 1);
    const created: FileDropzoneItem[] = [];

    for (const file of selected) {
      itemSeq += 1;
      const id = `file-${Date.now()}-${itemSeq}`;
      const preview = createPreviewUrl(file);
      if (preview) {
        previewsRef.current.set(id, preview);
      }

      if (file.size > maxSize) {
        const limitMb = Math.round(maxSize / (1024 * 1024));
        created.push({
          id,
          file,
          preview,
          name: file.name || '未命名图片',
          size: file.size,
          status: 'error',
          progress: 0,
          error: `图片超过 ${limitMb} MB 上限，请压缩后再试`,
          retryable: false,
        });
        continue;
      }
      created.push({
        id,
        file,
        preview,
        name: file.name || '剪贴板图片.png',
        size: file.size,
        status: 'uploading',
        progress: 5,
        retryable: true,
      });
    }

    setItems((prev) => {
      const next = multiple ? [...created, ...prev] : [...created];
      const kept = next.slice(0, multiple ? maxFiles : 1);
      const keptIds = new Set(kept.map((item) => item.id));
      for (const oldItem of prev) {
        if (!keptIds.has(oldItem.id)) {
          cleanupItemResources(oldItem.id);
        }
      }
      for (const newItem of created) {
        if (!keptIds.has(newItem.id)) {
          cleanupItemResources(newItem.id);
        }
      }
      return kept;
    });

    for (const entry of created) {
      if (entry.status === 'uploading') {
        runUpload(entry);
      }
    }
  };

  const enqueueFilesRef = useRef(enqueueFiles);
  enqueueFilesRef.current = enqueueFiles;

  // Support pasting screenshots directly from clipboard when dropzone is visible
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (
        !rootRef.current ||
        rootRef.current.closest('[hidden]') ||
        rootRef.current.offsetParent === null
      ) {
        return;
      }
      if (
        isEditableElement(event.target) ||
        isEditableElement(document.activeElement)
      ) {
        return;
      }
      const files = Array.from(event.clipboardData?.files ?? []).filter((f) =>
        f.type.startsWith('image/'),
      );
      if (files.length > 0) {
        enqueueFilesRef.current(files);
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  useEffect(() => {
    const controllers = controllersRef.current;
    const previews = previewsRef.current;
    return () => {
      for (const ctrl of controllers.values()) {
        ctrl.abort();
      }
      controllers.clear();
      for (const preview of previews.values()) {
        revokePreviewUrl(preview);
      }
      previews.clear();
    };
  }, []);

  const handleInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      enqueueFiles(e.target.files);
      e.target.value = '';
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files) {
      enqueueFiles(e.dataTransfer.files);
    }
  };

  const handleRemove = (id: string) => {
    cleanupItemResources(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleRetry = (item: FileDropzoneItem) => {
    if (!item.file || item.retryable === false) return;
    if (item.file.size > maxSize) {
      const limitMb = Math.round(maxSize / (1024 * 1024));
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: 'error',
                progress: 0,
                retryable: false,
                error: `图片超过 ${limitMb} MB 上限，请压缩后再试`,
              }
            : it,
        ),
      );
      return;
    }
    const retried: FileDropzoneItem = {
      ...item,
      status: 'uploading',
      progress: 5,
      error: undefined,
      retryable: true,
    };
    setItems((prev) => prev.map((it) => (it.id === item.id ? retried : it)));
    runUpload(retried);
  };

  const isCompact = items.length >= compactAt;

  return (
    <div
      ref={rootRef}
      className={cn(styles.wrap, className)}
      data-lego-dropzone="true"
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={label}
        className={cn(
          styles.dropzone,
          isCompact && styles.compact,
          dragging && styles.dragging,
        )}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <span className={styles.iconTile} aria-hidden="true">
          <ImagePlus size={isCompact ? 17 : 20} strokeWidth={2} />
        </span>
        <div>
          <p className={styles.label}>{dragging ? dropLabel : label}</p>
          {!isCompact && description ? (
            <p className={styles.description}>{description}</p>
          ) : null}
          {!isCompact && note ? <p className={styles.note}>{note}</p> : null}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          className={styles.hiddenInput}
          onChange={handleInputChange}
        />
      </div>

      {items.length > 0 ? (
        <ul className={styles.list} aria-label="已上传图片列表">
          {items.map((item) => (
            <li key={item.id} className={styles.item}>
              <div className={styles.itemTop}>
                <div className={styles.itemInfo}>
                  <span className={styles.thumb} aria-hidden="true">
                    {item.preview ? (
                      <img
                        src={item.preview}
                        alt=""
                        className={styles.thumbImg}
                      />
                    ) : (
                      <ImageIcon size={16} strokeWidth={1.9} />
                    )}
                  </span>
                  <div className={styles.itemMeta}>
                    <span className={styles.itemName}>{item.name}</span>
                    {item.status === 'uploading' ? (
                      <span className={styles.statusUploading}>
                        上传中 {item.progress}%
                      </span>
                    ) : item.status === 'done' ? (
                      <span className={styles.statusDone}>
                        <CheckCircle2
                          size={14}
                          strokeWidth={2.2}
                          aria-hidden="true"
                        />
                        已上传原图
                      </span>
                    ) : (
                      <span className={styles.statusError}>
                        <AlertCircle
                          size={14}
                          strokeWidth={2.2}
                          aria-hidden="true"
                        />
                        上传失败
                      </span>
                    )}
                  </div>
                </div>

                <div className={styles.itemActions}>
                  {item.status === 'error' &&
                  item.retryable !== false &&
                  Boolean(item.file) ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => handleRetry(item)}
                    >
                      <RotateCcw
                        size={13}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                      重试
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    iconOnly
                    aria-label={`移除 ${item.name}`}
                    onClick={() => handleRemove(item.id)}
                  >
                    <Trash2 size={14} strokeWidth={1.9} aria-hidden="true" />
                  </Button>
                </div>
              </div>

              {item.status === 'uploading' ? (
                <div className={styles.progressTrack} aria-hidden="true">
                  <div
                    className={styles.progressFill}
                    style={{ transform: `scaleX(${item.progress / 100})` }}
                  />
                </div>
              ) : null}

              {item.status === 'error' && item.error ? (
                <p className={styles.errorDetail} role="alert">
                  {item.error}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
