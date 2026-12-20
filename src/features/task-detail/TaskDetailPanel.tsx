import { useMemo, useState } from "react";
import type { LatestDecomposeLog } from "../../entities/action-log/gateway";
import type { DecomposeFailReason } from "../../entities/action-log/types";
import type { Event } from "../../entities/event/types";
import { getProject } from "../../entities/project/projects";
import { useProjects } from "../../entities/project/ProjectsContext";
import { useCorrectionFactors } from "../../entities/task/CorrectionFactorsContext";
import { correctEstimate } from "../../entities/task/correction";
import { TASK_SIZE_LABELS } from "../../entities/task/task-size";
import type { Task, TaskCategory, TaskSize } from "../../entities/task/types";
import { renderMarkdown } from "../../shared/lib/markdown";
import { isDone } from "../../shared/lib/task";
import { fmtDuration, formatRelativeTime } from "../../shared/lib/time";
import { TASK_CATEGORY_VALUES, TASK_SIZE_VALUES } from "../../shared/types/database";

export type TaskDetailPanelProps = {
  task: Task;
  events: Event[];
  /**
   * Issue #171 / ADR 0039: project 変更時の伝播モード判定 (親/子/単独) と影響件数表示に使う。
   * 渡されない場合は `[]` 扱い (= 単独タスクとして扱う、テスト / 旧呼び出し互換)。
   */
  tasks?: readonly Task[];
  /** 現在時刻 (ms)。依存イベントの相対時刻 / 候補絞り込みに使う。省略時は呼び出し時刻。 */
  now?: number;
  onClose: () => void;
  onUpdate: (id: string, body: string) => void;
  onToggleDone: (id: string) => void;
  onDelete?: (id: string) => void;
  /**
   * 依存イベント (`tasks.depends_on_event_id`) の更新。null は「依存なし」。
   * 未指定なら依存編集 UI も表示しない (テストや特殊呼び出しで省略可)。
   */
  onChangeDependency?: (id: string, eventId: string | null) => void;
  /**
   * `tasks.task_category` の override (ADR 0015 / #90)。AI 初期ラベルに対する
   * 人間の override で、暗黙的フィードバックとして `task_category_changed`
   * action_log に残る (logging は呼び出し側 = AppShell の責務)。
   * 未指定なら category 編集 UI を出さない (旧呼び出し / テスト互換)。
   */
  onChangeCategory?: (id: string, category: TaskCategory | null) => void;
  /**
   * 主観サイズ (`tasks.task_size`) の編集 (#170 / ADR 0038)。
   * AI 推定の estimated_minutes とは独立した軸で、ユーザーが「これくらい」と感じた
   * 粗いサイズ感を上書きできる。null は未設定。
   * 未指定なら size 編集 UI を出さない (旧呼び出し / テスト互換)。
   */
  onChangeSize?: (id: string, size: TaskSize | null) => void;
  /**
   * Issue #171 / ADR 0039: タスクの project_id 編集。
   * 親/子の場合は確認 dialog を経由してから callback が呼ばれる (伝播範囲を視認させる)。
   * 単独タスクの場合は dialog を挟まず即発火する (UX 軽さを優先)。
   * 伝播の atomic 担保 + action_log は呼び出し側 (useDashboardMutations) の責務。
   * 未指定なら project 編集 UI を出さない (旧呼び出し / テスト互換)。
   */
  onChangeProject?: (id: string, projectId: string | null) => void;
  /**
   * 完了条件 (`tasks.deliverable` / `done` / `first_step`) の編集 (ADR 0061 / 0066 / #246)。
   * AI 分解が初期値を言語化し、user が詳細パネルで上書きできる。3 項目はまとめて渡す
   * (フェイルソフトで空文字を許容、null は持たない)。
   * 未指定なら完了条件 UI を出さない (旧呼び出し / テスト互換)。
   */
  onChangeCompletionCriteria?: (
    id: string,
    criteria: { deliverable: string; done: string; firstStep: string },
  ) => void;
  /**
   * AI 分解の最新試行ログ (`task_decomposed` / `task_decompose_failed` /
   * `task_decompose_skipped` の最新 1 件)。なければ null。
   * 親が undefined を渡した場合は AI 分解情報エリアを描画しない (旧呼び出し互換)。
   */
  latestDecomposeLog?: LatestDecomposeLog | null;
  /** action_log fetch 中フラグ。spinner 表示判定に使う。 */
  isDecomposeLogLoading?: boolean;
  /** AI_ENABLED kill-switch。false のとき「AI 分解を実行」/「再実行」/「もっと細かく」を disable する (ADR 0021)。 */
  aiEnabled?: boolean;
  /**
   * 親タスクの「AI 分解を実行」/「再実行」押下時の callback。fire-and-forget で server に投げる。
   * task.parentTaskId が null (= 親自身) のときに有効。
   */
  onTriggerDecompose?: (id: string) => void;
  /**
   * Issue #121 / ADR 0027: 子タスクの「もっと細かく」(再分解) 押下時の callback。
   * task.parentTaskId が non-null (= 子) のときに有効。失敗時は再実行に該当する操作を
   * 同じ button が担う (子では 1 つのボタンで初回 / リトライを兼ねる)。
   */
  onTriggerResplit?: (id: string) => void;
};

export function TaskDetailPanel({
  task,
  events,
  tasks,
  now,
  onClose,
  onUpdate,
  onToggleDone,
  onDelete,
  onChangeDependency,
  onChangeCategory,
  onChangeSize,
  onChangeProject,
  onChangeCompletionCriteria,
  latestDecomposeLog,
  isDecomposeLogLoading,
  aiEnabled = true,
  onTriggerDecompose,
  onTriggerResplit,
}: TaskDetailPanelProps) {
  const { projects, projectsById } = useProjects();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(task.body || "");
  const [editingDep, setEditingDep] = useState(false);
  const [editingCategory, setEditingCategory] = useState(false);
  const [editingSize, setEditingSize] = useState(false);
  const [editingProject, setEditingProject] = useState(false);
  // 確認 dialog のペンディング状態 (mode != "single" のとき表示)。
  const [pendingProjectChange, setPendingProjectChange] = useState<{
    nextProjectId: string | null;
    mode: "with_children" | "with_siblings_and_parent";
    affectedCount: number;
  } | null>(null);
  // パネル open 時刻を「今」として固定する。パネル中に分跨ぎしても候補や相対時刻が
  // ばたつかないようにするのが目的 (相対時刻はあくまで判断補助)。
  const [openedAt] = useState<number>(() => now ?? Date.now());
  const nowMs = now && now > 0 ? now : openedAt;
  const nowDate = useMemo(() => new Date(nowMs), [nowMs]);
  const proj = getProject(projectsById, task.projectId);
  const dep = task.dependsOnEventId ? events.find((e) => e.id === task.dependsOnEventId) : null;

  // Issue #171 / ADR 0039: project 編集の伝播モードと影響件数を cache から計算する。
  // tasks 未指定 (テスト) は単独扱い。
  const projectChangeContext = useMemo(() => {
    const allTasks = tasks ?? [];
    if (task.parentTaskId !== null) {
      // 子: 親 + 全兄弟に伝播 (target を含む全行を update)
      const siblings = allTasks.filter(
        (t) => t.parentTaskId === task.parentTaskId && t.id !== task.id,
      );
      return {
        mode: "with_siblings_and_parent" as const,
        // ダイアログの「N 件の兄弟タスクも」表示用 (親 1 件は別文言で示す)
        affectedSiblingCount: siblings.length,
      };
    }
    const children = allTasks.filter((t) => t.parentTaskId === task.id);
    if (children.length > 0) {
      return {
        mode: "with_children" as const,
        // ダイアログの「N 件の子タスクも」表示用
        affectedChildCount: children.length,
      };
    }
    return { mode: "single" as const };
  }, [task.id, task.parentTaskId, tasks]);
  const done = isDone(task);
  const factors = useCorrectionFactors();
  // P3-9 / #93、ADR 0026: 補正後 + 元値の組。null ならヘッダの見積もり表示自体を出さない。
  const estimate = correctEstimate({
    estimatedMinutes: task.estimatedMinutes,
    taskCategory: task.taskCategory,
    factors,
  });

  // 依存先候補は「未来のイベント + 現在選択中のイベント (過去でも保持表示)」。
  // 過去のイベントを新規依存先にしても意味がないが、既存の依存先を勝手に外すと混乱するため残す。
  const depCandidates = useMemo(() => {
    const future = events.filter((ev) => new Date(ev.startTime).getTime() >= nowMs);
    const includesCurrent = dep ? future.some((ev) => ev.id === dep.id) : true;
    const merged = includesCurrent && dep ? future : dep ? [dep, ...future] : future;
    return [...merged].sort(
      (a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime(),
    );
  }, [events, dep, nowMs]);

  const handleSave = () => {
    onUpdate(task.id, draft);
    setEditing(false);
  };

  const showDecomposeSection =
    latestDecomposeLog !== undefined ||
    onTriggerDecompose !== undefined ||
    onTriggerResplit !== undefined;

  // 確認 dialog の from / to の表示名 (未指定 は「未設定」)。
  const projectChangeFromName = task.projectId ? proj.name : "未設定";
  const projectChangeToName = pendingProjectChange?.nextProjectId
    ? (projectsById[pendingProjectChange.nextProjectId]?.name ?? "未設定")
    : "未設定";

  return (
    <>
      {pendingProjectChange && onChangeProject && (
        <ProjectChangeConfirmDialog
          taskTitle={task.title}
          fromName={projectChangeFromName}
          toName={projectChangeToName}
          mode={pendingProjectChange.mode}
          affectedCount={pendingProjectChange.affectedCount}
          onCancel={() => setPendingProjectChange(null)}
          onConfirm={() => {
            onChangeProject(task.id, pendingProjectChange.nextProjectId);
            setPendingProjectChange(null);
          }}
        />
      )}
      <div className="fixed inset-0 z-200 flex flex-col">
        <div onClick={onClose} className="absolute inset-0 bg-black/60 backdrop-blur-xs" />

        <div
          className="animate-panel-slide-up bg-bg-surface relative mt-auto flex max-h-[85vh] flex-col rounded-t-2xl"
          style={{
            borderTop: `2px solid ${proj.color}40`,
          }}
        >
          <div className="flex justify-center px-0 pt-2.5 pb-1">
            <div className="bg-bg-divider h-[3px] w-8 rounded-[2px]" />
          </div>

          <div className="px-5 pt-2 pb-3">
            <div className="mb-2 flex items-center gap-2">
              <div className="h-2 w-2 rounded-full" style={{ background: proj.color }} />
              <span className="font-jp text-fg-subtle text-[10px]">{proj.name}</span>
              {estimate?.correctedMinutes !== null && estimate !== null ? (
                // ADR 0026 詳細パネル: ヘッダは補正後だけを大きく出し、元値と倍率は title 下の自然文で添える。
                <span
                  aria-label={`${fmtDuration(estimate.correctedMinutes)} を確保`}
                  className="text-fg-muted text-[10px] tabular-nums"
                >
                  {fmtDuration(estimate.correctedMinutes)}
                </span>
              ) : estimate ? (
                <span aria-label="見積もり" className="text-fg-faint text-[9px] tabular-nums">
                  {fmtDuration(estimate.rawMinutes)}
                </span>
              ) : task.taskSize ? (
                // ADR 0045: estimated_minutes 不在 + task_size あり → 主観ラベルを fg-faint で添える。
                // 自然文ライン (「あなたの見積もり ... 平均 X 倍」) は補正対象でないため出さない。
                <span aria-label="サイズ" className="text-fg-faint text-[9px]">
                  {TASK_SIZE_LABELS[task.taskSize]}
                </span>
              ) : null}
              {dep && (
                <span className="font-jp text-accent-amber rounded-[3px] bg-[#E85D0415] px-1.5 py-px text-[9px]">
                  ← {formatRelativeTime(dep.startTime, nowDate)} {dep.title}
                </span>
              )}
              <div className="flex-1" />
              <button
                onClick={() => {
                  onToggleDone(task.id);
                  onClose();
                }}
                className="font-jp cursor-pointer rounded-[4px] px-2.5 py-[3px] text-[10px]"
                style={{
                  background: done ? "#27272a" : proj.color,
                  color: done ? "#8B949E" : "#fff",
                }}
              >
                {done ? "未完了に戻す" : "完了にする"}
              </button>
            </div>
            <h2 className="font-jp text-fg-strong m-0 text-[16px] leading-[1.4] font-bold">
              {task.title}
            </h2>
            {estimate?.correctedMinutes !== null && estimate !== null && (
              // ADR 0026 詳細パネル: 元値を自然文で添え、補正の存在を明言しない文脈的な文言で倍率を示す。
              // 「補正係数」「補正済み」等の言い回しは出さない。
              <p className="font-jp text-fg-subtle mt-1 text-[10px] leading-normal">
                あなたの見積もり {fmtDuration(estimate.rawMinutes)} ・ 同じ種類のタスクは平均{" "}
                {formatFactor(estimate.factor!)} 倍かかっています
              </p>
            )}
          </div>

          {onChangeDependency && (
            <div className="px-5 pb-2">
              <div className="flex items-center gap-2">
                <span className="font-jp text-fg-weak text-[10px]">依存イベント</span>
                {editingDep ? (
                  <select
                    autoFocus
                    value={task.dependsOnEventId ?? ""}
                    onChange={(e) => {
                      const next = e.target.value === "" ? null : e.target.value;
                      onChangeDependency(task.id, next);
                      setEditingDep(false);
                    }}
                    onBlur={() => setEditingDep(false)}
                    className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue flex-1 rounded-sm border px-2 py-1 text-[11px] outline-hidden"
                  >
                    <option value="">なし</option>
                    {depCandidates.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {formatRelativeTime(ev.startTime, nowDate)} {ev.title}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingDep(true)}
                    className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-2 py-[3px] text-[10px]"
                  >
                    {dep ? `${formatRelativeTime(dep.startTime, nowDate)} ${dep.title}` : "なし"}{" "}
                    を変更
                  </button>
                )}
              </div>
            </div>
          )}

          {onChangeSize && (
            <div className="px-5 pb-2">
              <div className="flex items-center gap-2">
                <span className="font-jp text-fg-weak text-[10px]">サイズ</span>
                {editingSize ? (
                  <select
                    autoFocus
                    value={task.taskSize ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const next = raw === "" ? null : (raw as TaskSize);
                      if (next !== (task.taskSize ?? null)) {
                        onChangeSize(task.id, next);
                      }
                      setEditingSize(false);
                    }}
                    onBlur={() => setEditingSize(false)}
                    className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue flex-1 rounded-sm border px-2 py-1 text-[11px] outline-hidden"
                  >
                    <option value="">未設定</option>
                    {TASK_SIZE_VALUES.map((value) => (
                      <option key={value} value={value}>
                        {TASK_SIZE_LABELS[value]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingSize(true)}
                    className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-2 py-[3px] text-[10px]"
                  >
                    {task.taskSize ? TASK_SIZE_LABELS[task.taskSize] : "未設定"} を変更
                  </button>
                )}
              </div>
            </div>
          )}

          {onChangeProject && (
            <div className="px-5 pb-2">
              <div className="flex items-center gap-2">
                <span className="font-jp text-fg-weak text-[10px]">プロジェクト</span>
                {editingProject ? (
                  <select
                    autoFocus
                    value={task.projectId || ""}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const next = raw === "" ? null : raw;
                      setEditingProject(false);
                      const current = task.projectId === "" ? null : task.projectId;
                      if (current === next) return; // 同値は no-op
                      if (projectChangeContext.mode === "single") {
                        onChangeProject(task.id, next);
                        return;
                      }
                      // 親 / 子: 影響件数を見せる確認 dialog 経由
                      setPendingProjectChange({
                        nextProjectId: next,
                        mode: projectChangeContext.mode,
                        affectedCount:
                          projectChangeContext.mode === "with_children"
                            ? projectChangeContext.affectedChildCount
                            : projectChangeContext.affectedSiblingCount,
                      });
                    }}
                    onBlur={() => setEditingProject(false)}
                    className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue flex-1 rounded-sm border px-2 py-1 text-[11px] outline-hidden"
                  >
                    <option value="">未設定</option>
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
                    {task.projectId ? proj.name : "未設定"} を変更
                  </button>
                )}
              </div>
            </div>
          )}

          {onChangeCategory && (
            <div className="px-5 pb-2">
              <div className="flex items-center gap-2">
                <span className="font-jp text-fg-weak text-[10px]">タスク種類</span>
                {editingCategory ? (
                  <select
                    autoFocus
                    value={task.taskCategory ?? ""}
                    onChange={(e) => {
                      const raw = e.target.value;
                      const next = raw === "" ? null : (raw as TaskCategory);
                      if (next !== (task.taskCategory ?? null)) {
                        onChangeCategory(task.id, next);
                      }
                      setEditingCategory(false);
                    }}
                    onBlur={() => setEditingCategory(false)}
                    className="border-bg-divider bg-bg-elevated text-fg-default focus:border-accent-blue flex-1 rounded-sm border px-2 py-1 text-[11px] outline-hidden"
                  >
                    <option value="">未分類</option>
                    {TASK_CATEGORY_VALUES.map((value) => (
                      <option key={value} value={value}>
                        {TASK_CATEGORY_LABELS[value]}
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingCategory(true)}
                    className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-2 py-[3px] text-[10px]"
                  >
                    {task.taskCategory ? TASK_CATEGORY_LABELS[task.taskCategory] : "未分類"} を変更
                  </button>
                )}
              </div>
            </div>
          )}

          {onChangeCompletionCriteria && (
            <CompletionCriteriaSection
              task={task}
              onChange={onChangeCompletionCriteria}
              accentColor={proj.color}
            />
          )}

          {showDecomposeSection && (
            <DecomposeInfoSection
              task={task}
              log={latestDecomposeLog}
              isLoading={isDecomposeLogLoading ?? false}
              aiEnabled={aiEnabled}
              onTriggerDecompose={onTriggerDecompose}
              onTriggerResplit={onTriggerResplit}
            />
          )}

          <div className="bg-bg-border mx-5 h-px" />

          <div className="flex-1 overflow-auto px-5 pt-3 pb-6">
            {!editing ? (
              <>
                <div className="mb-2 flex justify-end gap-2">
                  {onDelete ? (
                    <button
                      onClick={() => {
                        if (window.confirm("このタスクを削除しますか?")) {
                          onDelete(task.id);
                          onClose();
                        }
                      }}
                      className="border-bg-divider text-accent-red flex cursor-pointer items-center gap-1 rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px]"
                    >
                      削除
                    </button>
                  ) : null}
                  <button
                    onClick={() => {
                      setDraft(task.body || "");
                      setEditing(true);
                    }}
                    className="border-bg-divider text-fg-subtle flex cursor-pointer items-center gap-1 rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px]"
                  >
                    <svg width="10" height="10" viewBox="0 0 16 16" fill="none">
                      <path
                        d="M11.5 1.5L14.5 4.5 5 14H2V11L11.5 1.5Z"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                      />
                    </svg>
                    編集
                  </button>
                </div>
                {task.body ? (
                  <div>{renderMarkdown(task.body)}</div>
                ) : (
                  <div className="font-jp text-fg-faint py-5 text-center text-[12px] italic">
                    詳細を追加...
                  </div>
                )}
              </>
            ) : (
              <>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  autoFocus
                  className="border-bg-divider bg-bg-elevated text-fg-default min-h-[200px] w-full resize-y rounded-lg border p-3 font-mono text-[12px] leading-[1.6] outline-hidden"
                  placeholder="Markdownで詳細を入力..."
                  onFocus={(e) => {
                    e.target.style.borderColor = proj.color + "60";
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = "#27272a";
                  }}
                />
                <div className="mt-2.5 flex justify-end gap-2">
                  <button
                    onClick={() => setEditing(false)}
                    className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-3.5 py-1 text-[10px]"
                  >
                    キャンセル
                  </button>
                  <button
                    onClick={handleSave}
                    className="font-jp text-fg-invert cursor-pointer rounded-[4px] px-3.5 py-1 text-[10px] font-semibold"
                    style={{ background: proj.color }}
                  >
                    保存
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Issue #171 / ADR 0039: project 変更時の伝播確認 dialog。
 * 親 (子あり) または子 (兄弟あり) のときだけ呼び出される。単独タスクは dialog なしで即発火 (UX 軽さ優先)。
 *
 * 文言:
 * - with_children          : 「N 件の子タスクも「{toName}」に移動します」 (件数のみ表示、タイトル列挙はしない)
 * - with_siblings_and_parent: 「親タスクと N 件の兄弟タスクも「{toName}」に移動します」
 *
 * 表示は from / to を縦並び (project 名が長い可能性に備えた判断、issue #171 で確定)。
 */
function ProjectChangeConfirmDialog({
  taskTitle,
  fromName,
  toName,
  mode,
  affectedCount,
  onCancel,
  onConfirm,
}: {
  taskTitle: string;
  fromName: string;
  toName: string;
  mode: "with_children" | "with_siblings_and_parent";
  affectedCount: number;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cascadeMessage =
    mode === "with_children"
      ? `このタスクは親タスクです。${affectedCount} 件の子タスクも「${toName}」に移動します。`
      : `親タスクと ${affectedCount} 件の兄弟タスクも「${toName}」に移動します。`;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="プロジェクト変更の確認"
      className="fixed inset-0 z-300 flex items-center justify-center"
    >
      <div onClick={onCancel} className="absolute inset-0 bg-black/70 backdrop-blur-xs" />
      <div className="bg-bg-surface relative mx-5 max-w-[360px] rounded-lg p-5 shadow-2xl">
        <h3 className="font-jp text-fg-strong mb-3 text-[13px] font-semibold">
          プロジェクトを変更しますか?
        </h3>
        <p className="font-jp text-fg-default mb-3 text-[11px] leading-normal">「{taskTitle}」</p>
        <div className="border-bg-divider bg-bg-elevated font-jp text-fg-default mb-3 flex flex-col items-center gap-1 rounded-sm border px-3 py-2 text-[11px]">
          <span>{fromName}</span>
          <span aria-hidden="true" className="text-fg-faint">
            ↓
          </span>
          <span className="font-semibold">{toName}</span>
        </div>
        <p className="font-jp text-fg-subtle mb-4 text-[11px] leading-normal">{cascadeMessage}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-3 py-[5px] text-[11px]"
          >
            キャンセル
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="bg-accent-blue font-jp text-fg-invert cursor-pointer rounded-[4px] px-3 py-[5px] text-[11px] font-semibold"
          >
            変更する
          </button>
        </div>
      </div>
    </div>
  );
}

// ADR 0061 / 0066 / #246: 完了条件 3 項目。値域 (deliverable / done / first_step) は
// DB の列 / Task 型と single source of truth で揃え、ここでは表示ラベルと placeholder のみ持つ。
const COMPLETION_CRITERIA_FIELDS = [
  { key: "deliverable", label: "成果物", placeholder: "何が出来上がるか" },
  { key: "done", label: "完了の判定", placeholder: "完成したと言える条件" },
  { key: "firstStep", label: "最初の一歩", placeholder: "まず手を動かす一手" },
] as const;

/**
 * 完了条件セクション (ADR 0061 / 0066 / #246)。
 * deliverable / done / first_step の 3 項目を表示し、まとめて編集できる。
 * AI 分解が初期値を言語化し、user が詳細パネルで上書きする。3 項目はフェイルソフトで
 * 空文字を許容する (未設定 / AI が言語化できなかったケースを空文字で表す)。
 *
 * 編集体験は body editor と揃える (編集ボタン → 入力欄 → 保存 / キャンセル)。
 * セクションは `<section aria-label="完了条件">` で scope し、編集ボタンは body の
 * 「編集」ボタンと accessible name が衝突しないよう「完了条件を編集」とする。
 */
function CompletionCriteriaSection({
  task,
  onChange,
  accentColor,
}: {
  task: Task;
  onChange: (
    id: string,
    criteria: { deliverable: string; done: string; firstStep: string },
  ) => void;
  accentColor: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({
    deliverable: task.deliverable,
    done: task.done,
    firstStep: task.firstStep,
  });

  const startEditing = () => {
    // 編集開始時に最新の task 値で draft を初期化する (AI 分解で値が後から入る経路に追従)。
    setDraft({ deliverable: task.deliverable, done: task.done, firstStep: task.firstStep });
    setEditing(true);
  };

  const handleSave = () => {
    onChange(task.id, {
      deliverable: draft.deliverable.trim(),
      done: draft.done.trim(),
      firstStep: draft.firstStep.trim(),
    });
    setEditing(false);
  };

  return (
    <section aria-label="完了条件" className="px-5 pt-1 pb-2">
      <div className="font-jp text-fg-weak mb-1 text-[10px]">完了条件</div>
      {editing ? (
        <>
          <div className="flex flex-col gap-2">
            {COMPLETION_CRITERIA_FIELDS.map((field) => (
              <label key={field.key} className="flex flex-col gap-0.5">
                <span className="font-jp text-fg-subtle text-[10px]">{field.label}</span>
                <input
                  type="text"
                  value={draft[field.key]}
                  placeholder={field.placeholder}
                  onChange={(e) => setDraft((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  className="border-bg-divider bg-bg-elevated font-jp text-fg-default focus:border-accent-blue rounded-sm border px-2 py-1 text-[11px] outline-hidden"
                />
              </label>
            ))}
          </div>
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-3 py-1 text-[10px]"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="font-jp text-fg-invert cursor-pointer rounded-[4px] px-3 py-1 text-[10px] font-semibold"
              style={{ background: accentColor }}
            >
              保存
            </button>
          </div>
        </>
      ) : (
        <>
          <dl className="m-0 flex flex-col gap-1">
            {COMPLETION_CRITERIA_FIELDS.map((field) => {
              const value = task[field.key];
              return (
                <div key={field.key} className="flex gap-2">
                  <dt className="font-jp text-fg-weak w-[52px] shrink-0 text-[10px]">
                    {field.label}
                  </dt>
                  <dd
                    className={`font-jp m-0 text-[10px] leading-normal ${
                      value ? "text-fg-subtle" : "text-fg-faint italic"
                    }`}
                  >
                    {value || "未設定"}
                  </dd>
                </div>
              );
            })}
          </dl>
          <div className="mt-1.5 flex justify-end">
            <button
              type="button"
              onClick={startEditing}
              className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px]"
            >
              完了条件を編集
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * AI 分解情報エリア (P3-15 / ADR 0021 §3、Issue #121 / ADR 0027 で子の再分解にも拡張)。
 * `decompose_status` 別に状態 / recovery ボタン / raw response を出し分ける。
 *
 * 親タスク (parentTaskId === null) → 「AI 分解を実行」 / 「再実行」 (onTriggerDecompose)
 * 子タスク (parentTaskId !== null) → 「もっと細かく」 (onTriggerResplit)。
 * 子では 1 つのボタンで初回 (none) / リトライ (failed) を兼ねる。
 */
function DecomposeInfoSection({
  task,
  log,
  isLoading,
  aiEnabled,
  onTriggerDecompose,
  onTriggerResplit,
}: {
  task: Task;
  log: LatestDecomposeLog | null | undefined;
  isLoading: boolean;
  aiEnabled: boolean;
  onTriggerDecompose: ((id: string) => void) | undefined;
  onTriggerResplit: ((id: string) => void) | undefined;
}) {
  const status = task.decomposeStatus;
  const isChild = task.parentTaskId !== null;
  // 親 / 子で trigger handler を切り替える。同じ button slot を使うが、呼び出し先 endpoint が
  // 異なる (/api/ai/decompose vs /api/ai/decompose/resplit)。
  const triggerHandler = isChild ? onTriggerResplit : onTriggerDecompose;
  const canTrigger = (status === "none" || status === "failed") && triggerHandler !== undefined;

  const buttonLabel = isChild ? "もっと細かく" : status === "failed" ? "再実行" : "AI 分解を実行";

  // raw_response が期待される状態 (decomposed / skipped / failed)。
  // none / decomposing は終端 log を持たないので raw 表示自体を出さない。
  const showLogArea = status === "decomposed" || status === "skipped" || status === "failed";

  return (
    <section aria-label="AI 分解情報" className="px-5 pt-1 pb-2">
      <div className="font-jp text-fg-weak mb-1 text-[10px]">AI 分解</div>
      <div className="flex flex-wrap items-center gap-2">
        <DecomposeStatusLabel status={status} log={log} />
        {canTrigger && triggerHandler ? (
          <button
            type="button"
            onClick={() => triggerHandler(task.id)}
            disabled={!aiEnabled}
            className="border-bg-divider font-jp text-fg-subtle cursor-pointer rounded-[4px] border bg-transparent px-2.5 py-[3px] text-[10px] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {buttonLabel}
          </button>
        ) : null}
      </div>
      {showLogArea ? (
        <div className="mt-2">
          {isLoading ? (
            <span role="status" className="font-jp text-fg-faint text-[10px]">
              読み込み中…
            </span>
          ) : log === null || log === undefined ? (
            <span className="font-jp text-fg-faint text-[10px]">履歴なし</span>
          ) : (
            <RawResponseDetails log={log} />
          )}
        </div>
      ) : null}
    </section>
  );
}

function DecomposeStatusLabel({
  status,
  log,
}: {
  status: Task["decomposeStatus"];
  log: LatestDecomposeLog | null | undefined;
}) {
  if (status === "decomposing") {
    return (
      <span
        role="status"
        aria-live="polite"
        className="bg-accent-blue/15 font-jp text-accent-blue inline-flex items-center gap-1 rounded-[3px] px-1.5 py-px text-[10px]"
      >
        <span className="bg-accent-blue h-1 w-1 animate-pulse rounded-full" aria-hidden="true" />
        分解中…
      </span>
    );
  }
  if (status === "decomposed") {
    const childCount =
      log?.action_type === "task_decomposed" ? log.metadata.child_ids.length : null;
    return (
      <span className="bg-fg-weak/10 font-jp text-fg-subtle rounded-[3px] px-1.5 py-px text-[10px]">
        {childCount !== null ? `分解完了（子タスク ${childCount} 件）` : "分解完了"}
      </span>
    );
  }
  if (status === "skipped") {
    return (
      <span className="bg-fg-weak/15 font-jp text-fg-weak rounded-[3px] px-1.5 py-px text-[10px]">
        AI が分解不要と判断
      </span>
    );
  }
  if (status === "failed") {
    const reason = log?.action_type === "task_decompose_failed" ? log.metadata.reason : null;
    return (
      <span
        role="alert"
        className="bg-accent-red/15 font-jp text-accent-red rounded-[3px] px-1.5 py-px text-[10px]"
      >
        {reason ? `分解失敗 — ${failedReasonText(reason)}` : "分解失敗"}
      </span>
    );
  }
  // status === "none"
  return (
    <span className="bg-fg-weak/10 font-jp text-fg-faint rounded-[3px] px-1.5 py-px text-[10px]">
      AI 分解未試行
    </span>
  );
}

function RawResponseDetails({ log }: { log: LatestDecomposeLog }) {
  const raw = rawResponseFromLog(log);
  if (raw === null || raw.length === 0) {
    return <span className="font-jp text-fg-faint text-[10px]">AI 応答なし</span>;
  }
  return (
    <details className="font-jp text-fg-subtle text-[10px]">
      <summary className="text-fg-weak cursor-pointer select-none">AI 応答を表示</summary>
      <pre className="border-bg-divider bg-bg-elevated text-fg-default mt-1 rounded-sm border p-2 font-mono text-[10px] leading-normal whitespace-pre-wrap">
        {raw}
      </pre>
    </details>
  );
}

function rawResponseFromLog(log: LatestDecomposeLog): string | null {
  if (log.action_type === "task_decomposed") return log.metadata.raw_response;
  if (log.action_type === "task_decompose_skipped") return log.metadata.raw_response;
  // task_decompose_failed: raw_response は generate が応答を返した後に失敗した場合のみ存在
  return log.metadata.raw_response ?? null;
}

/**
 * 補正倍率を「同じ種類のタスクは平均 X.X 倍かかっています」形式で添えるための整形 (ADR 0026)。
 * - 0.95〜1.05 のような微差は「1.0」では補正の存在を不自然に明示するので
 *   小数 1 桁で四捨五入して文脈的に出す。
 * - 0.1 以下や 10 以上は外れ値クリップで除外されているので来ない (correction.ts 側で担保)。
 */
function formatFactor(factor: number): string {
  return factor.toFixed(1);
}

// ADR 0015 / #90: タスク種類 override の表示ラベル。値域 (TASK_CATEGORY_VALUES) は
// DB の CHECK と single source of truth で揃え、ここでは表示用の和訳のみ持つ。
const TASK_CATEGORY_LABELS: Record<TaskCategory, string> = {
  coding: "コーディング",
  doc: "ドキュメント",
  research: "調査",
  admin: "事務",
  other: "その他",
};

const FAIL_REASON_MESSAGES: Record<DecomposeFailReason, string> = {
  quota_exhausted: "AI のクォータ上限に達しました。時間をおいて再実行してください",
  upstream_unavailable: "AI サービスに一時的に接続できませんでした",
  ai_response_unparseable: "AI の応答を解釈できませんでした",
  insert_failed: "タスクの保存に失敗しました",
  internal_error: "予期しないエラーが発生しました",
};

function failedReasonText(reason: DecomposeFailReason): string {
  return FAIL_REASON_MESSAGES[reason];
}
