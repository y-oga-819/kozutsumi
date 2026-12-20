"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { createClient } from "@/shared/supabase/client";

type UserMenuProps = {
  email: string | null;
  avatarUrl: string | null;
  onResetSample?: () => void;
  onClearAll?: () => void;
  onOpenSettings?: () => void;
};

/**
 * ヘッダー右端のアバター。タップでログアウト／サンプル操作メニューを開く。
 */
export function UserMenu({
  email,
  avatarUrl,
  onResetSample,
  onClearAll,
  onOpenSettings,
}: UserMenuProps) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const router = useRouter();
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onClick(e: MouseEvent) {
      if (!menuRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("mousedown", onClick);
    return () => window.removeEventListener("mousedown", onClick);
  }, [open]);

  async function onSignOut() {
    setPending(true);
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const initial = (email?.[0] ?? "?").toUpperCase();

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label="アカウントメニュー"
        className="bg-bg-divider text-fg-emphasized flex h-7 w-7 items-center justify-center overflow-hidden rounded-full text-[11px] font-semibold"
      >
        {avatarUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            className="h-full w-full object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          initial
        )}
      </button>
      {open ? (
        <div className="border-bg-divider bg-bg-elevated absolute top-9 right-0 z-50 w-52 rounded-md border p-2 shadow-lg">
          {email ? (
            <div className="text-fg-muted truncate px-2 py-1 text-[11px]">{email}</div>
          ) : null}
          {onOpenSettings ? (
            <button
              type="button"
              onClick={() => {
                onOpenSettings();
                setOpen(false);
              }}
              className="text-fg-emphasized hover:bg-bg-divider mt-1 w-full rounded-sm px-2 py-1.5 text-left text-[12px] transition-colors"
            >
              設定
            </button>
          ) : null}
          {onResetSample ? (
            <button
              type="button"
              onClick={() => {
                onResetSample();
                setOpen(false);
              }}
              className="text-fg-emphasized hover:bg-bg-divider mt-1 w-full rounded-sm px-2 py-1.5 text-left text-[12px] transition-colors"
            >
              サンプルを再投入
            </button>
          ) : null}
          {onClearAll ? (
            <button
              type="button"
              onClick={() => {
                onClearAll();
                setOpen(false);
              }}
              className="text-fg-emphasized hover:bg-bg-divider w-full rounded-sm px-2 py-1.5 text-left text-[12px] transition-colors"
            >
              サンプルを全削除
            </button>
          ) : null}
          <button
            type="button"
            onClick={onSignOut}
            disabled={pending}
            className="text-fg-emphasized hover:bg-bg-divider mt-1 w-full rounded-sm px-2 py-1.5 text-left text-[12px] transition-colors disabled:opacity-60"
          >
            {pending ? "ログアウト中..." : "ログアウト"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
