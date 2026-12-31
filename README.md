# Sanctuary — Living Pixel Life OS (Lịch Cá Nhân)

Ứng dụng quản lý lịch và nhịp sống hằng ngày chạy hoàn toàn trên trình duyệt bằng HTML/CSS/JS thuần — **không cần npm, không cần build**. Dữ liệu mặc định lưu trong `localStorage` của trình duyệt (local-first) và hỗ trợ đồng bộ đa thiết bị qua Google/Firestore. Giao diện tiếng Việt theo phong cách **Cozy Pixel-Modern (70/30)**: kết hợp chữ `Inter` / `JetBrains Mono` dễ đọc, bo góc pixel 2px sắc nét, bộ icon SVG `16×16` pixel thủ công và khung cảnh **Living Pixel Sanctuary** phản ứng theo mùa, ngày/đêm, thói quen và phiên tập trung.

## Tính năng
- **6 chế độ xem lịch & Life OS**: **Tháng** (kèm thanh sự kiện nhiều ngày vắt ngang tuần; trên mobile dùng **Split View** lưới chấm + danh sách ngày đang chọn), **Tuần**, **3 ngày** (tối ưu cho điện thoại), **Ngày**, **Lịch trình (Agenda 60 ngày)** và **Thống kê (Analytics)**; mini-calendar điều hướng nhanh có chấm sự kiện.
- **Trải nghiệm Mobile chuyên biệt (`<= 768px`)**: header 1 dòng gọn, **Bottom Navigation Bar** 5 tab (`Tháng`, `3 ngày`, `Lịch trình`, `Life OS`, `AI`), nút `+` nổi (FAB), AI & Life OS dạng **Bottom Sheet** vuốt xuống để đóng, cử chỉ vuốt ngang chuyển tháng/3 ngày/ngày, và nút 1 chạm **Lưu vào lịch máy (`.ics`)** chuẩn RFC 5545 để đặt báo thức gốc trên iOS/Android.
- **Lịch hẹn & Nhắc hẹn toàn diện**: tạo, sửa, xóa; hỗ trợ **Nhắc hẹn 1 thời điểm** (`pointInTime`, vd `08:00 · Đi cà phê với Tuyết`, không cần giờ kết thúc, có tick hoàn thành và tự bật nhắc đúng giờ), **Lịch hẹn** kéo tạo/di chuyển/đổi thời lượng trên lưới Tuần/Ngày hoặc kéo đổi ngày ở Tháng (đều có **Hoàn tác**); hỗ trợ **Cả ngày**, **vắt qua nửa đêm / nhiều ngày**, lặp lại hằng ngày / tuần (chọn thứ) / tháng / **năm** (có ngày kết thúc hoặc **theo số lần**, loại trừ từng buổi hoặc sửa từ buổi này trở đi); **phóng to/thu nhỏ trục giờ** (`Ctrl/Cmd + cuộn` hoặc nút `+/-`, lưu mức zoom theo máy).
- **Nền Pixel Art toàn màn hình (`480×270`) + Lịch kính mờ (Frosted Glass)**: 6 khung cảnh sống vẽ bằng Canvas 2D (**Hồ 4 mùa**, **Hải đăng**, **Trạm mưa**, **Đảo nổi**, **Chùa Nhật**, **Nhà trà bên sông**) kèm ảnh/GIF/video nền riêng (IndexedDB), chuyển đổi 4 mùa, ánh sáng **Sáng / Trưa / Chiều / Đêm**, nút **Ngắm cảnh (`P`)**, tương phản chữ đạt chuẩn WCAG AA `>= 4.5:1`.
- **Hoàn tác mọi nơi & Trạm khôi phục**: mọi thao tác xóa (sự kiện, danh mục, thói quen kèm nhật ký, mốc đếm ngược, việc cần làm, dọn dữ liệu cũ) đều có toast **Hoàn tác**; hộp dung lượng (nút đèn LED góc trái dưới) có **Trạm khôi phục** liệt kê 3 bản sao lưu gần nhất với `updatedAt` mới an toàn khi đồng bộ nhiều máy.
- **Mở offline như ứng dụng (PWA)**: có `manifest.webmanifest`, bộ icon `assets/icons/` và Service Worker `sw.js` cache theo `?v=` (không cache Firebase hay API AI), chỉ tải bản cập nhật khi người dùng bấm **Tải lại**.
- **Nhắc lịch trước giờ & Dời việc dở dang**: bộ máy nhắc lịch (`js/reminders.js`) dùng 1 timer duy nhất cho mốc gần nhất, chống nhắc trùng giữa nhiều tab, chỉ nhắc khi app đang mở và chỉ xin quyền `Notification` khi người dùng chủ động bật; thẻ **Dời việc dở dang** hỏi 1 lần/ngày cho việc hôm qua chưa xong (`Dời sang hôm nay` trong 1 lượt ghi + Hoàn tác, `Để lại`, `Bỏ`, đóng bằng `Esc`).
- **Lịch Âm Việt Nam (offline)**: tính theo thuật toán Hồ Ngọc Đức (GMT+7), hiển thị ngày âm, Mùng 1, Rằm và các ngày lễ (Tết Nguyên Đán, Giỗ Tổ Hùng Vương, Tết Trung Thu...) ngay trên view Tháng và Ngày (bật/tắt nhanh trên thanh công cụ).
- **Thói quen & Sự Kiện gom nhóm**: check 1 chạm hằng ngày, đếm chuỗi liên tiếp (streak); mục **Sự Kiện** chia thư mục thu gọn theo nhóm (`Sinh nhật`, `Misc`…), hiển thị `dd/mm/yy - Tên` kèm đếm ngày và tùy chọn **Lặp hằng năm** tự tính tới năm tiếp theo.
- **To-Do List**: thêm nhanh việc không cần chọn trước khoảng thời gian, kéo trực tiếp vào lưới Tuần/Ngày để tạo khung giờ (rồi kéo mép chỉnh thời lượng trực tiếp trên lịch) hoặc bấm nút xếp lịch nhanh trên di động, đồng bộ trạng thái hoàn thành 2 chiều; hỗ trợ bấm/chạm mở rộng tên dài tại chỗ, tooltip nổi khi chữ bị rút gọn và kéo mép phải thanh bên (`240–480px`, nháy đúp đặt lại mặc định).
- **Thống kê & Heatmap 365 ngày**: biểu đồ nhiệt pixel cả năm tổng hợp từ sự kiện, thói quen và phút tập trung; biểu đồ phân bổ thời gian theo danh mục.
- **Zen Focus Mode (`F`) & Web Audio**: màn hình tập trung toàn cảnh Pixel Sanctuary lửa trại, đồng hồ `25p` / `50p` / **Theo sự kiện**, trộn âm thanh nền chất lượng studio (**Mưa / Lửa trại / Brown Noise** trong `assets/audio/`, tự chuyển về âm tổng hợp khi offline/lỗi) kèm trình phát **Nhạc nền** (3 bản Lo-Fi CC0, vòng lặp YouTube hoặc file MP3/MP4 cục bộ), ghi chú nhanh và tự động lưu phút tập trung.
- **Bảng lệnh nhanh (`Ctrl+K` / `Cmd+K`)**: tìm sự kiện trực tiếp, nhảy nhanh tới ngày (`25/12`, `hôm nay`, `mai`, `tháng 9`), chuyển view, đổi Sáng/Tối, đổi mùa Sanctuary, mở Focus Mode hoặc tạo mới.
- **Danh mục & Giao diện**: 3 danh mục mặc định + tạo/xóa danh mục tùy chỉnh; chế độ **Sáng / Tối** và 4 bảng màu nhấn theo mùa; phím tắt đầy đủ (`?` để xem).
- **Trợ lý AI xếp lịch**: nhắn tiếng Việt tự nhiên để tạo, sửa, dời, xóa sự kiện (kể cả cả ngày, nhiều ngày, lặp hằng năm, theo số lần, danh mục tự tạo) hoặc thêm Task / Đếm ngược; hiển thị **Ghost Preview** trực tiếp trên lưới Tuần/Ngày (`Trước → Sau`) kèm cảnh báo trùng lịch; hỗ trợ **dán/tải ảnh** thời khóa biểu (`<= 4MB`) và **nhập giọng nói tiếng Việt (`vi-VN`)**.
- **Đồng bộ nhiều thiết bị** (tùy chọn): đăng nhập Google để dùng chung lịch & Life OS trên điện thoại và máy tính; chạy offline, tự đồng bộ khi có mạng.

## Cách chạy
- Cách 1: mở trực tiếp `index.html` bằng trình duyệt.
- Cách 2 (khuyến nghị để tránh hạn chế `localStorage` hoặc ES module trên `file://`): dùng static server, ví dụ:
  - `python -m http.server 8000` rồi mở `http://localhost:8000`.
  - Hoặc `npx serve .` (cần Node).

## Dùng trợ lý AI
1. Bấm biểu tượng cài đặt cạnh ô chat, chọn nhà cung cấp (Google Gemini / OpenRouter / tùy chỉnh OpenAI-compatible), dán API key cá nhân, Lưu. Tên model có thể chỉnh trực tiếp.
2. Nhập yêu cầu (hoặc bấm mic để nói tiếng Việt, hoặc dán/chọn ảnh thời khóa biểu `<= 4MB`) rồi Enter. Nếu AI hỏi làm rõ, trả lời tiếp trong cùng ô chat.
3. Xem trước thao tác (và Ghost Preview trên lưới Tuần/Ngày), bấm xác nhận để áp dụng (hoặc `Enter` / `Esc`), luôn có nút **Hoàn tác**.
4. API key chỉ lưu cục bộ trong trình duyệt (`calendar.v1.ai`), không xuất ra file JSON và không đồng bộ lên đám mây.

## Cấu trúc thư mục
```text
index.html              # Trang chính, CSP, manifest PWA, bố cục Shell + Sanctuary + Focus/CmdK
manifest.webmanifest    # Web App Manifest để cài PWA ra màn hình chính
sw.js                   # Service Worker viết tay cache theo ?v= (không cache Firebase/AI)
assets/audio/           # Âm thanh nền studio & 3 bản nhạc Lo-Fi CC0 (kèm CREDITS.md)
assets/icons/           # Bộ icon pixel PWA (SVG + PNG 192/512/maskable)
css/styles.css          # Cozy Pixel-Modern 70/30 design system, dark/light theme, 4-season accents, responsive
js/date.js              # Hàm ngày/giờ thuần (Cal.date)
js/lunar.js             # Lịch Âm Việt Nam offline GMT+7 (Cal.lunar)
js/icons.js             # Bộ icon SVG 16x16 crispEdges (Cal.icons)
js/recurrence.js        # Engine mở rộng chuỗi lặp thuần theo chuỗi ISO, an toàn DST (Cal.recurrence)
js/store.js             # Truy cập localStorage duy nhất, batch(), prefs, Life OS, sao lưu & sync (Cal.store)
js/audio.js             # Âm thanh nền Web Audio (Rain/Campfire/Brown), nhạc nền & micro-SFX (Cal.audio)
js/pixel-world.js       # Engine nền Pixel Art 480x270 6 cảnh × 4 mùa, phản chiếu nước & ánh sáng (Cal.pixelWorld)
js/calendar-views.js    # Render thuần Tháng/Tuần/Ngày/Agenda/Mini-cal, zoom --hh & AI Ghost Preview (Cal.views)
js/dialog.js            # Bẫy focus dùng chung có xếp chồng cho mọi hộp thoại/popover (Cal.dialog)
js/pickers.js           # Ô chọn ngày/giờ/danh mục hỗ trợ bàn phím đầy đủ (Cal.pickers)
js/event-form.js        # Logic tạo patch & kiểm tra form sự kiện thuần (Cal.eventForm)
js/ics.js               # Xuất sự kiện ra file .ics chuẩn RFC 5545 (Cal.ics)
js/modal.js             # Hộp thoại sự kiện, xuất .ics, nhập JSON, phím tắt, danh mục, Trạm khôi phục (Cal.modal)
js/interactions.js      # Kéo-thả tạo/di chuyển/resize, wheel zoom --hh, kéo Task vào timegrid (Cal.interactions)
js/toast.js             # Thông báo toast kèm nút Hoàn tác (Cal.toast)
js/habits.js            # Thói quen hằng ngày, streak & mốc đếm ngược có Hoàn tác (Cal.habits)
js/tasks.js             # Task Inbox, payload kéo-thả & Hoàn tác xóa việc (Cal.tasks)
js/analytics.js         # View Thống kê: Heatmap 365 ngày & phân bổ danh mục (Cal.analytics)
js/focus.js             # Zen Focus Mode overlay, bộ đếm tập trung & nút tắt nhạc nổi (Cal.focus)
js/ai.js                # Logic AI Time Architect, prompt, multimodal, validate & batch applyOps (Cal.ai)
js/ai-ui.js             # Giao diện chat AI, preview, đính kèm ảnh & voice vi-VN (Cal.aiUI)
js/cmdk.js              # Bảng lệnh nhanh Ctrl+K / Cmd+K có cache tìm kiếm (Cal.cmdk)
js/firebase-config.js   # Cấu hình Firebase web (công khai theo thiết kế) -> Cal.firebaseConfig
js/sync-core.js         # Logic đồng bộ gộp 3 chiều thuần, backend-agnostic (Cal.sync)
js/sync-ui.js           # Nút tài khoản ở header + chỉ báo trạng thái đồng bộ (Cal.syncUI)
js/pwa.js               # Đăng ký Service Worker & toast xác nhận Tải lại khi có bản mới (Cal.pwa)
js/reminders.js         # Bộ máy nhắc trước giờ 1 timer, chống trùng đa tab (Cal.reminders)
js/rollover.js          # Thẻ dời việc dở dang hằng ngày dùng batch() + Hoàn tác (Cal.rollover)
js/mobile-ui.js         # Giao diện Mobile (Bottom Nav, FAB, AI/Life OS Bottom Sheet, trạng thái offline) (Cal.mobile)
js/app.js               # Trạng thái UI, phím tắt toàn cục & điều phối các module
js/sync.js              # ES module: nạp Firebase SDK từ CDN gstatic và gắn backend vào Cal.sync
firestore.rules         # Quy tắc bảo mật Firestore (publish thủ công)
tests/
  helpers.js            # Sandbox Node vm giả lập DOM/Canvas/localStorage và cloud giao dịch
  lint.js               # Kiểm tra tĩnh 12 rule kiến trúc (kèm lint-allow.json & lint-fixtures/)
  run.js                # Bộ chạy test tự động (618 test, nạp thêm tests/cases/*.js)
  bench.js              # Đo hiệu năng trước/sau so với tests/baseline.json
  live-ai.js            # Script test độc lập với OpenRouter thật
AGENTS.md               # Quy trình làm việc git/kiểm thử trong repo
ARCHITECTURE.md         # Kiến trúc chi tiết, schema & ranh giới module
README.md               # Tài liệu hướng dẫn sử dụng
```

## Đồng bộ đa thiết bị (Firebase Auth + Firestore)
Mặc định mọi dữ liệu nằm trong `localStorage` của trình duyệt. Khi đăng nhập Google, dữ liệu được đồng bộ qua Firestore tài liệu `users/{uid}/calendar/state` (tương thích hoàn toàn với `firestore.rules`: chỉ cho phép 4 khóa cấp cao `events`, `settings`, `schemaVersion`, `updatedAt`). App vẫn **local-first**: dùng được offline, chưa đăng nhập vẫn chạy đầy đủ tính năng.

- **Dữ liệu ĐƯỢC đồng bộ**:
  - `events` (gồm cả `allDay`, `endDate`, `taskId`, `completed`, `recurrence`...)
  - `settings` đồng bộ: `hiddenCategories`, `customCategories`, `habits`, `habitLogs`, `tasks`, `countdowns`, `focusMinutesByDate`.
- **Dữ liệu CHỈ LƯU CỤC BỘ trên từng máy (không bao giờ đồng bộ)**:
  - Cài đặt AI (`calendar.v1.ai`, gồm API key theo từng nhà cung cấp)
  - Tùy chọn hiển thị/thiết bị (`calendar.v1.prefs`): `sidebarCollapsed`, `sidebarWidth`, `view`, `theme`, `hourHeight`, `showLunar`, `soundSfx`, `seasonMode`, `pixelScene`, `pixelCustomBgId`.

### Thiết lập (làm một lần)
1. Vào [Firebase console](https://console.firebase.google.com) → tạo project (gói Spark miễn phí). Không cần Analytics, Hosting hay Storage.
2. **Build → Authentication → Sign-in method** → bật **Google**.
3. **Authentication → Settings → Authorized domains** → thêm tên miền triển khai (ví dụ `j44thesailor.github.io`) và `localhost`.
4. **Build → Firestore Database → Create database** (production mode).
5. **Publish `firestore.rules`**: Firestore Database → tab **Rules** → dán toàn bộ nội dung file `firestore.rules` → **Publish** (hoặc `firebase deploy --only firestore:rules`).
6. Điền `js/firebase-config.js` bằng cấu hình web app từ Firebase console (giá trị công khai theo thiết kế; bảo mật nằm ở `firestore.rules`). Không cần npm vì SDK được nạp từ CDN `gstatic` trong `js/sync.js`.
7. **Bật GitHub Pages**: repo → Settings → Pages → Source: nhánh `main` (thư mục `/ (root)`). App chạy tại `https://j44thesailor.github.io/calendar/`.

### Dùng trên điện thoại
- Mở địa chỉ GitHub Pages bằng Safari/Chrome → bấm **Đăng nhập Google**.
- Thêm vào màn hình chính: iPhone (Safari): nút Chia sẻ → *Thêm vào MH chính*; Android (Chrome): menu ⋮ → *Thêm vào màn hình chính / Cài đặt ứng dụng*.
- Nếu trình duyệt chặn popup đăng nhập, app tự chuyển sang đăng nhập chuyển hướng (redirect). Trên trình duyệt chặn lưu trữ bên thứ ba khi `authDomain` khác tên miền trang, hãy cho phép popup rồi thử lại.

### Cách hoạt động ngắn gọn
- Mỗi thay đổi dữ liệu người dùng → chờ ~1 giây → ghi tài liệu `users/{uid}/calendar/state`. Thay đổi từ thiết bị khác tự cập nhật qua `onSnapshot`.
- Lần đăng nhập đầu tiên trên máy đã có dữ liệu và đám mây cũng có dữ liệu: **gộp tự động** (`events`, `habits`, `tasks`, `countdowns` theo `id` lấy `updatedAt` mới hơn; `customCategories` hợp nhất theo `id`; `habitLogs` gộp theo ngày; `focusMinutesByDate` lấy giá trị lớn hơn mỗi ngày), sao lưu bản máy và hiện toast **Hoàn tác**.
- Đổi sang tài khoản Google khác trên cùng máy: dữ liệu trên máy được sao lưu rồi thay bằng dữ liệu của tài khoản mới (không trộn giữa hai tài khoản).
- Chỉ báo ở thanh trạng thái: icon đã đồng bộ / đang đồng bộ / offline hoặc lỗi (rê chuột để xem chi tiết).

## Chạy test & lint
```text
node tests/lint.js
node tests/run.js --tz=Asia/Ho_Chi_Minh
```
Không cần npm hay trình duyệt. `tests/lint.js` kiểm tra 12 rule kiến trúc; `tests/run.js --tz=Asia/Ho_Chi_Minh` chạy toàn bộ bộ test theo múi giờ Việt Nam bằng sandbox Node `vm` trong `tests/helpers.js`.

## Chạy test AI với OpenRouter thật (tests/live-ai.js)
`tests/live-ai.js` là script độc lập (không nằm trong `tests/run.js`), chạy các nhóm **A, C, D, E, F** đối với endpoint **OpenRouter thật** qua `Cal.ai.plan()` trong sandbox `vm` (không sửa dữ liệu lịch thật).

Yêu cầu: thiết lập biến môi trường `OPENROUTER_API_KEY` và `AI_MODEL` (không ghi key vào file/log/commit). Base URL mặc định `https://openrouter.ai/api/v1`, ghi đè qua `AI_BASE_URL`.

```text
# Windows (PowerShell)
$env:OPENROUTER_API_KEY="<key_cua_ban>"; $env:AI_MODEL="<ten_model>"; node tests/live-ai.js

# Linux / Mac
export OPENROUTER_API_KEY="<key_cua_ban>"; export AI_MODEL="<ten_model>"; node tests/live-ai.js

# Chạy nhóm chọn lọc (ví dụ A và D)
node tests/live-ai.js A D
```

## Định dạng JSON xuất/nhập
- Nút **Xuất JSON** tải file `calendar-backup-YYYY-MM-DD.json` chứa `schemaVersion`, `events`, `settings`, `exportedAt`, `app: "haha-calendar"` (không bao gồm API key trong `calendar.v1.ai`).
- **Nhập JSON** chấp nhận mảng sự kiện hoặc object có trường `events`; hỗ trợ **Trộn** (theo `id`) hoặc **Thay thế** (kèm **Hoàn tác**).
- `recurrence`: `null` hoặc `{ "freq": "daily|weekly|monthly|yearly", "interval": 1..365, "byWeekdays": [0..6], "until": "YYYY-MM-DD"|null, "count": 1..999, "exdates": ["YYYY-MM-DD"] }`.
- Giới hạn sự kiện: tiêu đề tối đa 120 ký tự, mô tả tối đa 2000 ký tự (tự cắt khi nhập); file nhập tối đa 5MB.

## Giới hạn đã biết
- Dữ liệu cục bộ nằm trong `localStorage` của trình duyệt; nếu chưa đăng nhập đồng bộ đám mây và xóa dữ liệu trình duyệt, lịch sẽ mất.
- Bộ nhớ `localStorage` hữu hạn (~5MB); khi đầy, thao tác ghi sẽ báo lỗi và giữ nguyên dữ liệu cũ.
- Khi mở dữ liệu có `schemaVersion` mới hơn, app chuyển sang chế độ chỉ đọc (và tạm dừng đồng bộ).
- Đồng bộ **gộp 3 chiều theo từng mục**, so với lần đồng bộ gần nhất: phần thêm, sửa, xóa ở các thiết bị khác nhau đều được giữ. Chỉ khi hai thiết bị cùng sửa **một** mục thì bản có `updatedAt` mới hơn thắng (có thông báo); mục bị xóa ở một nơi nhưng vừa được sửa ở nơi khác thì được giữ lại. Lần gộp đầu tiên chưa có mốc so sánh nên mục đã xóa ở một phía có thể xuất hiện lại.
- Đồng bộ dùng `updatedAt` theo đồng hồ thiết bị khi gộp; đồng hồ lệch nhiều có thể chọn nhầm bản mới hơn.
- Toàn bộ lịch và dữ liệu Life OS đồng bộ nằm trong 1 tài liệu Firestore (giới hạn 1 MiB): cảnh báo ở ~800 KB, ngừng đẩy ở ~950 KB.
