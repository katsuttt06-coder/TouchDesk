# CLAUDE.md — TouchDesk 開発ルール

## 概要
Windows 11 のタッチパネルモニター向けコントロールセンター。Tauri 2（Rust）+ React + TypeScript。
設計は PLAN.md、技術調査は TECHNICAL_RESEARCH.md。

## コマンド
- `npm run dev` … ブラウザでフロントのみ起動（ネイティブ機能は無効。`?demo=1` でデモデータ）
- `npm run tauri dev` … Windows でアプリとして起動
- `npm run typecheck` / `npm test` / `npm run build`
- `cd src-tauri && cargo check --target x86_64-pc-windows-msvc` … Linux から Windows 向け型チェック
- `cd src-tauri && cargo test` … プラットフォーム非依存の Rust テスト

## ルール
1. **架空の値を実測値として表示しない。** 取得できない値は「取得不可」/「状態不明」。デモデータは必ず「デモ」と明示。
2. **未検証の機能を動作確認済みと書かない。** Windows 実機・タッチパネルで確認した項目だけ README の「確認済み」に移す。
3. ネイティブ呼び出しは `src/lib/native.ts` からのみ。Rust のコマンド引数は必ず検証（長さ・範囲・文字種）。
4. 任意のシェルコマンド実行・任意パスへの読み書きをする IPC を作らない。ファイル選択は Rust 側でダイアログを開く。
5. 管理者権限を要求しない（`requestedExecutionLevel` は asInvoker）。
6. 操作の成功は Rust 側で状態を再取得して確認してから UI に反映。部分成功は部分成功として表示。
7. COM は専用スレッドで扱い、`unsafe` は `src-tauri/src/audio/windows/` などプラットフォームモジュールに閉じ込める。
8. Discord: トークン取得・Self-bot・非公式 API・クライアント改変・注入は禁止。
9. 認証情報をソースや settings.json に書かない（資格情報マネージャーを使う）。
10. ポーリングは表示中のウィジェットが必要とする場合だけ。`document.hidden` 時は停止。
11. タッチターゲットは 44×44 CSS px 以上。ホバー依存の UI を作らない。
12. ユーザー向け文言・ドキュメントは日本語。

## ウィジェット追加手順
1. `src/widgets/<name>/index.tsx` に `WidgetDefinition` を実装
2. `src/widgets/registry.ts` に登録
3. 設定値は `defaultSettings` と zod スキーマで定義
