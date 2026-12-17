import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { PRIORITY_LABEL, STATUS_LABEL, TYPE_LABEL } from './api';

export const TypeChip = ({ t }: { t: string }) => <span class={`chip type-${t}`}>{TYPE_LABEL[t] ?? t}</span>;
export const StatusChip = ({ s }: { s: string }) => <span class={`chip st-${s}`}>{STATUS_LABEL[s] ?? s}</span>;
export const PriorityChip = ({ p }: { p: string | null }) => (p ? <span class={`chip pr-${p}`}>{PRIORITY_LABEL[p]}</span> : <span class="muted small">Not set</span>);

let toastSetter: ((t: { msg: string; error?: boolean } | null) => void) | null = null;
export function toast(msg: string, error = false) {
  toastSetter?.({ msg, error });
}
export function ToastHost() {
  const [t, setT] = useState<{ msg: string; error?: boolean } | null>(null);
  toastSetter = setT;
  useEffect(() => {
    if (!t) return;
    const id = setTimeout(() => setT(null), t.error ? 7000 : 5000);
    return () => clearTimeout(id);
  }, [t]);
  return t ? (
    <div class={`toast${t.error ? ' error' : ''}`} role={t.error ? 'alert' : 'status'} aria-live="polite">
      {t.msg}
    </div>
  ) : null;
}

/** Tracks the visual viewport so a full-screen phone form keeps its footer above the keyboard. */
export function useVisualViewportHeight() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const set = () => document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    set();
    vv.addEventListener('resize', set);
    vv.addEventListener('scroll', set);
    return () => {
      vv.removeEventListener('resize', set);
      vv.removeEventListener('scroll', set);
      document.documentElement.style.removeProperty('--vvh');
    };
  }, []);
}

export function useEscape(onEscape: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onEscape();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onEscape]);
}

export function Modal(props: { title: string; onClose: () => void; children: ComponentChildren; footer: ComponentChildren; labelId?: string }) {
  useVisualViewportHeight();
  useEscape(props.onClose);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('select, input, textarea')?.focus();
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = '';
    };
  }, []);
  const id = props.labelId ?? 'modal-title';
  return (
    <div class="overlay" onMouseDown={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
        <div class="modal-head">
          <h2 id={id} style={{ margin: 0 }}>
            {props.title}
          </h2>
          <button class="icon-btn" aria-label="Close" onClick={props.onClose}>
            ×
          </button>
        </div>
        {props.children}
        <div class="modal-foot">{props.footer}</div>
      </div>
    </div>
  );
}

export function Lightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  useEscape(onClose);
  return (
    <div class="lightbox" role="dialog" aria-modal="true" aria-label={alt} onClick={onClose}>
      <button class="icon-btn" aria-label="Close full-size view" onClick={onClose}>
        ×
      </button>
      <img src={src} alt={alt} onClick={(e) => e.stopPropagation()} />
    </div>
  );
}

export function Field(props: { label: string; required?: boolean; hint?: string; children: ComponentChildren }) {
  return (
    <label class="field">
      <span class={props.required ? 'req' : ''}>{props.label}</span>
      {props.children}
      {props.hint && <span class="hint">{props.hint}</span>}
    </label>
  );
}

export const personName = (name?: string | null, email?: string | null) => name || email || '';
