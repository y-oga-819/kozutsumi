"use client";

import { useState } from "react";

import type { CreateEventInput } from "@/entities/event/gateway";
import type { Event } from "@/entities/event/types";
import type { CreateProjectInput } from "@/entities/project/gateway";
import type { Project } from "@/entities/project/types";
import type { CreateTaskInput } from "@/entities/task/gateway";

import { EventForm } from "./EventForm";
import { ProjectForm } from "./ProjectForm";
import { TaskForm } from "./TaskForm";

type Tab = "task" | "event" | "project";

type AddPanelProps = {
  projects: readonly Project[];
  events: readonly Event[];
  initialTab?: Tab;
  onClose: () => void;
  onCreateTask: (input: CreateTaskInput) => Promise<void>;
  onCreateEvent: (input: CreateEventInput) => Promise<void>;
  onCreateProject: (input: CreateProjectInput) => Promise<void>;
  /**
   * 既存プロジェクト行クリック時のハンドラ。Issue #75 で編集 / 削除導線として追加。
   * 未指定なら一覧は read-only 表示として描画する (テスト等での省略可)。
   */
  onOpenProject?: (id: string) => void;
};

/**
 * タスク / イベント / プロジェクト追加フォームを切り替える共通ボトムシート。
 */
export function AddPanel({
  projects,
  events,
  initialTab = "task",
  onClose,
  onCreateTask,
  onCreateEvent,
  onCreateProject,
  onOpenProject,
}: AddPanelProps) {
  const [tab, setTab] = useState<Tab>(initialTab);

  const tabs: { key: Tab; label: string }[] = [
    { key: "task", label: "タスク" },
    { key: "event", label: "イベント" },
    { key: "project", label: "プロジェクト" },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="追加メニュー"
      className="fixed inset-0 z-210 flex flex-col"
    >
      <div onClick={onClose} className="absolute inset-0 bg-black/60 backdrop-blur-xs" />
      <div className="animate-panel-slide-up bg-bg-surface relative mt-auto flex max-h-[85vh] flex-col rounded-t-2xl">
        <div className="flex justify-center pt-2.5 pb-1">
          <div className="bg-bg-divider h-[3px] w-8 rounded-[2px]" />
        </div>

        <div role="tablist" aria-label="追加メニュー" className="flex gap-1 px-4 pt-1">
          {tabs.map((t) => {
            const active = tab === t.key;
            return (
              <button
                type="button"
                role="tab"
                aria-selected={active}
                key={t.key}
                onClick={() => setTab(t.key)}
                className={`font-jp rounded-t-md px-3 py-1.5 text-[11px] font-medium ${
                  active ? "bg-bg-elevated text-fg-emphasized" : "text-fg-weak bg-transparent"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        <div className="bg-bg-border mx-4 h-px" />

        <div className="flex-1 overflow-auto px-5 pt-4 pb-6">
          {tab === "task" ? (
            // #170 / ADR 0039: project は任意化された。projects.length === 0 でも
            // タスクは未指定 (Inbox 的) で登録できる。
            <TaskForm
              projects={projects}
              events={events}
              onSubmit={onCreateTask}
              onClose={onClose}
            />
          ) : null}
          {tab === "event" ? (
            <EventForm projects={projects} onSubmit={onCreateEvent} onClose={onClose} />
          ) : null}
          {tab === "project" ? (
            <div className="flex flex-col gap-4">
              {projects.length > 0 ? (
                <ProjectList projects={projects} onOpen={onOpenProject} />
              ) : null}
              <div className="flex flex-col gap-2">
                {projects.length > 0 ? (
                  <span className="font-jp text-fg-weak text-[10px]">新しいプロジェクト</span>
                ) : null}
                <ProjectForm onSubmit={onCreateProject} onClose={onClose} />
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ProjectList({
  projects,
  onOpen,
}: {
  projects: readonly Project[];
  onOpen: ((id: string) => void) | undefined;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="font-jp text-fg-weak text-[10px]">既存プロジェクト</span>
      <ul className="flex flex-col gap-1">
        {projects.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              onClick={() => onOpen?.(p.id)}
              disabled={!onOpen}
              aria-label={`${p.name} を編集`}
              className="border-bg-divider bg-bg-elevated hover:bg-bg-divider disabled:hover:bg-bg-elevated flex w-full items-center gap-2 rounded-sm border px-3 py-2 text-left transition-colors disabled:cursor-default"
            >
              <span className="h-2 w-2 rounded-full" style={{ background: p.color }} />
              <span className="font-jp text-fg-default flex-1 text-[12px]">{p.name}</span>
              {p.isPrimary ? (
                <span className="bg-bg-divider font-jp text-fg-muted rounded-sm px-1.5 py-px text-[9px]">
                  本業
                </span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
