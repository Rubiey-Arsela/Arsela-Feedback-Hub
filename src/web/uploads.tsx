import { useEffect, useRef, useState } from 'preact/hooks';
import { ApiError, uploadFile } from './api';

export interface UploadItem {
  key: string;
  file: File;
  preview: string;
  state: 'queued' | 'uploading' | 'done' | 'error' | 'rejected';
  pct: number;
  error?: string;
}

const IMAGE_TYPES = ['image/png', 'image/jpeg'];
const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm'];
export const ACCEPT = [...IMAGE_TYPES, ...VIDEO_TYPES].join(',');
export const isVideo = (type: string) => type.startsWith('video/');
export const DEFAULT_MAX_VIDEO = 50 * 1024 * 1024;

export function useUploads(maxCount: number, maxBytes: number, existingCount = 0, maxVideoBytes = DEFAULT_MAX_VIDEO) {
  const [items, setItems] = useState<UploadItem[]>([]);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  useEffect(() => () => itemsRef.current.forEach((i) => URL.revokeObjectURL(i.preview)), []);

  const update = (key: string, patch: Partial<UploadItem>) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  function add(files: FileList | File[]) {
    const accepted = itemsRef.current.filter((i) => i.state !== 'rejected').length + existingCount;
    let slots = maxCount - accepted;
    const next: UploadItem[] = [];
    for (const file of Array.from(files)) {
      const key = `${file.name}-${file.size}-${Math.random().toString(36).slice(2)}`;
      const preview = URL.createObjectURL(file);
      let error: string | undefined;
      const video = VIDEO_TYPES.includes(file.type);
      const limit = video ? maxVideoBytes : maxBytes;
      if (!video && !IMAGE_TYPES.includes(file.type)) error = 'Use a PNG or JPEG picture, or an MP4, MOV or WebM video';
      else if (file.size > limit) error = `Larger than ${(limit / 1048576).toFixed(0)} MB${video ? ' (keep clips short)' : ''}`;
      else if (slots <= 0) error = `Limit of ${maxCount} files reached`;
      else slots--;
      next.push({ key, file, preview, state: error ? 'rejected' : 'queued', pct: 0, error });
    }
    setItems((xs) => [...xs, ...next]);
  }

  function remove(key: string) {
    setItems((xs) => {
      const it = xs.find((x) => x.key === key);
      if (it) URL.revokeObjectURL(it.preview);
      return xs.filter((x) => x.key !== key);
    });
  }

  async function uploadOne(ref: string, it: UploadItem): Promise<boolean> {
    update(it.key, { state: 'uploading', pct: 0, error: undefined });
    try {
      await uploadFile(ref, it.file, (pct) => update(it.key, { pct }));
      update(it.key, { state: 'done', pct: 100 });
      return true;
    } catch (e) {
      update(it.key, { state: 'error', error: e instanceof ApiError ? e.message : 'Upload failed' });
      return false;
    }
  }

  /** Upload every queued or failed file, one at a time. Returns the number that failed. */
  async function uploadAll(ref: string): Promise<number> {
    let failed = 0;
    for (const it of itemsRef.current.filter((i) => i.state === 'queued' || i.state === 'error')) {
      if (!(await uploadOne(ref, it))) failed++;
    }
    return failed;
  }

  return { items, add, remove, uploadOne, uploadAll, setItems };
}

export function UploadList(props: { items: UploadItem[]; onRemove: (k: string) => void; onRetry?: (it: UploadItem) => void }) {
  if (!props.items.length) return null;
  return (
    <ul class="upload-list" aria-label="Pictures and videos to upload">
      {props.items.map((it) => (
        <li class="upload-item" key={it.key}>
          {it.state !== 'rejected' && (isVideo(it.file.type) ? <video src={it.preview} muted playsInline preload="metadata" /> : <img src={it.preview} alt="" />)}
          <div class="name">
            <div>{it.file.name}</div>
            {it.state === 'uploading' && (
              <div class="progress" role="progressbar" aria-valuenow={it.pct} aria-valuemin={0} aria-valuemax={100} aria-label={`Uploading ${it.file.name}`}>
                <span style={{ width: `${it.pct}%` }} />
              </div>
            )}
            {(it.state === 'error' || it.state === 'rejected') && <div style={{ color: 'var(--danger)' }}>{it.error}</div>}
            {it.state === 'done' && <div style={{ color: 'var(--ok)' }}>Uploaded</div>}
            {it.state === 'queued' && <div class="muted">{it.file.size > 1048576 ? `${(it.file.size / 1048576).toFixed(1)} MB` : `${(it.file.size / 1024).toFixed(0)} KB`}, ready</div>}
          </div>
          {it.state === 'error' && props.onRetry && (
            <button type="button" class="btn btn-sm" onClick={() => props.onRetry!(it)}>
              Retry
            </button>
          )}
          {it.state !== 'uploading' && it.state !== 'done' && (
            <button type="button" class="btn btn-sm btn-link" onClick={() => props.onRemove(it.key)} aria-label={`Remove ${it.file.name}`}>
              Remove
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

export function FilePickerButton({ onFiles, disabled }: { onFiles: (f: FileList) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={ACCEPT}
        multiple
        class="sr-only"
        aria-label="Choose pictures or videos"
        data-testid="file-input"
        onChange={(e) => {
          const f = (e.target as HTMLInputElement).files;
          if (f?.length) onFiles(f);
          (e.target as HTMLInputElement).value = '';
        }}
      />
      <button type="button" class="btn" disabled={disabled} onClick={() => input.current?.click()}>
        Add pictures or videos
      </button>
    </>
  );
}
