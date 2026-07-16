import { useCallback, useEffect, useState } from "react";
import { Eye, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { register, unregister } from "@tauri-apps/plugin-global-shortcut";
import { cancelCapture, isTauri } from "../lib/backend";

export function CaptureToast() {
  const [countdown, setCountdown] = useState(5);
  const [active, setActive] = useState(false);

  const cancel = useCallback(async () => {
    await cancelCapture();
    setActive(false);
    if (isTauri) await getCurrentWindow().hide();
  }, []);

  useEffect(() => {
    if (!isTauri) return;
    const cleanup = Promise.all([
      listen<number>("supervision://start", (event) => {
        setCountdown(event.payload);
        setActive(true);
      }),
      listen<number>("supervision://countdown", (event) => setCountdown(event.payload)),
      listen("supervision://finished", () => setActive(false)),
      listen("supervision://cancelled", () => setActive(false)),
    ]);
    return () => {
      void cleanup.then((listeners) => listeners.forEach((unlisten) => unlisten()));
    };
  }, [cancel]);

  useEffect(() => {
    if (!isTauri || !active) return;
    void register("Escape", cancel);
    return () => { void unregister("Escape"); };
  }, [active, cancel]);

  return (
    <main className="capture-toast" role="alert">
      <div className="capture-toast__icon"><Eye size={20} /></div>
      <div className="capture-toast__body">
        <strong>{countdown} 秒后截屏</strong>
        <span>仅保留活动摘要，原图随后删除</span>
      </div>
      <button className="icon-button" onClick={cancel} aria-label="取消截屏" title="取消截屏（Esc）">
        <X size={18} />
      </button>
      <div className="capture-toast__progress" style={{ transform: `scaleX(${countdown / 5})` }} />
    </main>
  );
}
