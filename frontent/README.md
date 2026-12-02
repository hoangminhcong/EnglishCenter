# Giao diện English Center

[Hướng dẫn chạy Client và Admin](../README.md)

- `apps/client-web` phục vụ khách và học viên. Sau khi đăng nhập, học viên có thể xem lịch sử làm bài và đổi mật khẩu.
- `apps/staff-web` là cổng Admin. Mục **Đăng ký tư vấn** nhận dữ liệu từ form Client. Mục **Tạo lịch khai giảng** quản lý các lớp hiển thị trong lịch công khai.
- `packages/contracts`, `packages/api-client`, `packages/ui` và `packages/utils` chứa kiểu dữ liệu, HTTP client, thành phần giao diện và tiện ích dùng chung.

Dùng các biến `VITE_API_BASE_URL`, `VITE_CLIENT_APP_URL`, `VITE_STAFF_APP_URL` theo môi trường. Bản build mặc định gọi `/api/v1` trên cùng origin.
