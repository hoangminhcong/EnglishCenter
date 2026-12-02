# HANDOFF.md — Bàn giao & Trí nhớ dự án

## 1. Phiên vừa rồi

- **Yêu cầu** — Nhập lịch khai giảng theo bảng Zenlish cho bốn khóa FOUND, BEGIN, CAM và SUB trên website cục bộ.
- **Công việc đã làm** — Thêm lịch tham khảo vào `/schedule`, lọc theo cơ sở/tháng và hiển thị nhóm Online. Dòng tham khảo giữ ngày/tháng từ nguồn và không nhận đăng ký. Bổ sung kiểm thử cho bộ lọc lịch tham khảo và API lớp thật.
- **Thay đổi DB** — Áp dụng `022_opening_schedule_references.sql` và nhập 524 dòng, gồm 476 lịch tại sáu cơ sở và 48 lịch Online linh hoạt. Giữ dữ liệu lớp và ghi danh độc lập.
- **Kết quả kiểm chứng** — Typecheck backend và client thành công. Đạt 132 kiểm thử backend và 18 kiểm thử client. API đang chạy trả đủ 524 dòng khi kiểm tra cả 12 tháng.
- **Việc cần người dùng làm** — Xem `/schedule` và chọn cơ sở, tháng. Khi có dữ liệu tuyển sinh thật, mở lớp qua màn hình quản lý lớp để bật tư vấn.

## 2. Các điểm đang mở

- Tab Combo khóa học ở `/courses?tab=combos` cần ít nhất hai khóa trong danh mục để tạo combo đầu tiên. Phần tích hợp vào quy trình Sales vẫn đang mở.

- Khi triển khai đăng ký qua Sale, lưu riêng học phí và thứ tự các khóa từ combo mẫu vào hồ sơ tại thời điểm đăng ký.

- Bước 07 đã có API tiếp nhận khách web. Lead mới lưu được với `assigned_sale_id` trống và có thể được giao cho Sales bằng API cập nhật. Quy tắc tự động chia khách theo cơ sở hay phân công thủ công đang chờ người dùng chọn.
- Học liệu bước 13 chỉ hiện trên website khi thuộc phạm vi `public_web`, chuyên mục L&R hoặc review đề, trạng thái published và tệp ready. Quyền tải tệp bên ngoài hệ thống do nơi lưu trữ quản lý. Những giá trị cũ `ZIP`, `ARTICLE` và `BY_GROUP` được giữ trong cơ sở dữ liệu và nằm ngoài hợp đồng màn hình quản trị bước 13.
- Thông tin liên hệ ở đầu và chân trang client-web vẫn dùng cấu hình tĩnh.
- Bài còn mở nhận lượt nộp sau hạn với trạng thái `LateSubmitted`. Cổng học viên đọc `student_submission_results` theo ID hồ sơ học viên đã xác thực. Điểm Demo tự báo có cờ xác nhận riêng. Bảng điểm giảng viên tính theo các đầu điểm đã có, với trọng số bài tập 15%, quiz và đánh giá thường xuyên 15%, giữa khóa 30%, cuối khóa 40%.
- Đơn quay lại chưa chọn lớp đưa học viên vào hàng chờ và giữ ghi danh bảo lưu để nối học phí khi xếp lớp. Đơn học lại miễn học phí dùng khóa học đã hoàn tất. Thời hạn bảo lưu mặc định là 60 ngày kể từ ngày hiệu lực khi học viên để trống.
- Kế toán dùng ghi danh gốc làm căn cứ thu và lớp hiện tại để quản lý công nợ. Chuyển khoản chờ đối soát giữ chỗ trong hạn mức thu. Hoàn phí hoàn tất làm giảm thực thu ròng, số còn nợ vẫn tính từ số phải thu trừ số đã xác nhận. Tích hợp gọi trực tiếp `POST /staff/accounting/payments` hoặc `/refunds` cần dùng lại cùng `Idempotency-Key` cho cùng lần nộp khi mất phản hồi.
- Khi tạo học viên từ hồ sơ Sales chỉ có điểm tổng, bước 08 giữ nguyên tổng và để điểm thành phần mặc định bằng 0 đến khi có số liệu. Với học viên chờ chưa chọn khóa, hàng chờ tra khóa đang dùng có slug `foundation-toeic`; nếu thiếu khóa này, Giáo vụ cần chọn khóa trên hồ sơ trước khi xác nhận.
- Quy tắc lịch đã chốt ở bước 06 vẫn áp dụng khi kiểm tra xung đột. Khóa 24 buổi chỉ có 20 buổi thực tế nếu chỉ 20 buổi nằm trong hạn, kể cả ngày kết thúc.
- Với lớp, HTTP dùng UUID khóa học, mã cơ sở và UUID tài khoản giảng viên. Bảng `classes` giữ UUID cơ sở và hồ sơ nhân sự. Bước 08 khóa lớp trước khi đếm học viên có ghi danh `ACTIVE` hoặc `HOLD`. Khi chuyển lớp, khóa các lớp theo thứ tự UUID.
- Lịch công khai gồm lớp đã công bố ở trạng thái `OPEN`, `UPCOMING` hoặc `FULL` thuộc khóa và cơ sở đang hiển thị. Lịch linh hoạt chỉ sinh buổi khi có thứ và giờ cụ thể. Giáo trình dùng chung toàn trung tâm. Lớp giữ `syllabus_version_id` đã gắn khi mở.
- Sales dùng `GET /staff/config/toeic/lookup` để đọc thang và mốc đang hoạt động. Khi xếp lớp, Giáo vụ lấy cam kết và học phí tại thời điểm lập hồ sơ. Khi công bố đề mới, gọi `getActiveConversion(scaleVersionId, db)` trong `toeic-config.service.ts` và lưu ID vào phiên bản đề. Khi chấm bài đủ điều kiện, gọi `convertScores(conversionVersionId, listening, reading, db)`, mỗi kỹ năng truyền `{ correct, total }`. Đề cũ chưa gắn ID vẫn giữ dữ liệu quy đổi gốc trong `score_scale_versions.conversion_table`.
- Danh mục khóa/học phí dùng chung toàn trung tâm. API quản trị yêu cầu phạm vi `ALL`. Các màn hình nghiệp vụ dùng `GET /staff/courses/lookup` và `GET /staff/tuition-policies/lookup` theo quyền tương ứng. Học phí tra cứu lọc theo ngày tại Việt Nam. `milestoneId` liên kết bằng UUID tới `toeic_milestones` và có thể để trống khi chưa có mốc.
- Các API tra cứu `GET /staff/users/lookup/sales` và `GET /staff/users/lookup/teachers` trả `id` của tài khoản cùng tên, mã nhân sự và tên cơ sở theo phạm vi. Khi ghi khóa ngoại tới `employee_profiles`, tra lại hồ sơ từ ID tài khoản.
- PostgreSQL và SMTP dùng trong test là dịch vụ cục bộ tạm. Chưa áp dụng migration vào DB vận hành hoặc xác minh thư qua nhà cung cấp của trung tâm.

## 3. Kinh nghiệm & Bẫy kỹ thuật (tích lũy, tối đa 20 dòng)
- `pg` trả về `COUNT(*)`, `SUM()` và `BIGINT` dạng `string` -> luôn ép `Number(...)` tại tầng `repository` (toàn bộ cột tiền tệ `*_vnd` dùng `BIGINT`).
- Với query boolean như `featured`, kiểm tra chuỗi `true` hoặc `false` trước khi chuyển kiểu. `z.coerce.boolean()` biến cả chuỗi `false` thành giá trị true.
- Với NodeNext, dùng đuôi `.ts` cho import nội bộ mới. `rewriteRelativeImportExtensions` giữ đường dẫn `.js` trong bản build.
- Kết nối PostgreSQL tới Supabase từ xa bắt buộc bật `ssl: { rejectUnauthorized: false }` trên `pg.Pool`; chỉ tắt SSL khi hostname là `127.0.0.1` / `localhost`.
- `@english-center/api-client` tự động bóc trường `data` trong `ApiEnvelope` (`{ success, data, message }`) -> với `POST /auth/register`, `data` phải chứa `{ success: true, message, user }` để khớp `httpClient.post<AuthActionResponse>()`.
- Nếu `tsx` báo lỗi `uv_os_get_passwd` trong sandbox Windows, chạy kiểm thử với quyền mở HTTP loopback và PostgreSQL test riêng.
- Import runtime PostgreSQL từ `pg`. `@types/pg` chỉ chứa khai báo kiểu nên đường dẫn `@types/pg/index.js` làm ứng dụng lỗi khi khởi động.
- Khi kiểm tra quyền quản lý tài khoản, dùng phạm vi phân công gốc. Chỉ áp dụng phạm vi đọc danh mục dùng chung lúc dựng phiên.
- Ép kiểu tham số SQL truyền vào `concat_ws` hoặc so sánh trong `CASE` khi PostgreSQL không thể suy ra cùng một kiểu.
- Giữ kết quả của bài học viên đã nộp khi giảng viên đổi danh sách được giao. Quyền nộp lại theo danh sách hiện hành.
