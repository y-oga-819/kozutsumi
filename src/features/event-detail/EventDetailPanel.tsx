import { useState } from "react";

import type { UpdateEventInput } from "../../entities/event/gateway";
import { RecurringScopeModal } from "../../entities/event/RecurringScopeModal";
import {
  EVENT_SOURCE,
  type Event,
  type EventVisibilityOverride,
  type EventVisibilityOverrideScope,
} from "../../entities/event/types";
import { GoogleCalendarBadge } from "../../entities/event/GoogleCalendarBadge";
import { getProject } from "../../entities/project/projects";
import { useProjects } from "../../entities/project/ProjectsContext";
import {
  fmtDuration,
  formatAllDayRange,
  formatClock,
  isAllDayEvent,
  isDeadlineEvent,
  minutesOfDay,
  toDateTimeLocalInput,
} from "../../shared/lib/time";
import { renderMarkdown } from "../../shared/lib/markdown";

type EventDetailPanelProps = {
  event: Event;
  onClose: () => void;
  /**
   * `source === 'google_calendar'` のイベントで `project_id` を変更したい時に呼ぶ。
   * 未指定なら project_id 編集 UI も表示しない (省略可で既存呼び出しを壊さない)。
   */
  onChangeProject?: (id: string, projectId: string | null) => void;
  /**
   * `source === 'manual'` のイベントを編集する時に呼ぶ。`UpdateEventInput` 全体を渡す。
   * 未指定なら manual イベントの編集 UI も表示しない (テストや特殊呼び出しで省略可)。
   * ADR 0010 により google_calendar イベントは Google 側属性 read-only なので、
   * 本コールバックは manual のみで使用する。
   */
  onUpdate?: (id: string, patch: UpdateEventInput) => Promise<void> | void;
  /**
   * `source === 'manual'` のイベントを削除する時に呼ぶ。
   * 未指定なら削除ボタンを表示しない。
   * ADR 0010 により google_calendar イベントは UI から削除不可なので、本コール
   * バックを渡しても source='google_calendar' では削除ボタンを表示しない。
   */
  onDelete?: (id: string) => Promise<void> | void;
  /**
   * Issue #145 / ADR 0032 Layer 3: event 単位の予定化 override を切り替える。
   * 'shown' / 'hidden' 双方向の toggle のみ受け付ける (日常 UI で 'none' へは戻せない)。
   * 未指定なら toggle UI も表示しない (テストや特殊呼び出しで省略可)。
   */
  onSetVisibilityOverride?: (id: string, value: EventVisibilityOverride) => Promise<void> | void;
  /**
   * Issue #229 / ADR 0056: recurring event の系列 override (bulk apply + rule 永続化)。
   * scope='this_and_following' | 'all' のみ受け付ける ('single' は onSetVisibilityOverride を使う)。
   * 未指定なら recurring event でも 3 択 modal を出さず、既存挙動 (single 操作のみ) のままにする。
   */
  onSetRecurringVisibilityOverride?: (
    id: string,
    value: "shown" | "hidden",
    scope: Exclude<EventVisibilityOverrideScope, "single">,
  ) => Promise<void> | void;
  /**
   * 当該 event の calendar subscription の `auto_promote_to_timeline` 値。
   * `visibility_override='none'` のとき、effective visibility 計算に使う。
   * 不明 (subscription なし / manual) のときは true (= 既定で表示) として扱う。
   */
  subscriptionAutoPromote?: boolean;
};

export function EventDetailPanel({
  event,
  onClose,
  onChangeProject,
  onUpdate,
  onDelete,
  onSetVisibilityOverride,
  onSetRecurringVisibilityOverride,
  subscriptionAutoPromote = true,
}: EventDetailPanelProps) {
  const { projects, projectsById } = useProjects();
  const proj = event.projectId ? getProject(projectsById, event.projectId) : null;
  const evColor = proj ? proj.color : "#52525b";
  const evStart = minutesOfDay(event.startTime);
  const evEnd = minutesOfDay(event.endTime);
  const duration = evEnd - evStart;
  // ADR-0050: 終日 / ゼロ長 (締切系) は時刻 + duration の代わりに専用ラベルを出す。
  const isAllDay = isAllDayEvent(event);
  const isDeadline = !isAllDay && isDeadlineEvent(event);
  const isZoom = !!event.meetUrl?.includes("zoom");
  const meetLabel = event.meetUrl?.includes("zoom")
    ? "Zoom"
    : event.meetUrl?.includes("meet.google")
      ? "Google Meet"
      : "会議リンク";
  const isGoogleCalendar = event.source === EVENT_SOURCE.GOOGLE_CALENDAR;
  const isManual = event.source === EVENT_SOURCE.MANUAL;
  // ADR 0010: google_calendar イベントは project_id だけ kozutsumi 側で編集可。
  // onChangeProject が渡されている時のみ編集 UI を出す (テストや特殊呼び出しで省略可)。
  const canEditProject = isGoogleCalendar && !!onChangeProject;
  // ADR 0010: manual イベントだけが全フィールド編集 / 削除可。
  const canEdit = isManual && !!onUpdate;
  const canDelete = isManual && !!onDelete;
  const [editingProject, setEditingProject] = useState(false);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [visibilityPending, setVisibilityPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Issue #145 / ADR 0031 Layer 3: 現状の effective visibility を計算し、ボタン文言を決める。
  // - override='shown' → effective shown (default 逸脱 or default 一致は問わず表示中)
  // - override='hidden' → effective hidden
  // - override='none' → subscription.auto_promote に従う (manual / 未知 subscription は true 扱い)
  const canToggleVisibility = !!onSetVisibilityOverride && !editing;
  const effectiveShown =
    event.visibilityOverride === "shown"
      ? true
      : event.visibilityOverride === "hidden"
        ? false
        : subscriptionAutoPromote;
  const overrideActive = event.visibilityOverride !== "none";
  // ADR 0056: recurring instance かつ系列操作 callback が渡されているときだけ 3 択 modal を出す。
  // 単発 event (recurringEventId === null) や、callback 未指定 (テスト等) は従来の single 操作のみ。
  const supportsRecurringScope =
    !!onSetRecurringVisibilityOverride && event.recurringEventId !== null;
  const [scopeModalOpen, setScopeModalOpen] = useState(false);
  // modal 開閉中は target を保持 ('shown' / 'hidden' のどちらに倒す操作だったか)。
  const [pendingTargetValue, setPendingTargetValue] = useState<"shown" | "hidden">("shown");

  const handleToggleVisibility = async () => {
    if (visibilityPending || !onSetVisibilityOverride) return;
    const next: EventVisibilityOverride = effectiveShown ? "hidden" : "shown";
    if (supportsRecurringScope && (next === "shown" || next === "hidden")) {
      // ADR 0056 §6: default scope='single' を modal で明示選択させる。modal を開くだけで
      // この時点では DB を触らない。
      setPendingTargetValue(next);
      setScopeModalOpen(true);
      return;
    }
    setVisibilityPending(true);
    setError(null);
    try {
      await onSetVisibilityOverride(event.id, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "予定化の切替に失敗しました");
    } finally {
      setVisibilityPending(false);
    }
  };

  const handleScopeSelect = async (scope: EventVisibilityOverrideScope) => {
    if (visibilityPending) return;
    setVisibilityPending(true);
    setError(null);
    try {
      if (scope === "single") {
        await onSetVisibilityOverride!(event.id, pendingTargetValue);
      } else {
        await onSetRecurringVisibilityOverride!(event.id, pendingTargetValue, scope);
      }
      setScopeModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "予定化の切替に失敗しました");
    } finally {
      setVisibilityPending(false);
    }
  };

  // 編集フォームの draft 値。編集モードに入る時に event 値で初期化する。
  const [draftTitle, setDraftTitle] = useState(event.title);
  const [draftStart, setDraftStart] = useState(toDateTimeLocalInput(event.startTime));
  const [draftEnd, setDraftEnd] = useState(toDateTimeLocalInput(event.endTime));
  const [draftProjectId, setDraftProjectId] = useState(event.projectId ?? "");
  const [draftMeetUrl, setDraftMeetUrl] = useState(event.meetUrl ?? "");
  const [draftBody, setDraftBody] = useState(event.description ?? "");

  const startEdit = () => {
    setDraftTitle(event.title);
    setDraftStart(toDateTimeLocalInput(event.startTime));
    setDraftEnd(toDateTimeLocalInput(event.endTime));
    setDraftProjectId(event.projectId ?? "");
    setDraftMeetUrl(event.meetUrl ?? "");
    setDraftBody(event.description ?? "");
    setError(null);
    setEditing(true);
  };

  const cancelEdit = () => {
    setEditing(false);
    setError(null);
  };

  const submitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pending || !onUpdate) return;
    if (!draftTitle.trim()) {
      setError("タイトルは必須です");
      return;
    }
    if (!draftStart || !draftEnd) {
      setError("開始/終了時刻は必須です");
      return;
    }
    if (new Date(draftEnd).getTime() <= new Date(draftStart).getTime()) {
      setError("終了時刻は開始時刻より後にしてください");
      return;
    }
    setPending(true);
    setError(null);
    try {
      await onUpdate(event.id, {
        title: draftTitle.trim(),
        // datetime-local はローカル tz-naive 値。EventForm と揃えて `:00` を補完する。
        startTime: `${draftStart}:00`,
        endTime: `${draftEnd}:00`,
        projectId: draftProjectId || null,
        meetUrl: draftMeetUrl.trim() || null,
        description: draftBody,
      });
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存に失敗しました");
    } finally {
      setPending(false);
    }
  };

  const handleDelete = async () => {
    if (pending || !onDelete) return;
    if (!window.confirm(`イベント「${event.title}」を削除しますか?`)) return;
    setPending(true);
    setError(null);
    try {
      await onDelete(event.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "削除に失敗しました");
      setPending(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="イベント詳細"
      className="fixed inset-0 z-200 flex flex-col"
    >
      <div onClick={onClose} className="absolute inset-0 bg-black/60 backdrop-blur-xs" />
      <div
        className="animate-panel-slide-up bg-bg-surface relative mt-auto flex max-h-[85vh] flex-col rounded-t-2xl"
        style={{
          borderTop: `2px solid ${evColor}40`,
        }}
      >
        <div className="flex justify-center px-0 pt-2.5 pb-1">
          <div className="bg-bg-divider h-[3px] w-8 rounded-[2px]" />
        </div>

        {!editing ? (
          <>
            <div className="px-5 pt-2 pb-3">
              <div className="mb-2 flex items-center gap-2">
                {proj && <div className="h-2 w-2 rounded-full" style={{ background: evColor }} />}
                {proj && <span className="font-jp text-fg-subtle text-[10px]">{proj.name}</span>}
                {isAllDay ? (
                  <span className="text-fg-weak text-[10px] tabular-nums">
                    <span
                      aria-label="終日"
                      className="border-bg-divider font-jp text-fg-subtle mr-1.5 rounded-[3px] border px-1.5 py-px text-[10px]"
                    >
                      終日
                    </span>
                    {formatAllDayRange(event)}
                  </span>
                ) : isDeadline ? (
                  <span
                    aria-label={`${formatClock(event.startTime)} 締切`}
                    className="text-fg-weak text-[10px] tabular-nums"
                  >
                    ⏰ {formatClock(event.startTime)}
                  </span>
                ) : (
                  <span className="text-fg-weak text-[10px] tabular-nums">
                    {formatClock(event.startTime)}–{formatClock(event.endTime)} (
                    {fmtDuration(duration)})
                  </span>
                )}
                {isGoogleCalendar && <GoogleCalendarBadge size="md" />}
                <div className="flex-1" />
                {canDelete ? (
                  <button
                    type="button"
                    onClick={handleDelete}
                    disabled={pending}
                    className="border-accent-red/40 font-jp text-accent-red rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px] disabled:opacity-60"
                  >
                    削除
                  </button>
                ) : null}
                {canEdit ? (
                  <button
                    type="button"
                    onClick={startEdit}
                    disabled={pending}
                    className="border-bg-divider font-jp text-fg-subtle rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px] disabled:opacity-60"
                  >
                    編集
                  </button>
                ) : null}
              </div>
              <h2 className="font-jp text-fg-strong m-0 text-[16px] leading-[1.4] font-bold">
                {event.title}
              </h2>
            </div>

            {event.meetUrl && (
              <div className="px-5 pb-2">
                <a
                  href={event.meetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`font-jp inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] no-underline ${
                    isZoom
                      ? "text-accent-zoomFg border border-[#2D8CFF30] bg-[#2D8CFF20]"
                      : "text-accent-meetFg border border-[#00AC4730] bg-[#00AC4720]"
                  }`}
                >
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M10 2H14V6"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d="M14 2L8 8"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                    />
                    <path
                      d="M6 3H3V13H13V10"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                  {meetLabel}に参加
                </a>
              </div>
            )}

            {event.hasAttachments && (
              <div className="px-5 pb-2">
                <div className="bg-bg-elevated font-jp text-fg-muted flex items-center gap-1.5 rounded-[5px] px-2.5 py-[5px] text-[11px]">
                  <svg width="12" height="12" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M9 2H4V14H12V5L9 2Z"
                      stroke="#52525b"
                      strokeWidth="1.2"
                      strokeLinejoin="round"
                    />
                    <path d="M9 2V5H12" stroke="#52525b" strokeWidth="1.2" strokeLinejoin="round" />
                  </svg>
                  添付資料あり
                </div>
              </div>
            )}

            {canEditProject && (
              <div className="px-5 pb-2">
                <div className="flex items-center gap-2">
                  <span className="font-jp text-fg-weak text-[10px]">プロジェクト</span>
                  {editingProject ? (
                    <select
                      autoFocus
                      value={event.projectId ?? ""}
                      onChange={(e) => {
                        const next = e.target.value === "" ? null : e.target.value;
                        onChangeProject!(event.id, next);
                        setEditingProject(false);
                      }}
                      onBlur={() => setEditingProject(false)}
                      className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue flex-1 rounded-sm border px-2 py-1 text-[11px] outline-hidden"
                    >
                      <option value="">なし</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditingProject(true)}
                      className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-2 py-[3px] text-[10px]"
                    >
                      {proj ? proj.name : "未設定"} を変更
                    </button>
                  )}
                </div>
              </div>
            )}

            {canToggleVisibility ? (
              <div className="px-5 pb-2">
                <div className="flex items-center gap-2">
                  <span className="font-jp text-fg-weak text-[10px]">予定化</span>
                  <span
                    className={`font-jp rounded-[4px] border px-1.5 py-px text-[10px] ${
                      effectiveShown
                        ? "border-accent-blue/40 text-accent-blue"
                        : "border-bg-divider text-fg-weak"
                    }`}
                  >
                    {effectiveShown ? "予定化中" : "予定化解除中"}
                    {overrideActive ? "" : "（自動）"}
                  </span>
                  <div className="flex-1" />
                  <button
                    type="button"
                    onClick={handleToggleVisibility}
                    disabled={visibilityPending}
                    className="border-bg-divider font-jp text-fg-subtle rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px] disabled:opacity-60"
                  >
                    {effectiveShown ? "予定化解除" : "予定化する"}
                  </button>
                </div>
              </div>
            ) : null}

            {error ? (
              <div className="px-5 pb-2">
                <div
                  role="alert"
                  className="text-accent-red rounded-sm bg-[#ef444420] px-2 py-1.5 text-[11px]"
                >
                  {error}
                </div>
              </div>
            ) : null}

            <div className="bg-bg-border mx-5 h-px" />

            <div className="flex-1 overflow-auto px-5 pt-3 pb-6">
              {event.description ? (
                <div>{renderMarkdown(event.description)}</div>
              ) : (
                <div className="font-jp text-fg-faint py-5 text-center text-[12px] italic">
                  詳細なし
                </div>
              )}
              {isGoogleCalendar && (
                <div className="font-jp text-fg-faint mt-4 text-[10px] leading-[1.6]">
                  Google Calendar で編集した内容は次回同期で反映されます
                </div>
              )}
            </div>
          </>
        ) : (
          <form onSubmit={submitEdit} className="flex flex-col gap-3 px-5 pt-2 pb-6">
            <label className="flex flex-col gap-1">
              <span className="font-jp text-fg-weak text-[10px]">タイトル</span>
              <input
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                autoFocus
                className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue rounded-sm border px-3 py-2 text-[13px] outline-hidden"
              />
            </label>

            <div className="flex gap-2">
              <label className="flex flex-1 flex-col gap-1">
                <span className="font-jp text-fg-weak text-[10px]">開始</span>
                <input
                  type="datetime-local"
                  value={draftStart}
                  onChange={(e) => setDraftStart(e.target.value)}
                  className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue rounded-sm border px-3 py-2 text-[13px] outline-hidden"
                />
              </label>
              <label className="flex flex-1 flex-col gap-1">
                <span className="font-jp text-fg-weak text-[10px]">終了</span>
                <input
                  type="datetime-local"
                  value={draftEnd}
                  onChange={(e) => setDraftEnd(e.target.value)}
                  className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue rounded-sm border px-3 py-2 text-[13px] outline-hidden"
                />
              </label>
            </div>

            <label className="flex flex-col gap-1">
              <span className="font-jp text-fg-weak text-[10px]">プロジェクト (任意)</span>
              <select
                value={draftProjectId}
                onChange={(e) => setDraftProjectId(e.target.value)}
                className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue rounded-sm border px-3 py-2 text-[13px] outline-hidden"
              >
                <option value="">なし</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-jp text-fg-weak text-[10px]">会議URL (任意)</span>
              <input
                type="url"
                value={draftMeetUrl}
                onChange={(e) => setDraftMeetUrl(e.target.value)}
                className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue rounded-sm border px-3 py-2 text-[13px] outline-hidden"
                placeholder="https://meet.google.com/..."
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="font-jp text-fg-weak text-[10px]">本文 (任意, Markdown)</span>
              <textarea
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
                className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue min-h-[120px] resize-y rounded-sm border p-3 font-mono text-[12px] leading-[1.6] outline-hidden"
                placeholder="Markdownで詳細を入力..."
              />
            </label>

            {error ? (
              <div
                role="alert"
                className="text-accent-red rounded-sm bg-[#ef444420] px-2 py-1.5 text-[11px]"
              >
                {error}
              </div>
            ) : null}

            <div className="mt-1 flex justify-end gap-2">
              <button
                type="button"
                onClick={cancelEdit}
                className="border-bg-divider font-jp text-fg-subtle rounded-sm border bg-transparent px-3 py-1.5 text-[11px]"
              >
                キャンセル
              </button>
              <button
                type="submit"
                disabled={pending}
                className="bg-accent-blue font-jp text-fg-invert rounded-sm px-4 py-1.5 text-[11px] font-semibold disabled:opacity-60"
              >
                {pending ? "保存中..." : "保存"}
              </button>
            </div>
          </form>
        )}
      </div>
      {scopeModalOpen ? (
        <RecurringScopeModal
          targetValue={pendingTargetValue}
          pending={visibilityPending}
          onSelect={handleScopeSelect}
          onClose={() => setScopeModalOpen(false)}
        />
      ) : null}
    </div>
  );
}
