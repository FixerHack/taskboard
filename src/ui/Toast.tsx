import { useApp } from '../app/context';

export function Toast() {
  const toast = useApp((s) => s.toast);
  return (
    <div class="toast-region" role="status" aria-live="polite">
      {toast && <div class={`toast toast--${toast.kind}`}>{toast.text}</div>}
    </div>
  );
}
