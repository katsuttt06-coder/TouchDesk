# TouchDesk 技術調査（Phase 0）

調査日: 2026-12-06
調査環境: Linux クラウドコンテナ（Windows 実機・タッチパネルなし）

> **重要な前提**: この調査は公式ドキュメントと公開情報に基づく机上調査と、Linux 上での Windows ターゲット向けコンパイル検証（`cargo check --target x86_64-pc-windows-msvc`）までです。
> Windows 実機での動作、タッチパネルでの操作、実測のメモリ・CPU 使用量は **未検証** です。各項目の「検証状況」欄を参照してください。

---

## 1. Electron と Tauri の比較

| 観点 | Electron | Tauri 2 | 判定 |
|---|---|---|---|
| 常駐時メモリ | Chromium と Node.js をアプリごとに同梱。最小構成でも複数プロセス・数百 MB 規模になりやすい | OS の WebView2（Edge 共有ランタイム）を使用。バックエンドは Rust のネイティブプロセス。一般に Electron より小さい | Tauri 有利（実測は未実施） |
| CPU/GPU 負荷 | レンダラーは同等（どちらも Chromium 系）。Node のイベントループ分のオーバーヘッドあり | レンダラーは同等。バックエンドはネイティブスレッドで軽量 | ほぼ同等〜Tauri やや有利 |
| Core Audio 連携 | N-API の C++ アドオン、または C# 等の別プロセスが必要 | Rust の `windows` クレートから COM を直接呼び出せる（同一プロセス） | **Tauri 有利** |
| ハードウェア情報 | PDH/NVML はアドオン経由。LibreHardwareMonitor(.NET) は別プロセス | PDH・DXGI・NVML は Rust から直接。LibreHardwareMonitor は別プロセス（どちらも同じ） | Tauri やや有利 |
| Discord 連携 | IPC（名前付きパイプ）は Node から容易 | 名前付きパイプは Rust（tokio）から容易 | 同等 |
| ウィジェット拡張性 | フロントは React で同じ | フロントは React で同じ | 同等 |
| UI 自由度 | 同等（Chromium） | 同等（WebView2 = Chromium 系） | 同等 |
| 開発・保守 | JS/TS のみで完結しやすい。情報量が多い | Rust の知識が必要。ただし unsafe な COM 部分はモジュールに閉じ込められる | Electron やや有利 |
| セキュリティ | contextIsolation 等の設定が必要 | capability による許可制。任意コマンド実行は既定で不可 | Tauri 有利 |

### 結論: **Tauri 2 + React + TypeScript を採用**

- 長時間常駐の軽量性、Core Audio を同一プロセスで扱えること、許可制 IPC によるセキュリティを重視。
- Rust の COM 呼び出しは `src-tauri/src/audio/` に隔離し、フロントエンドからは型付きコマンドのみで扱う。
- 実測メモリ・CPU は Windows 実機でのビルド後に計測して報告する（**未計測**）。

---

## 2. Windows オーディオ（Core Audio API）

| 機能 | API | 公開/非公開 | 実現性 |
|---|---|---|---|
| デバイス一覧 | `IMMDeviceEnumerator::EnumAudioEndpoints`（eRender / eCapture, DEVICE_STATE_ACTIVE） | 公開 | 可 |
| デバイス名 | `IPropertyStore` + `PKEY_Device_FriendlyName` | 公開 | 可 |
| デバイス ID | `IMMDevice::GetId`（エンドポイント ID 文字列。表示名ではなくこれで識別） | 公開 | 可 |
| 既定デバイス取得 | `GetDefaultAudioEndpoint(flow, eConsole / eCommunications)` | 公開 | 可 |
| **既定デバイス変更** | `IPolicyConfig::SetDefaultEndpoint` | **非公開（undocumented）** | 可（下記注意） |
| 接続・切断・既定変更の検知 | `IMMNotificationClient` | 公開 | 可 |
| 音量・ミュート | `IAudioEndpointVolume` | 公開 | 可 |
| 入力レベル | `IAudioMeterInformation::GetPeakValue` | 公開 | 可（ポーリング必要） |
| アプリ別音量 | `IAudioSessionManager2` / `ISimpleAudioVolume` | 公開 | 可（Phase 4） |
| アプリ別出力先変更 | `IAudioPolicyConfigFactory`（Windows 10 1803+ の非公開 WinRT 内部 API） | 非公開 | **見送り**（後述） |

### 既定デバイス変更について（非公開 API の採用）

Windows には既定の再生/録音デバイスを変更する **公開 API が存在しません**。Microsoft のドキュメントでも既定デバイスはユーザーが選ぶものとされています。
実用的な手段は以下のとおりです。

1. **`IPolicyConfig`（CLSID `870af99c-171d-4f9e-af0d-e63df40c2bc9` の PolicyConfigClient）** — Windows 7 から Windows 11 まで多くのツール（SoundSwitch、EarTrumpet、AudioDeviceCmdlets、SoundVolumeView など）が使用している事実上の標準手段。
2. 外部ツール（NirSoft SoundVolumeView など）の呼び出し — 内部で同じ API を使っており、さらに任意プロセス起動が必要になるため不採用。
3. Windows の設定画面を開く（`ms-settings:sound`）— 確実だがワンタッチ切り替えにならない。**フォールバックとして採用**。

**採用**: 1. `IPolicyConfig`
- **採用理由**: 管理者権限不要、同一プロセスで完結、長年 Windows のバージョンをまたいで同じ IID で動作している実績。
- **互換性リスク**: 非公開のため、Windows アップデートでインターフェースが変わると変更が失敗する可能性がある。
- **対策**: 呼び出し後に `GetDefaultAudioEndpoint` で実際の既定デバイスを再取得して照合し、一致した場合のみ成功として UI を更新する。失敗時は「Windows のサウンド設定を開く」ボタンを表示する。
- eConsole（通常の既定）と eCommunications（既定の通信デバイス）は個別に設定する。「両方」は 2 回呼び出し、片方だけ成功した場合は部分成功として表示する。（`eMultimedia` は eConsole と同じ扱いでまとめて設定）

### 注意事項（ユーザーへの案内）
- Discord、OBS、ゲームなど **アプリ側で固定の入出力デバイスを指定している場合、Windows の既定デバイス変更は反映されません**。各アプリで「既定（Default）」を選ぶ必要があります。UI に案内を表示します。
- Bluetooth ヘッドセットは「ヘッドセット（通話用）」と「ステレオ」が別エンドポイントになることがあります。

### 検証状況
- Rust コードは Windows ターゲット向けに型チェック（`cargo check`）のみ実施。**実機での切り替え・音量変更・通知受信は未検証**。

---

## 3. CPU・GPU・メモリ情報（Phase 2 で実装）

| 項目 | 手段 | 管理者権限 | 備考 |
|---|---|---|---|
| CPU 使用率 | `GetSystemTimes` または PDH `\Processor Information(_Total)\% Processor Utility` | 不要 | タスクマネージャーと同じ値は `% Processor Utility` |
| CPU 名称 | レジストリ `HKLM\HARDWARE\DESCRIPTION\System\CentralProcessor\0\ProcessorNameString` | 不要 | |
| CPU クロック | PDH `% Processor Performance` × 基本クロック | 不要 | 実効クロックの近似値 |
| **CPU 温度** | WMI `MSAcpi_ThermalZoneTemperature` は多くの PC で不正確・管理者必須。正確な値はカーネルドライバ経由（LibreHardwareMonitor） | **必要** | 下記参照 |
| メモリ | `GlobalMemoryStatusEx` | 不要 | |
| GPU 使用率 | PDH `\GPU Engine(*)\Utilization Percentage`（タスクマネージャーと同じ） | 不要 | NVIDIA/AMD/Intel 共通 |
| VRAM 使用量 | PDH `\GPU Adapter Memory(*)\Dedicated Usage` + DXGI の総容量 | 不要 | 共通 |
| GPU 名称・複数 GPU | DXGI `EnumAdapters1` | 不要 | LUID で PDH と対応付け |
| GPU 温度・クロック | NVIDIA: NVML（ドライバ同梱 `nvml.dll`）。AMD: ADLX。Intel: 公開手段が限定的 | 不要（NVML） | ベンダー別プロバイダ構造 |

### LibreHardwareMonitor について
- 2025 年 3 月、旧来のドライバ **WinRing0 が Microsoft Defender により脆弱ドライバ（VulnerableDriver:WinNT/Winring0）として検出** されるようになり、多くの監視ツールが影響を受けました。LibreHardwareMonitor などは後継の **PawnIO** ドライバへ移行しています。
- いずれにせよ CPU 温度の取得には **カーネルドライバと管理者権限** が必要です。要件「管理者権限を常時要求しない」に従い、TouchDesk 本体は管理者権限なしで動作させます。
- **方針**: CPU 温度などドライバが必要な値は「任意の外部センサー提供元」として扱う。ユーザーが LibreHardwareMonitor を別途（必要なら管理者として）起動し、その **リモート Web サーバー（`/data.json`）** を有効にした場合のみ読み取る。未設定時は「取得不可」と表示する。

### 検証状況
- **未実装・未検証**（Phase 2）。

---

## 4. Discord 連携

公式ドキュメント（[RPC](https://docs.discord.com/developers/topics/rpc)）の確認結果:

- ローカルの Discord クライアントとは **IPC（名前付きパイプ `\\.\pipe\discord-ipc-0`〜`9`）** で通信できる。
- `GET_SELECTED_VOICE_CHANNEL`（接続中チャンネル・参加者）、`SET_VOICE_SETTINGS`（`mute` / `deaf`）、`SELECT_VOICE_CHANNEL`（`null` で切断）、`VOICE_STATE_*`・`SPEAKING_START/STOP`・`VOICE_SETTINGS_UPDATE` の購読が定義されている。
- ただし RPC は **承認済みテスター制**: 「For connections to the RPC server, a list of approved testers is used to restrict access while you're still developing.」開発中のアプリはテスター（最大 50 人）として登録されたアカウントでのみ使える。一般配布には Discord の承認が必要で、現在は新規プロジェクトに Discord Social SDK が推奨されている。
- `rpc` / `rpc.voice.read` / `rpc.voice.write` 等のスコープで OAuth 認可が必要。ユーザー自身が Discord Developer Portal でアプリを作り、自分をテスターにすれば個人利用は可能と考えられる（**未検証**）。

### 実現できる / できない機能の整理

| 機能 | 方式 | 実現性 |
|---|---|---|
| Discord 起動状態 | プロセス一覧（`Discord.exe`）の確認 | 可（公式 API 不要） |
| Discord 起動・ウィンドウ表示 | `discord://` URI で起動 / 既存ウィンドウを前面化 | 可 |
| マイクミュート・Deafen 切替 | **A. グローバルキーバインド**（ユーザーが Discord 側で設定したキーを `SendInput` で送信） | 可（状態は取得不可） |
| 〃 | B. RPC `SET_VOICE_SETTINGS`（ユーザー自身の Developer アプリ + テスター登録） | 条件付き可 |
| ボイス切断 | A. キーバインド（Discord の「切断」キーバインド） / B. RPC | A: 可、B: 条件付き |
| 接続状態・サーバー名・チャンネル名・参加者・アバター・発話中・自分のミュート状態 | RPC のみ | **RPC 設定時のみ**。未設定時は「状態不明」 |

**禁止事項の遵守**: ユーザートークンの取得、Self-bot、非公式 API、クライアント改変、プロセスへの注入は一切行わない。

**採用**: Phase 3 で A（キーバインド送信）を基本機能、B（RPC）をユーザーが Client ID を設定した場合の任意機能として実装。キーバインド送信は状態を変えるだけで、結果は分からないため UI では「状態不明」を表示する。

### 検証状況
- **未実装・未検証**（Phase 3）。`SendInput` が Discord のグローバルキーバインドとして認識されるかは実機確認が必要。

---

## 5. Google カレンダー認証

- デスクトップアプリ向けには **OAuth 2.0 のインストール型アプリフロー（ループバック IP リダイレクト `http://127.0.0.1:<port>` + PKCE）** が推奨（[公式](https://developers.google.com/identity/protocols/oauth2/native-app)）。
- Google の「デスクトップアプリ」クライアントでも **client_secret がトークン交換時に要求される** 運用が続いている。デスクトップアプリでは秘密として扱えない値だが、ソースコードには書かず、ユーザーが自分の Google Cloud プロジェクトで作成した Client ID / Secret を設定画面から入力する方式とする。
- スコープは最小権限の `https://www.googleapis.com/auth/calendar.readonly`（または `calendar.events.readonly` + `calendar.calendarlist.readonly`）。これらは「機密性の高いスコープ」のため、未審査アプリでは警告画面が出る。**テストモードのままだとリフレッシュトークンは 7 日で失効** する点を README に明記する。
- トークン保存: **Windows 資格情報マネージャー（Credential Manager）** に Rust の `keyring` クレート経由で保存。JSON 設定には保存しない。
- オフライン時: 最後に取得した予定をローカルにキャッシュして表示、最終更新日時を表示。
- 拡張性: `CalendarProvider` インターフェース（Google / 将来 Outlook(Microsoft Graph) / ICS）。

### 検証状況
- **未実装・未検証**（Phase 3）。

---

## 6. タッチ操作・マルチモニター・フォーカス

| 項目 | 手段 | 備考 |
|---|---|---|
| モニター一覧 | Tauri `available_monitors()`（内部で `EnumDisplayMonitors`） | 名前・位置・サイズ・スケール |
| 表示先移動 | ウィンドウ位置をモニター座標へ移動後にフルスクリーン化 | |
| ボーダーレス全画面 | `decorations: false` + `set_fullscreen(true)` | |
| 最前面 | `set_always_on_top` | |
| DPI | WebView2 は Per-Monitor DPI v2 対応。CSS ピクセルで設計し、ボタンは 44×44 CSS px 以上 | |
| タッチ | WebView2 は Pointer Events に対応。`touch-action` を制御してスクロール/ズームを抑止 | |
| モニター切断時 | 起動時・ウィンドウ移動時に保存済みモニターを照合し、見つからなければプライマリへフォールバック | |

### タッチ時のフォーカス問題（ゲームへの影響）
- 通常、タッチ（クリック）されたウィンドウはアクティブになり、**メインモニターのゲームがフォーカスを失う**（全画面ゲームは最小化・入力停止の可能性）。
- 対策: 通常操作モードではウィンドウに **`WS_EX_NOACTIVATE`** 拡張スタイルを付与し、タッチしてもアクティブ化しないようにする。編集モード（文字入力が必要）では外す。
- 制約: `WS_EX_NOACTIVATE` ではキーボード入力が届かない（Esc による全画面解除も通常モードでは効かない）→ 画面上の「全画面解除」ボタンとトレイメニューで代替。WebView2 での挙動は **実機検証が必要**。

### 検証状況
- タッチ・マルチモニター・フォーカス制御はすべて **未検証**。

---

## 7. 採用技術まとめ

| 分類 | 採用 |
|---|---|
| アプリ基盤 | Tauri 2（Rust） |
| UI | React 19 + TypeScript + Vite + Tailwind CSS 4 |
| 状態管理 | Zustand |
| アイコン | Lucide |
| グリッド | react-grid-layout（タッチ対応、編集モード時のみドラッグ・リサイズ有効） |
| グラフ | Phase 2 で軽量な自作 SVG/Canvas スパークライン（Recharts は必要時のみ） |
| オーディオ | Rust `windows` クレート（Core Audio）+ 非公開 `IPolicyConfig` |
| 設定保存 | `%APPDATA%\com.touchdesk.app\settings.json`（Rust 側で書き込み、入力は zod とserde で二重検証） |
| 資格情報 | Windows 資格情報マネージャー（Phase 3） |

## 参考
- Discord RPC: https://docs.discord.com/developers/topics/rpc
- Google OAuth 2.0 for Desktop Apps: https://developers.google.com/identity/protocols/oauth2/native-app
- Microsoft Defender WinRing0 アラート: https://support.microsoft.com/windows/security/threat-malware-protection/microsoft-defender-antivirus-alert-vulnerabledriver-winnt-winring0
- Default Audio Endpoint Selection: https://learn.microsoft.com/en-us/windows-hardware/drivers/audio/default-audio-endpoint-selection
- com-policy-config（IPolicyConfig の Rust 定義例）: https://lib.rs/crates/com-policy-config
