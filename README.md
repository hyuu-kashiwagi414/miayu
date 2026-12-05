# Miayu（本番版）

美容師のモデル集客アプリ。募集・予約・お客さん・投稿をまとめて管理し、承認した投稿を **予約時刻に Threads へ自動投稿** します。

- 画面：GitHub Pages（無料）
- ログイン・データ・写真・サーバー処理：Supabase（無料枠）
- 自動投稿のタイマー：GitHub Actions（無料・10分ごと）
- AI の下書き：各ユーザーの Muse（Meta Model API）キー。Muse の利用料だけが各ユーザーにかかります

運営側の費用は 0 円です。

---

## しくみ

```
iPhone の Miayu（GitHub Pages）
   │ ログイン・データ保存・写真        ┌───────────────┐
   ├──────────────────────────────▶ │ Supabase       │
   │                                   │  ・app_state    │ 画面のデータ（本人だけ）
   │ 「Threadsと連携」                 │  ・post_queue   │ 自動投稿の予約
   ├──────▶ Threads の認可画面 ──────▶ │  ・sns_accounts │ トークン（サーバーだけ）
   │                                   │  ・Edge Functions│
   │ 承認した投稿 → post_queue         └───────▲───────┘
   │                                           │ 10分ごと
   │                               GitHub Actions「自動投稿のチェック」
   │                                           │
   └───────────── 投稿済みに自動で変わる ◀── Threads API で投稿
```

- トークンや Muse のキーはサーバー側のテーブルにだけ保存し、画面からは読めません（行ごとの権限で保護）。
- 予約時刻を過ぎてから連携した投稿は、勝手に投稿しません。「今すぐ自動で投稿」を押したときだけ投稿します。

---

## セットアップ（最初の1回だけ・30〜60分）

### 1. GitHub

1. このリポジトリを **Public** にする（GitHub Pages を無料で使うため。コードだけで、お客さんのデータは入りません）。
2. リポジトリの **Settings → Pages → Build and deployment → Source** を **GitHub Actions** にする。
3. 画面のURLは `https://<GitHubのユーザー名>.github.io/<リポジトリ名>/` になります。これを **APP_URL** としてメモ。

### 2. Supabase

1. https://supabase.com に GitHub でサインアップ → **New project**。リージョンは **Tokyo**。データベースのパスワードはメモ（**SUPABASE_DB_PASSWORD**）。
2. **Project Settings → General** の **Project ID** をメモ（**SUPABASE_PROJECT_REF**）。
3. **Project Settings → API**（または API Keys）で次をメモ。
   - Project URL（`https://xxxx.supabase.co`）→ **SUPABASE_URL**
   - anon public キー（または publishable キー）→ **SUPABASE_ANON_KEY**
4. 右上のアカウント → **Account preferences → Access Tokens → Generate new token** → **SUPABASE_ACCESS_TOKEN**
5. **Authentication → Sign In / Providers → Email** で **Confirm email をオフ**。
   （無料枠のメール送信はほぼ使えないため。オフにすると、メールアドレスとパスワードだけで登録できます）
6. **Authentication → URL Configuration** の **Site URL** に APP_URL を入れる。

### 3. Meta（Threads API）

1. https://developers.facebook.com → **マイアプリ → アプリを作成**。ユースケースで **「Threads APIにアクセス」** を選ぶ。
2. **ユースケース → Threads API → カスタマイズ → アクセス許可** で `threads_basic` と `threads_content_publish` を追加。
3. **設定** の **コールバックURLをリダイレクト** に次を入れる（アンインストール・削除のコールバックURLにも同じURLを入れてOK）。
   ```
   https://<SUPABASE_PROJECT_REF>.supabase.co/functions/v1/threads-callback
   ```
4. 同じ画面の **ThreadsアプリID** と **Threads app secret** をメモ → **THREADS_APP_ID** / **THREADS_APP_SECRET**
   （Meta アプリの ID とは別物です。Threads 用のほうを使います）
5. **アプリの役割 → 役割 → Threadsテスター** に、あゆみさんの Threads のユーザー名を追加。
6. あゆみさんの Threads アプリで **設定 → アカウント → ウェブサイトのアクセス許可 → 招待** を開き、承認する。

> アプリは「開発モード」のままで、テスターに登録した人だけが使えます。ほかの美容師さんにも使ってもらうときは、Meta のアプリ審査が必要です。

### 4. GitHub に設定を入れる

リポジトリの **Settings → Secrets and variables → Actions**。

**Variables**（Variables タブ）

| 名前 | 値 |
| --- | --- |
| `SUPABASE_URL` | 2-3 の Project URL |
| `SUPABASE_ANON_KEY` | 2-3 の anon / publishable キー |
| `SUPABASE_PROJECT_REF` | 2-2 の Project ID |
| `APP_URL` | 1-3 の画面URL（最後の `/` まで） |

**Secrets**（Secrets タブ）

| 名前 | 値 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | 2-4 のトークン |
| `SUPABASE_DB_PASSWORD` | 2-1 のパスワード |
| `THREADS_APP_ID` | 3-4 |
| `THREADS_APP_SECRET` | 3-4 |
| `CRON_SECRET` | 自分で決めた長い文字列（英数字32文字以上）。自動投稿のチェックを守る合言葉 |

### 5. 反映する

**Actions** タブで、次の順に **Run workflow** を押す。

1. **サーバーを反映**（テーブルとサーバー処理を Supabase に作る）
2. **画面を公開**（GitHub Pages に画面を出す）
3. **自動投稿のチェック**（1回手で動かして、緑のチェックになればOK。以後は10分ごとに自動で動きます）

### 6. あゆみさんの iPhone で

1. Safari で APP_URL を開き、**はじめて使う（新規登録）**。
2. 共有ボタン → **ホーム画面に追加**（アプリのように使えます）。
3. 右上の ⚙ → **データ → 取り込む** で、以前の Miayu から書き出したファイル（`miayu-export.json`）を選ぶ。
4. ⚙ → **Threadsと連携する** → Threads の画面で許可。
5. ⚙ → **AI（Muse）** に Meta Model API のキーを入れて保存。

---

## 使い方（毎日）

1. 「投稿」タブの **AIに依頼** → 下書きができる → **承認する**。
2. 承認した Threads の投稿は、予約時刻になると自動で投稿され、「投稿済み」と「Threadsで見る」に変わる。
3. 失敗したときは理由と **再試行 / 手動で投稿** のボタンが出る。

---

## 知っておくこと

- **時間のずれ**：自動投稿は10分ごとのチェックなので、予約時刻から10〜20分ほど遅れることがあります。
- **GitHub の決まり**：Public リポジトリで60日間コミットがないと、定期実行が止まることがあります。止まったら Actions タブで有効にし直すか、何か1つコミットしてください。
- **Supabase の決まり**：無料枠は、しばらく使われないとプロジェクトが一時停止することがあります。10分ごとのチェックが動いていれば通常は止まりません。
- **トークンの期限**：Threads の長期トークンは60日で切れますが、サーバーが自動で延長します。連携の画面に期限が出ます。
- **写真**：Threads は公開URLの画像しか投稿できないため、写真は Supabase の公開バケット（`media`）に置きます。URL を知っている人は見られるので、お客さんの顔写真などを入れるときは注意してください。
- **インスタストーリー・X・Facebook**：今は画像の保存とワンタップ投稿で使えます。自動投稿は順番に追加予定です。

## フォルダ

```
web/                       画面（1ファイル）。config.js はデプロイ時に自動で作られる
supabase/migrations/       テーブルと権限
supabase/functions/        サーバー処理
  threads-auth/            連携の開始・状態・解除
  threads-callback/        Threads から戻ってくる先
  publish-due/             予約時刻を過ぎた投稿を投稿・トークンの更新
  ai/                      Muse で下書きを作る
.github/workflows/         画面の公開・サーバーの反映・10分ごとのチェック
```
