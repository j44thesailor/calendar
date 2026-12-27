Cal.views = { a: Cal.date, b: Cal.store.x };
if (Cal.dialog && Cal.dialog.isOpen()) Cal.views.a = 1;
const text = `${Cal.audio.volume} Cal.modal`;
const { sync, store } = window.Cal;
Cal["pickers"].open(text, sync, store);
