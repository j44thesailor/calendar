| Order | File | Global | Allowed Dependencies | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `js/date.js` | `Cal.date` | None | Ngày giờ, không dùng `Cal.store`. |
| 2 | `js/store.js` | `Cal.store` | `Cal.date` | Dữ liệu. |
| 3 | `js/dialog.js` | `Cal.dialog` | None | Bẫy focus. |
| 4 | `js/views.js` | `Cal.views` | `Cal.date`, `Cal.store` (optional guard), `Cal.dialog` (optional) | Vẽ. |
| 5 | `js/sync-core.js` | `Cal.sync` | `Cal.store` | Đồng bộ. |
| 6 | `js/app.js` | — | Orchestrates all `Cal.*` modules | Nối. |
| 7 | `js/sync.js` | — | Attaches to `Cal.sync` (`<script type="module">`) | Firebase. |
