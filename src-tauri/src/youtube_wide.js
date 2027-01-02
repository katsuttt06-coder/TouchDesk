// 引数: css（文字列）, on（真偽値）。何度実行しても同じ結果になる
((css, on) => {
  if (location.hostname !== "www.youtube.com") return;
  let sheet = window.__touchdeskWide;
  if (!sheet) {
    if (!on) return;
    sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    window.__touchdeskWide = sheet;
  }
  const rest = document.adoptedStyleSheets.filter((s) => s !== sheet);
  document.adoptedStyleSheets = on ? [...rest, sheet] : rest;
  // プレーヤーの操作バーの幅を計算し直してもらう
  requestAnimationFrame(() => window.dispatchEvent(new Event("resize")));
})
