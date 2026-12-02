# API English Center

API phục vụ Client và Admin qua `/api/v1`. Xem [hướng dẫn khởi chạy](../README.md). Schema nằm trong [src/db/schema.sql](src/db/schema.sql). Khi triển khai lên PostgreSQL mới, tạo database trước, sau đó chạy `npm run db:migrate` và `npm run db:seed`.

| Phương thức | Đường dẫn | Chức năng |
| --- | --- | --- |
| POST | `/public/consultations` | Nhận thông tin tư vấn từ form Client |
| GET | `/staff/consultations` | Tìm và lọc đăng ký theo `q`, `source`, `page` |
| GET | `/staff/student-accounts` | Admin xem tài khoản học viên theo `q`, `status`, `page` |
| GET | `/public/schedules?month=12&year=2026` | Xem lịch khai giảng đã công bố |
| GET, POST | `/staff/training/schedules` | Xem và tạo lịch |
| PUT | `/staff/training/schedules/:id` | Sửa thông tin, trạng thái hoặc thiết lập công bố |

Định tuyến cho các chức năng còn lại nằm trong [src/routes/index.ts](src/routes/index.ts). API đọc biến `CLIENT_ADMIN_DATABASE_URL` khi phục vụ người dùng và `TEST_DATABASE_URL` khi kiểm thử.
