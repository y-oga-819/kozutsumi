import { expect, type Page } from "@playwright/test";

const SYNC_PATH = "/api/calendar/sync";
const REAUTH_BANNER_TEXT = "Google カレンダーの連携が失効しました";

/**
 * 画面を開いたときに走る起動時遅延同期 (ADR 0007 / useLazyCalendarSync) の結果が
 * 画面に出るまで待つ。
 *
 * e2e のユーザーは password sign-in で Google の provider token を持たないため、
 * `POST /api/calendar/sync` は 401 になり、タスクスタックの上に ReauthBanner
 * (role=alert、高さ約 53px) が差し込まれる。この差し込みが「行の座標を測った後、
 * mouse.down() の前」に起きるとリスト全体が下にずれ、Grip ではなく上の行を
 * 押してしまう (DnD が始まらず、並び替え系 e2e がときどき落ちる)。
 * stableBoundingBox のような「しばらく動かなければ安定」とみなす待ち方では、
 * 静止した後に遅れて出るバナーを防げないので、同期の応答そのものを待つ。
 *
 * `navigate` には同期を発火させる画面遷移 (reload / ログイン後の遷移など) を渡す。
 * 応答の待ち受けは遷移より前に登録する必要があるため、遷移ごとこの関数に包む。
 */
export async function withStartupSync(page: Page, navigate: () => Promise<unknown>): Promise<void> {
  const syncResponse = page.waitForResponse(
    (res) => new URL(res.url()).pathname === SYNC_PATH && res.request().method() === "POST",
    { timeout: 20_000 },
  );
  // navigate が先に失敗したときに unhandled rejection にしない。
  syncResponse.catch(() => {});

  await navigate();
  const res = await syncResponse;
  if (res.status() === 401) {
    await expect(page.getByRole("alert").filter({ hasText: REAUTH_BANNER_TEXT })).toBeVisible();
  }
}

/**
 * 起動時遅延同期が 401 で終わり、ReauthBanner が表示されるまで待つ。
 *
 * 画面遷移を {@link withStartupSync} で包めない場面 (fixture のログイン後に UI 操作を
 * 続けてからドラッグする golden-path など) で使う。e2e のユーザーは Google の
 * provider token を持たないので、同期は必ず 401 になる前提。
 *
 * fixture (signedInPage) のログイン遷移では待たない。待つと events query の初回取得が
 * テスト側の seed より先に終わり、seed した予定が画面に出なくなる spec があるため。
 */
export async function waitForReauthBanner(page: Page): Promise<void> {
  await expect(page.getByRole("alert").filter({ hasText: REAUTH_BANNER_TEXT })).toBeVisible({
    timeout: 20_000,
  });
}

/** `page.reload()` してから起動時遅延同期の結果が画面に出るまで待つ。 */
export async function reloadWithStartupSync(page: Page): Promise<void> {
  await withStartupSync(page, () => page.reload());
}
