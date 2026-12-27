// lint-path: js/audio.js
// lint-expect: 2
frame.contentWindow.postMessage(JSON.stringify({
  event: "command", args: [1, "*"]
}), "*");
frame.contentWindow.postMessage(msg, { targetOrigin: "*" });
