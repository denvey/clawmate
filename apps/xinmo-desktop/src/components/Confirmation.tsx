import { createContext, useContext, useEffect, useRef } from "react";
import type { AiSessionLaunchResult } from "../types";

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

export function offerAiLaunchCommand(result: AiSessionLaunchResult | undefined, confirm: ConfirmationRequester): void {
  if (!result || result.opened) return;
  const showCommand = (failed = false): void => confirm({
    title: "在终端继续 Claude Code",
    message: `${failed ? "复制失败，请手动选中命令复制，或重试复制。\n\n" : ""}${result.directoryKnown ? "在终端运行以下命令。" : "请先进入原工作目录，再在终端运行以下命令。"}\n\n${result.command}`,
    confirmLabel: "复制终端命令",
    action: async () => {
      try { await navigator.clipboard.writeText(result.command); }
      catch { showCommand(true); }
    },
  });
  showCommand();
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
          <p id="confirmation-message" style={{ whiteSpace: "pre-wrap", userSelect: "text" }}>{options.message}</p>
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
