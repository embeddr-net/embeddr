import React, { useEffect, useMemo, useRef, useState } from "react";

export interface ClockWidgetProps {
  /** Locale string for `toLocaleTimeString` (e.g. "en-AU"). Defaults to user locale. */
  locale?: string;
  /** Show seconds in addition to hours/minutes. */
  showSeconds?: boolean;
  className?: string;
  /** Injected by the plugin loader at mount. */
  api?: any;
}

const formatTime = (
  date: Date,
  locale?: string,
  showSeconds?: boolean,
): string =>
  date.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    second: showSeconds ? "2-digit" : undefined,
  });

export const ClockWidget: React.FC<ClockWidgetProps> = ({
  locale,
  showSeconds = false,
  className,
  api,
}) => {
  // `serverOffset` is the (server - client) delta in ms. We add it to
  // `Date.now()` each tick so the displayed time follows the server clock
  // even if the client drifts. Halving the round-trip latency is a best-
  // effort approximation, same as the legacy widget did.
  const [serverOffset, setServerOffset] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const calibratedRef = useRef(false);

  useEffect(() => {
    if (calibratedRef.current) return;
    if (!api?.lotus?.invoke) return;

    const calibrate = async () => {
      try {
        const start = Date.now();
        const resp = (await api.lotus.invoke("embeddr-time.get_time", {})) as
          | { timestamp_ms?: number }
          | undefined;
        const end = Date.now();
        const latency = (end - start) / 2;
        const serverMs = resp?.timestamp_ms;
        if (typeof serverMs === "number" && Number.isFinite(serverMs)) {
          setServerOffset(serverMs - (end - latency));
          calibratedRef.current = true;
        }
      } catch (err) {
        // Local time fallback — silent. The legacy widget did the same.
        if (typeof console !== "undefined") {
          console.warn("[embeddr-time] using local time fallback:", err);
        }
      }
    };

    void calibrate();
  }, [api?.lotus]);

  useEffect(() => {
    // Tick once per second when seconds are shown, once per minute otherwise.
    // Aligning the first tick to the next whole boundary keeps the display
    // from being visually off by up to ~999ms.
    const intervalMs = showSeconds ? 1000 : 60_000;
    let intervalId: number | undefined;
    const align = intervalMs - (Date.now() % intervalMs);
    const timeoutId = window.setTimeout(() => {
      setNow(new Date(Date.now() + serverOffset));
      intervalId = window.setInterval(
        () => setNow(new Date(Date.now() + serverOffset)),
        intervalMs,
      );
    }, align);
    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
  }, [serverOffset, showSeconds]);

  const label = useMemo(
    () => formatTime(now, locale, showSeconds),
    [now, locale, showSeconds],
  );

  return (
    <div
      className={
        className ||
        "flex items-center justify-center px-4 h-full text-[11px] font-mono tabular-nums text-muted-foreground hover:text-foreground transition-colors select-none cursor-default min-w-[90px]"
      }
      title={now.toString()}
    >
      <span className="leading-none">{label}</span>
    </div>
  );
};

export default ClockWidget;
