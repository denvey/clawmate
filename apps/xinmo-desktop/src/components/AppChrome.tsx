import { BellRing, X } from "lucide-react";
import type { SupervisionDeviationAlert } from "../types";

export function DeviationAlertBanner({
  alert,
  onReturnToTask,
  onDismiss,
}: {
  alert: SupervisionDeviationAlert;
  onReturnToTask: () => void;
  onDismiss: () => void;
}) {
  return (
    <section className="deviation-alert" role="alert" aria-live="assertive">
      <BellRing size={20} aria-hidden="true" />
      <div>
        <strong>检测到可能偏离“{alert.taskTitle}”</strong>
        <span>{alert.note}</span>
      </div>
      <button type="button" className="deviation-alert__return" onClick={onReturnToTask}>回到任务</button>
      <button type="button" className="deviation-alert__dismiss" onClick={onDismiss} aria-label="关闭偏离提醒">
        <X size={17} />
      </button>
    </section>
  );
}
