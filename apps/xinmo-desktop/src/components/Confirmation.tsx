import { createContext, useContext, useEffect, useRef } from "react";

export interface ConfirmationOptions {
  title: string;
  message: string;
  confirmLabel: string;
  destructive?: boolean;
  action: () => void | Promise<void>;
  choices?: Array<{
    label: string;
    destructive?: boolean;
    action: () => void | Promise<void>;
  }>;
}

export type ConfirmationRequester = (options: ConfirmationOptions) => void;

export const ConfirmationContext = createContext<ConfirmationRequester>(() => undefined);

export function useConfirmation(): ConfirmationRequester {
  return useContext(ConfirmationContext);
}

export function ConfirmationDialog({ options, busy, onCancel, onConfirm }: {
  options: ConfirmationOptions;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (action?: () => void | Promise<void>) => void;
}) {
  const confirmRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    confirmRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) onCancel();
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, onCancel]);
  return (
    <div className="confirmation-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) onCancel();
    }}>
      <section className="confirmation-dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirmation-title" aria-describedby="confirmation-message">
        <div>
          <span className="section-kicker">请确认</span>
          <h2 id="confirmation-title">{options.title}</h2>
          <p id="confirmation-message">{options.message}</p>
        </div>
        <footer>
          <button type="button" className="text-button is-secondary" onClick={onCancel} disabled={busy}>取消</button>
          {options.choices?.map((choice, index) => <button
            key={choice.label}
            ref={index === 0 ? confirmRef : undefined}
            type="button"
            className={choice.destructive ? "confirm-button is-destructive" : "confirm-button"}
            onClick={() => onConfirm(choice.action)}
            disabled={busy}
          >{choice.label}</button>)}
          {!options.choices && <button
            ref={confirmRef}
            type="button"
            className={options.destructive ? "confirm-button is-destructive" : "confirm-button"}
            onClick={() => onConfirm()}
            disabled={busy}
          >
            {options.confirmLabel}
          </button>}
        </footer>
      </section>
    </div>
  );
}
