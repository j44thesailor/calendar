// lint-path: js/modal.js
// lint-expect: 9
desc.innerHTML = ev.description;
desc.innerHTML = "" + ev.title;
desc.innerHTML += "";
desc["innerHTML"] = ev.title;
desc.outerHTML = x;
desc.insertAdjacentHTML("beforeend", x);
document.write(x);
eval(x);
new Function(x);
