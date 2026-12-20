"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";

import type { CalendarSubscription } from "@/entities/calendar-subscription/types";
import { type Event, type EventVisibilityOverrideRule } from "@/entities/event/types";
import { formatClock, localDateOf } from "@/shared/lib/time";

import { useCalendarSubscriptions, type CalendarListItem } from "./useCalendarSubscriptions";

type SettingsPanelProps = {
  open: boolean;
  onClose: () => void;
  /** UserMenu の Google アカウント (= primary external account) の identifier (text)。 */
  primaryExternalAccountId: string | null;
  /**
   * Issue #229 / ADR 0056 §7: rules セクションで「どの繰り返し予定に対する方針か」を表示するために
   * events 一覧を渡す。`recurring_event_id` でひも付けて instance のタイトルを引く。
   */
  events: readonly Event[];
};

/**
 * 設定パネル (Issue #144)。modal 風のオーバーレイ + パネル。
 *
 * - 「カレンダー連携」セクションで Google calendar の subscribe / unsubscribe / auto_promote 切替を行う。
 * - subscription 一覧: 取り込み中の calendar (auto_promote の現在値も表示)。
 * - 候補一覧: Google API で取得した calendar list のうち、未 subscribe のもの。
 *
 * 取り込み中は disabled にして連打を防ぐ。primary calendar (= 初回 sync 時に lazy seed される
 * subscription、ADR 0052) も通常の操作対象として扱う (取り込み解除可)。
 * 候補との dedup は `external_calendar_id` の文字列比較。primary は Google API resolve した実 id
 * (= email) で保存しているため、Google calendarList の `id` とそのまま一致する (ADR 0052)。
 */
export function SettingsPanel({
  open,
  onClose,
  primaryExternalAccountId,
  events,
}: SettingsPanelProps) {
  const { subscriptionsQuery, calendarListQuery, subscribe, unsubscribe, toggleAutoPromote } =
    useCalendarSubscriptions();

  // open 切替時に candidates を再取得 (panel を一度閉じて開き直したら最新化される)。
  // useQuery の staleTime 30s で過剰な fetch は抑止。
  const subscriptions = useMemo(() => subscriptionsQuery.data ?? [], [subscriptionsQuery.data]);
  const subscribedCalendarIds = useMemo(
    () => new Set(subscriptions.map((s) => s.externalCalendarId)),
    [subscriptions],
  );
  const candidates = useMemo(
    () =>
      (calendarListQuery.data?.items ?? []).filter(
        (c) => !subscribedCalendarIds.has(c.id) && c.accessRole !== "freeBusyReader",
      ),
    [calendarListQuery.data, subscribedCalendarIds],
  );

  // ESC で閉じる
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const needsReauth = calendarListQuery.data?.needsReauth === true;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="設定"
      className="fixed inset-0 z-60 flex items-start justify-center bg-black/40 p-4 pt-[6vh]"
      onClick={onClose}
    >
      <div
        className="border-bg-divider bg-bg-elevated relative max-h-[80vh] w-full max-w-[560px] overflow-y-auto rounded-lg border p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-baseline justify-between gap-2">
          <h2 className="font-jp text-fg-emphasized text-[14px] font-semibold">設定</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="text-fg-muted hover:text-fg-emphasized text-[12px]"
          >
            閉じる
          </button>
        </div>

        <section aria-label="カレンダー連携" className="mt-2">
          <h3 className="text-fg-emphasized mb-2 text-[12px] font-semibold">カレンダー連携</h3>
          <p className="text-fg-muted mb-3 text-[11px] leading-relaxed">
            取り込み対象のカレンダーと、自動でタイムラインに表示するかを設定します。
          </p>

          {needsReauth ? (
            <div className="border-accent-amber/40 bg-accent-amber/10 text-fg-emphasized mb-3 rounded-md border px-3 py-2 text-[11px]">
              Google と連携し直してから一覧を取得してください。
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="text-fg-muted text-[11px] font-medium">取り込み中</div>
            {subscriptionsQuery.isLoading ? (
              <p className="text-fg-muted text-[11px]">読み込み中…</p>
            ) : subscriptions.length === 0 ? (
              <p className="text-fg-muted text-[11px]">まだ何も取り込んでいません。</p>
            ) : (
              <ul role="list" className="m-0 list-none space-y-1.5 p-0">
                {subscriptions.map((s) => (
                  <SubscriptionRow
                    key={s.id}
                    subscription={s}
                    onToggleAutoPromote={(value) =>
                      toggleAutoPromote.mutate({
                        subscriptionId: s.id,
                        autoPromoteToTimeline: value,
                      })
                    }
                    onUnsubscribe={() => unsubscribe.mutate(s.id)}
                    busy={
                      toggleAutoPromote.isPending || unsubscribe.isPending || subscribe.isPending
                    }
                  />
                ))}
              </ul>
            )}
          </div>

          <div className="mt-4 space-y-2">
            <div className="text-fg-muted text-[11px] font-medium">追加できるカレンダー</div>
            {calendarListQuery.isLoading ? (
              <p className="text-fg-muted text-[11px]">Google から取得中…</p>
            ) : candidates.length === 0 ? (
              <p className="text-fg-muted text-[11px]">追加できる候補はありません。</p>
            ) : (
              <ul role="list" className="m-0 list-none space-y-1.5 p-0">
                {candidates.map((c) => (
                  <CandidateRow
                    key={c.id}
                    item={c}
                    disabled={subscribe.isPending || !primaryExternalAccountId}
                    onSubscribe={(autoPromote) => {
                      if (!primaryExternalAccountId) return;
                      subscribe.mutate({
                        externalAccountId: primaryExternalAccountId,
                        externalCalendarId: c.id,
                        autoPromoteToTimeline: autoPromote,
                        displayName: c.summary ?? null,
                        color: c.backgroundColor ?? null,
                      });
                    }}
                  />
                ))}
              </ul>
            )}
          </div>
        </section>

        <RulesSection subscriptions={subscriptions} events={events} />
      </div>
    </div>
  );
}

function SubscriptionRow({
  subscription,
  onToggleAutoPromote,
  onUnsubscribe,
  busy,
}: {
  subscription: CalendarSubscription;
  onToggleAutoPromote: (value: boolean) => void;
  onUnsubscribe: () => void;
  busy: boolean;
}) {
  const [confirmingUnsubscribe, setConfirmingUnsubscribe] = useState(false);
  const label = subscription.displayName ?? subscription.externalCalendarId;
  return (
    <li className="border-bg-divider bg-bg-primary rounded-md border px-3 py-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div
            className="font-jp text-fg-emphasized truncate text-[12px] font-medium"
            title={label}
          >
            {label}
          </div>
          <div
            className="text-fg-muted mt-0.5 truncate text-[10px]"
            title={subscription.externalAccountIdentifier}
          >
            {subscription.externalAccountIdentifier}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <label className="text-fg-muted flex items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              checked={subscription.autoPromoteToTimeline}
              onChange={(e) => onToggleAutoPromote(e.target.checked)}
              disabled={busy}
              aria-label={`${label} を自動で予定化`}
            />
            <span>自動予定化</span>
          </label>
        </div>
      </div>
      <div className="mt-2 flex justify-end">
        {confirmingUnsubscribe ? (
          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-fg-muted">取り込み解除する?</span>
            <button
              type="button"
              onClick={() => {
                setConfirmingUnsubscribe(false);
                onUnsubscribe();
              }}
              disabled={busy}
              className="bg-accent-amber/80 text-bg-primary hover:bg-accent-amber rounded-sm px-2 py-0.5 text-[10px] font-medium disabled:opacity-60"
            >
              解除
            </button>
            <button
              type="button"
              onClick={() => setConfirmingUnsubscribe(false)}
              disabled={busy}
              className="border-bg-divider text-fg-muted hover:text-fg-emphasized rounded-sm border px-2 py-0.5 text-[10px]"
            >
              キャンセル
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmingUnsubscribe(true)}
            disabled={busy}
            className="text-fg-muted hover:text-accent-amber text-[10px] disabled:opacity-60"
          >
            取り込み解除
          </button>
        )}
      </div>
    </li>
  );
}

function CandidateRow({
  item,
  disabled,
  onSubscribe,
}: {
  item: CalendarListItem;
  disabled: boolean;
  onSubscribe: (autoPromote: boolean) => void;
}) {
  const [autoPromote, setAutoPromote] = useState(true);
  const label = item.summary ?? item.id;
  return (
    <li className="border-bg-divider bg-bg-primary rounded-md border px-3 py-2">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div
            className="font-jp text-fg-emphasized flex items-center gap-2 truncate text-[12px] font-medium"
            title={label}
          >
            {item.backgroundColor ? (
              <span
                aria-hidden
                className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: item.backgroundColor }}
              />
            ) : null}
            <span className="truncate">{label}</span>
            {item.primary ? (
              <span className="border-bg-divider text-fg-muted shrink-0 rounded-sm border px-1 text-[9px]">
                primary
              </span>
            ) : null}
          </div>
          {item.description ? (
            <div className="text-fg-muted mt-0.5 truncate text-[10px]" title={item.description}>
              {item.description}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <label className="text-fg-muted flex items-center gap-1.5 text-[10px]">
            <input
              type="checkbox"
              checked={autoPromote}
              onChange={(e) => setAutoPromote(e.target.checked)}
              disabled={disabled}
              aria-label={`${label} を自動で予定化`}
            />
            <span>自動予定化</span>
          </label>
          <button
            type="button"
            onClick={() => onSubscribe(autoPromote)}
            disabled={disabled}
            className="bg-accent-blue/90 text-bg-primary hover:bg-accent-blue rounded-sm px-2 py-0.5 text-[10px] font-medium disabled:opacity-60"
          >
            取り込む
          </button>
        </div>
      </div>
    </li>
  );
}

/**
 * Issue #229 / ADR 0056 §7: 系列 override の rule 一覧 + 単独削除導線。
 *
 * 「個別予定化の設定」が **事実 (instance reset)** を扱うのに対し、本セクションは
 * **方針 (rule reset)** を扱う。両者は別操作として並べる (ADR 0056 §7)。
 *
 * rule を削除しても既存 instance の visibility_override (= 事実) は変わらない。
 * 削除以降に取り込まれる新規 instance は default 動作 (subscription.auto_promote) に戻る。
 */
function RulesSection({
  subscriptions,
  events,
}: {
  subscriptions: CalendarSubscription[];
  events: readonly Event[];
}) {
  const queryClient = useQueryClient();
  const rulesQuery = useQuery({
    queryKey: ["calendar", "visibility-override-rules"],
    queryFn: async () => {
      const res = await fetch("/api/events/visibility-override-rules");
      if (!res.ok) throw new Error(`fetch_rules_failed: ${res.status}`);
      const body = (await res.json()) as { rules: EventVisibilityOverrideRule[] };
      return body.rules;
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (ruleId: string) => {
      const res = await fetch(`/api/events/visibility-override-rules/${ruleId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `delete_rule_failed: ${res.status}`);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["calendar", "visibility-override-rules"] });
    },
  });

  const subDisplayMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of subscriptions) {
      m.set(`${s.source}::${s.externalCalendarId}`, s.displayName ?? s.externalCalendarId);
    }
    return m;
  }, [subscriptions]);

  // ADR 0056: rule は recurring_event_id (= Google master id) を保持するが、タイトルは持たない。
  // events から (source, external_calendar_id, recurring_event_id) でひも付けて 1 件のタイトルを引く
  // (recurring 系列の全 instance はタイトル共通なので任意の 1 件で OK)。一致する instance が
  // ローカルに 1 件もない場合 (= Google 側で master が切れた孤立 rule) は recurring_event_id を
  // そのまま fallback 表示する。
  const recurringTitleMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const ev of events) {
      if (!ev.recurringEventId) continue;
      const key = `${ev.source}::${ev.externalCalendarId}::${ev.recurringEventId}`;
      if (!m.has(key)) m.set(key, ev.title);
    }
    return m;
  }, [events]);

  const rules = rulesQuery.data ?? [];
  const [error, setError] = useState<string | null>(null);

  const handleDelete = async (ruleId: string) => {
    setError(null);
    try {
      await deleteMutation.mutateAsync(ruleId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "ルールの削除に失敗しました");
    }
  };

  return (
    <section aria-label="繰り返し予定化のルール" className="border-bg-divider mt-6 border-t pt-4">
      <h3 className="text-fg-emphasized mb-2 text-[12px] font-semibold">繰り返し予定化のルール</h3>
      <p className="text-fg-muted mb-3 text-[11px] leading-relaxed">
        「これ以降」「すべて」を選んで保存した、繰り返し予定への方針一覧です。削除すると、以降に取り込まれる新しい予定は既定の動作に戻ります（既に取り込み済みの個別予定の状態は変わりません）。
      </p>

      {error ? (
        <div
          role="alert"
          className="text-accent-red mb-2 rounded-sm bg-[#ef444420] px-2 py-1.5 text-[11px]"
        >
          {error}
        </div>
      ) : null}

      {rulesQuery.isLoading ? (
        <p className="text-fg-muted text-[11px]">読み込み中…</p>
      ) : rules.length === 0 ? (
        <p className="text-fg-muted text-[11px]">登録されているルールはまだありません。</p>
      ) : (
        <ul role="list" className="m-0 list-none space-y-1.5 p-0">
          {rules.map((rule) => {
            const calendarLabel =
              subDisplayMap.get(`${rule.source}::${rule.externalCalendarId}`) ??
              rule.externalCalendarId;
            const scopeLabel =
              rule.scope === "all" ? "すべての繰り返し" : "これ以降の予定もまとめて";
            const valueLabel = rule.overrideValue === "shown" ? "予定化" : "予定化解除";
            const recurringTitle =
              recurringTitleMap.get(
                `${rule.source}::${rule.externalCalendarId}::${rule.recurringEventId}`,
              ) ?? "(ローカルに該当予定なし)";
            return (
              <li
                key={rule.id}
                className="border-bg-divider bg-bg-primary flex items-start gap-3 rounded-md border px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`font-jp rounded-[3px] border px-1 py-px text-[9px] ${
                        rule.overrideValue === "shown"
                          ? "border-accent-blue/40 text-accent-blue"
                          : "border-bg-divider text-fg-weak"
                      }`}
                    >
                      {valueLabel}
                    </span>
                    <span className="text-fg-faint truncate text-[10px]">{calendarLabel}</span>
                  </div>
                  <div
                    className="font-jp text-fg-emphasized mt-1 truncate text-[12px] font-medium"
                    title={recurringTitle}
                  >
                    {recurringTitle}
                  </div>
                  <div className="text-fg-weak mt-0.5 text-[10px]">
                    {scopeLabel}
                    {rule.scope === "this_and_following" && rule.fromStartTime
                      ? ` ・ ${localDateOf(rule.fromStartTime)} ${formatClock(rule.fromStartTime)} 以降`
                      : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center">
                  <button
                    type="button"
                    onClick={() => handleDelete(rule.id)}
                    disabled={deleteMutation.isPending}
                    className="border-bg-divider font-jp text-fg-subtle rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px] disabled:opacity-60"
                  >
                    ルール削除
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
