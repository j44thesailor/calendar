// lint-path: js/audio.js
// postMessage(msg, "*") là cách viết sai
if (typeof frame.contentWindow.postMessage === "function") {
  frame.contentWindow.postMessage(JSON.stringify({ a: "*" }), "https://www.youtube-nocookie.com");
}
client.postMessage("*");
