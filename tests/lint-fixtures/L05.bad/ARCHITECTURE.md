<!-- lint-expect: 6 -->
| Order | File | Global | Allowed Dependencies | Responsibility |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `js/date.js` | `Cal.date` | None | Ngày giờ, không dùng `Cal.store`. |
| 2 | `js/store.js` | `Cal.store` | `Cal.date` | Dữ liệu. |
| 3 | `js/dialog.js` | `Cal.dialog` | None | Bẫy focus. |
| 4 | `js/gone.js` | `Cal.gone` | None | Đã xóa. |
