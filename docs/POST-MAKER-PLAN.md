# Kế hoạch: Thư viện bài mẫu và tạo bài từ mẫu

- Trạng thái: **đã duyệt** (2026-12-30). Cả 5 bước đã làm xong.
- Nguồn: 3 tài liệu của khách trong `docs/post maker/`

## Mục tiêu

Bài mới dựa trên bài thật của người thật đã có kết quả tốt. AI chỉ giúp nhanh hơn, không phải nguồn ý tưởng duy nhất.

Ba nguyên tắc cho mọi bước:

1. **Bài mẫu được lưu lâu dài** trong app để tham khảo và dùng lại. Chỉ người dùng mới xóa được.
2. **Có hay chưa có LLM đều dùng được trọn vẹn.** LLM là nút "làm giúp" trong cùng một màn hình.
3. **Người dùng luôn duyệt.** Kết quả là bản nháp, không tự đăng.

## Phạm vi bản đầu

| Có | Chưa làm |
|---|---|
| Bài chữ, có thể kèm ảnh, của Facebook và Threads | Phân tích và viết kịch bản video, TikTok |
| Nhập bằng dán tay và Excel | Tự lấy số liệu từ kênh của khách (cần thêm quyền của Meta) |
| Tìm mẫu theo nhãn, từ khóa, số liệu, độ mới | Tìm theo vector (cần thêm một mô hình AI) |
| Chạy trên máy người dùng, SQLite sẵn có | Máy chủ, PostgreSQL, Redis |

~~Không tự động quét bài của kênh người khác.~~ Đã thay đổi ngày 2027-01-01, xem [AUTO-COLLECT-PLAN.md](AUTO-COLLECT-PLAN.md).

## Các bước

Mỗi bước dùng được ngay và có thể duyệt riêng.

### Bước 1. Thư viện bài mẫu

- Thêm tab **Bài mẫu** trong trang Bài viết.
- Thêm bài bằng cách dán chữ. Bắt buộc: nội dung và nền tảng. Tùy chọn: tên kênh, link, ngày đăng, số liệu, ảnh, ghi chú.
- Xem, sửa, xóa, đánh dấu yêu thích, gắn nhãn tự đặt (ví dụ "trend Tết").
- Tìm theo từ khóa; lọc theo nền tảng, kênh, nhãn, yêu thích.
- Trùng nội dung trên cùng nền tảng: hỏi cập nhật bài cũ, không tạo bản thứ hai.
- Thư viện đi theo tính năng sao lưu và khôi phục đang có.

**Xong khi:** thêm 3 bài, đóng mở app, tìm lại và sửa được; sao lưu rồi khôi phục vẫn còn đủ.

### Bước 2. Nhập Excel, số liệu, phân loại thắng/thua

- File Excel mẫu riêng cho bài mẫu, có báo lỗi theo từng dòng như phần nhập bài hiện nay.
- Nhập lại file cũ thì cập nhật số liệu. Mỗi lần ghi nhận được giữ kèm ngày.
- Code tự phân loại, không dùng AI:

| Loại | Điều kiện mặc định |
|---|---|
| Thắng | Từ 2,5 lần mức trung vị của 20 bài gần nhất cùng kênh |
| Trung bình | Từ mức trung vị đến dưới 2,5 lần |
| Thua | Dưới mức trung vị |
| Chưa đủ dữ liệu | Thiếu số liệu, hoặc có dưới 5 bài để so sánh |

- Kênh có dưới 20 bài: so với mọi bài cùng nền tảng trong thư viện.
- Có lượt xem thì so lượt xem. Không có thì so tổng lượt thích, bình luận và chia sẻ. Không trộn hai cách trong một phép so.
- Người dùng chỉnh được ngưỡng, và tự đánh dấu thắng/thua thay cho kết quả của app.

**Xong khi:** một file có đủ các trường hợp trên cho kết quả đúng như bảng; nhập lần hai không tạo bài trùng.

### Bước 3. Nhãn và khung mẫu

- Ba nhãn chính: **giai đoạn phễu**, **kiểu mở đầu**, **chủ đề**. Các nhãn còn lại trong schema của khách nằm ở phần mở rộng, không bắt buộc.
- Giao diện dùng từ dễ hiểu kèm giải thích ngắn, không hiện mã như `TOFU`.
- **Khung mẫu** của bài, ví dụ: `[Nêu sai lầm] + [Giải thích ngắn] + [Bằng chứng] + [Lời mời nhẹ]`.
- Ba cách điền, đều sửa tay được:
  1. Tự chọn nhãn và viết khung.
  2. LLM đã cấu hình làm giúp, cho một hoặc nhiều bài.
  3. Chép câu lệnh sang chatbot ngoài, rồi dán câu trả lời về.
- Với cách 2 và 3, code kiểm tra nhãn có trong danh sách và câu trích dẫn có thật trong bài gốc. Sai thì báo để người dùng sửa.
- Kết quả được lưu, không gọi LLM lại trừ khi người dùng yêu cầu.
- Kèm sẵn một số khung cơ bản (PAS, AIDA, BAB, danh sách, đánh giá) để dùng khi thư viện còn trống.

**Xong khi:** cùng một bài đi hết được cả ba cách; nhãn lạ và trích dẫn bịa đều bị chặn.

### Bước 4. Tạo bài từ mẫu

1. **Thông tin sản phẩm:** tên, điểm nổi bật có thật, đối tượng, vấn đề của khách, ưu đãi. Lưu lại để dùng cho lần sau.
2. **Chọn mẫu:** app gợi ý 3 mẫu, hoặc người dùng tự chọn. Xếp hạng theo nhãn và từ khóa khớp, rồi thắng, mới và ít dùng. App ghi rõ vì sao gợi ý từng mẫu.
3. **Viết**, một trong ba cách:
   - Tự viết theo khung, bài gốc hiện bên cạnh.
   - LLM viết nhiều phương án, dựa trên khung và bài gốc nguyên văn để học giọng.
   - Chép câu lệnh sang chatbot ngoài, rồi dán kết quả về.
4. **Lưu thành bản nháp** trong danh sách bài viết hiện có.

- Mỗi bài mới ghi lại mẫu đã dùng; mỗi mẫu hiện số lần đã dùng.
- Bài mẫu được đưa vào câu lệnh như dữ liệu, không phải chỉ dẫn, để nội dung lạ trong bài không điều khiển AI.

**Xong khi:** tạo được bản nháp bằng cả ba cách, kể cả khi app chưa có LLM nào.

### Bước 5. Kiểm tra bài và khép vòng

- Code kiểm tra, ai cũng có:
  - Trùng quá nhiều câu chữ với bài mẫu.
  - Từ sáo rỗng ("siêu phẩm", "đỉnh cao"...), danh sách sửa được.
  - Threads: câu dưới 20 từ, đoạn dưới 3 dòng.
  - Con số không có trong thông tin sản phẩm.
- Có LLM: thêm kiểm tra ý nghĩa, như bịa công dụng hoặc cam kết quá đà. Chưa có LLM: hiện danh sách tự soát.
- Đây là **cảnh báo**, không chặn lưu. Giới hạn độ dài của nền tảng vẫn chặn như hiện nay.
- Nút **Lưu làm bài mẫu** trên bài đã đăng, để bài tốt của mình quay lại thư viện.
- Thống kê: kết hợp nhãn nào hay thắng, kèm số bài làm căn cứ.

**Xong khi:** mỗi loại cảnh báo có test; một bài đã đăng lưu được vào thư viện và dùng làm mẫu.

## Về kỹ thuật

- **Bảng mới:** `samples` (bài mẫu, nhãn, khung), `sample_metrics` (số liệu theo ngày), `products` (thông tin sản phẩm), `post_samples` (bài nào dùng mẫu nào). Mỗi bước thêm một migration riêng, không sửa bảng cũ.
- **Dùng lại:** đọc Excel, dán câu trả lời của chatbot, các nhà cung cấp LLM, thư viện ảnh, kiểm tra độ dài, bản nháp và lên lịch.
- **Giữ nguyên** nút "Tạo bằng AI" hiện tại.
- **Test:** unit test cho phân loại, chống trùng, xếp hạng, đọc câu trả lời và các cảnh báo. Mỗi bước có test e2e chạy khi **chưa cấu hình LLM**, và một test với LLM giả lập.
- **Đo chất lượng AI:** cần 30–50 bài đã gán nhãn tay, do khách chuẩn bị. Chưa có thì chỉ kiểm tra được định dạng, chưa biết nhãn đúng bao nhiêu phần trăm.

## Rủi ro

- **Thư viện ít bài** thì gợi ý kém và phân loại chưa đáng tin. Nên có ít nhất 20 bài mỗi kênh.
- **Số liệu nhập tay** có thể sai hoặc cũ; app hiện ngày ghi nhận bên cạnh.
- **Facebook thường không hiện lượt xem** bài chữ của người khác, nên phần lớn sẽ so bằng lượt tương tác.
- **Bản quyền:** bài mẫu chỉ để tham khảo. Cảnh báo trùng câu chữ giúp giảm rủi ro chép bài, không thay cho việc người dùng tự duyệt.

## Cần chốt

Nếu không có ý kiến khác, sẽ làm theo cột mặc định.

| Câu hỏi | Mặc định |
|---|---|
| Nguồn bài mẫu của bản đầu | Dán tay và Excel |
| Nền tảng của bản đầu | Facebook và Threads |
| Nhãn chính | Phễu, kiểu mở đầu, chủ đề |
| Bài vi phạm phần kiểm tra ở bước 5 | Cảnh báo, vẫn cho lưu |

Cần hỏi khách:

- File `system-workflow-architecture` mà cả ba tài liệu đều nhắc tới nhưng chưa gửi.
- `proof_type` khác nhau giữa schema video và text là cố ý hay nhầm.
- Có sẵn bài mẫu và số liệu nào để nạp trước không.
