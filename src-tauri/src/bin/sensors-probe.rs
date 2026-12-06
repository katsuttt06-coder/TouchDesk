//! 開発用ツール: センサーの実測値を JSON で表示する（アプリは起動しない）。
//! 使い方: cargo run --bin sensors-probe -- [回数=5] [間隔ms=1000] [LHMポート]
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let n = args.get(1).and_then(|s| s.parse().ok()).unwrap_or(5);
    let interval = args.get(2).and_then(|s| s.parse().ok()).unwrap_or(1000);
    let port = args.get(3).and_then(|s| s.parse().ok());
    for s in touchdesk_lib::sensors::probe(n, interval, port) {
        println!("{}", serde_json::to_string_pretty(&s).unwrap_or_default());
    }
}
