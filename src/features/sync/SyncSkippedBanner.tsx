"use client";

import { useEffect, useState } from "react";

import type { SkippedEvent } from "@/entities/event/sync";

import { useDismissSkippedEvents, useSkippedEvents } from "./skippedEventsCache";

const REASON_LABEL: Record<SkippedEvent["reason"], string> = {
  invalid_time_range: "終了時刻が開始時刻と同じか前になっています",
  missing_time: "開始 / 終了時刻が設定されていません",
};

/**
 * 直近の sync で取り込みをスキップした予定があることを伝える永続バナー (Issue #219 続き)。
 *
 * - 同セッション中はキャッシュに skipped > 0 が残るので、ページ遷移しても表示が消えない
 * - リロード後は cache が空に戻るが、次の sync (lazy / 手動) で再投入される (β 案: in-session 永続)
 * - 「詳細」で dialog を開き、ユーザーが Google Calendar 側を直すための手がかりを提示する
 */
export function SyncSkippedBanner() {
  const skipped = useSkippedEvents();
  const dismiss = useDismissSkippedEvents();
  const [open, setOpen] = useState(false);

  if (skipped.length === 0) return null;

  return (
    <>
      <div
        role="alert"
        className="border-accent-amber/40 bg-accent-amber/10 text-fg-emphasized flex items-center gap-3 border-b px-4 py-2 text-[12px]"
      >
        <span className="flex-1">
          {skipped.length} 件の予定を取り込めませんでした (時刻情報が不正)
        </span>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="bg-accent-amber text-fg-invert rounded-sm px-3 py-1 text-[11px] font-medium transition-colors hover:opacity-90"
        >
          詳細
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="バナーを閉じる"
          className="text-fg-muted hover:text-fg-emphasized transition-colors"
        >
          ×
        </button>
      </div>
      <SyncSkippedDialog open={open} skipped={skipped} onClose={() => setOpen(false)} />
    </>
  );
}

type SyncSkippedDialogProps = {
  open: boolean;
  skipped: SkippedEvent[];
  onClose: () => void;
};

function SyncSkippedDialog({ open, skipped, onClose }: SyncSkippedDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="取り込めなかった予定"
      className="fixed inset-0 z-60 flex items-start justify-center bg-black/40 p-4 pt-[6vh]"
      onClick={onClose}
    >
      <div
        className="border-bg-divider bg-bg-elevated relative max-h-[80vh] w-full max-w-[560px] overflow-y-auto rounded-lg border p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-baseline justify-between gap-2">
          <h2 className="font-jp text-fg-emphasized text-[14px] font-semibold">
            取り込めなかった予定 ({skipped.length} 件)
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="text-fg-muted hover:text-fg-emphasized text-[12px]"
          >
            閉じる
          </button>
        </div>

        <p className="text-fg-muted mb-4 text-[11px] leading-relaxed">
          以下の予定は時刻情報が不正なため取り込めませんでした。Google
          カレンダー側で時刻を直してから再同期すると取り込まれます。
        </p>

        <ul className="flex flex-col gap-2">
          {skipped.map((s) => (
            <li
              key={`${s.externalCalendarId}:${s.externalId}`}
              className="border-bg-divider bg-bg-surface rounded-md border p-3 text-[12px]"
            >
              <div className="font-jp text-fg-emphasized text-[13px] font-medium">
                {s.title ?? "(タイトルなし)"}
              </div>
              <div className="text-fg-muted mt-1 text-[11px]">{REASON_LABEL[s.reason]}</div>
              <div className="text-fg-muted mt-1 truncate text-[10px]">
                カレンダー: {s.externalCalendarId}
              </div>
            </li>
          ))}
        </ul>

        <div className="mt-5 flex justify-end">
          <a
            href="https://calendar.google.com/"
            target="_blank"
            rel="noreferrer noopener"
            className="bg-bg-divider text-fg-emphasized hover:bg-bg-divider/70 rounded-sm px-3 py-1.5 text-[11px] font-medium transition-colors"
          >
            Google カレンダーを開く
          </a>
        </div>
      </div>
    </div>
  );
}
