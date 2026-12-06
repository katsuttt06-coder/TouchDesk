# TouchDesk 実装計画

技術選定の根拠は [TECHNICAL_RESEARCH.md](TECHNICAL_RESEARCH.md) を参照。

## アーキテクチャ

```
┌──────────────── WebView2 (React + TS) ────────────────┐
│ App ─ Dashboard(react-grid-layout) ─ WidgetFrame ─ 各ウィジェット │
│ Zustand ストア: dashboard / audio / display / toast         │
│ lib/native.ts … 型付き invoke ラッパー（唯一のネイティブ窓口）     │
└──────────────────────┬──────────────────────────────┘
                       │ Tauri IPC（許可したコマンドのみ・引数は Rust で検証）
┌──────────────────────┴──────────────────────────────┐
│ Rust (src-tauri)                                      │
│  audio/   専用 COM スレッド（MTA）＋ チャネル経由のコマンド          │
│           IMMNotificationClient / IAudioEndpointVolumeCallback │
│           → "audio://changed" イベント                         │
│  display/ モニター一覧・全画面・最前面・WS_EX_NOACTIVATE           │
│  settings/ settings.json の読み書き（アトミック保存・サイズ制限）    │
│  (Phase2) sensors/  (Phase3) calendar/ discord/                 │
└───────────────────────────────────────────────────────┘
```

### 原則
- ネイティブ処理は機能ごとのモジュール・スレッドに分離し、1 機能の失敗でアプリ全体が止まらない（フロントは ErrorBoundary をウィジェット単位で設置）。
- 状態変化はイベント駆動（デバイス変更・音量変更は Windows からの通知）。ポーリングは入力レベルメーターのみ、表示中だけ。
- 操作結果は Rust 側で実際の状態を再取得して検証し、検証後の値で UI を更新する。
- 取得できない値は「取得不可」「状態不明」と表示し、推測値を出さない。ブラウザプレビューのデモデータは常に「デモ」表示付き。

## ウィジェット共通インターフェース（src/widgets/types.ts）
`WidgetDefinition`: type / displayName / description / icon / defaultSize / minSize / defaultSettings / dataSources / refreshMs / actions / Component / SettingsComponent
`WidgetInstance`: id / type / title / layout(x,y,w,h) / settings / appearance
新しいウィジェットは `src/widgets/<name>/` を作り `registry.ts` に 1 行追加するだけで追加できる。

## フェーズ

### Phase 0 ✅ 技術調査（TECHNICAL_RESEARCH.md）

### Phase 1（実装中）
- [x] プロジェクト雛形（Tauri 2 + React + Vite + Tailwind + Zustand）
- [x] ダッシュボード: グリッド（列×行をモニター比率から自動決定、変更可）、追加・削除・複製・移動・リサイズ・スナップ
- [x] 編集モード / 通常モード（通常モードはドラッグ・リサイズ・削除不可）
- [x] 編集モード UI: ウィジェット一覧、配置エリア、個別設定パネル
- [x] レイアウト保存・復元（settings.json）、インポート・エクスポート
- [x] 複数ページ（ページ追加・削除・切替。スワイプは Phase 4）
- [x] モニター選択・ボーダーレス全画面・最前面・フォーカスを奪わないモード
- [x] オーディオ: 出力/入力一覧、既定（通常/通信/両方）切替、音量、ミュート、入力レベル
- [x] デバイスごとの表示名・アイコン・お気に入り・並び順
- [x] オーディオプリセット（追加・編集・削除・複製・適用・部分成功の表示）
- [ ] Windows 実機でのビルド・動作確認 ← **要実機**

### Phase 2: PC モニタリング（実装済み・実機での値は検証中）
- sensors モジュール（単一のサンプリングスレッド。購読中の指標のみ取得）
- CPU: GetSystemTimes / PDH、名称、クロック
- メモリ: GlobalMemoryStatusEx
- GPU: DXGI 列挙 + PDH GPU Engine / GPU Adapter Memory、NVML（NVIDIA 温度・クロック）
- 温度: LibreHardwareMonitor Web サーバー（任意）
- 表示形式: 数値 / バー / 円形ゲージ / 折れ線 / コンパクト

### Phase 3: カレンダー・Discord（実装済み・実アカウントでは未検証）
- [x] Google OAuth（ループバック 127.0.0.1 + PKCE、読み取り専用スコープ）、資格情報マネージャー保存、オフラインキャッシュ
- [x] カレンダーウィジェット（今日 / 明日 / 7 日間 / 月、カウントダウン、詳細、ブラウザで開く、手動・自動更新、最終更新・オフライン表示、ウィジェットごとのカレンダー絞り込み）
- [x] `CalendarProvider` インターフェース（Outlook / ICS は同じ形で追加予定）
- [x] Discord: キーバインド送信（SendInput。修飾キー必須・状態不明表示）、起動状態（プロセス確認）、`discord://` で起動・表示
- [x] Discord RPC（任意・ユーザーの Client ID / Secret）: ミュート・スピーカーミュート・切断、チャンネル・参加者・発話中表示
- [ ] 実アカウント・実機での確認 ← **要ユーザー操作**

### Phase 4: 完成度向上
- アプリ別音量ミキサー、高度な外観設定、スワイプ、システムトレイ、自動起動、計測、インストーラー（NSIS/MSI）
