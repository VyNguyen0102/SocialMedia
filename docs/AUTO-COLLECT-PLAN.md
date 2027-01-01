# Kế hoạch: Tự động quét bài và lấy bài mới

- Trạng thái: **đã duyệt** (2027-01-01), gồm cả bốn đề xuất bên dưới. Bước 1 gần xong, còn thiếu một phép đo. Bước 2 và 3 đã làm, chưa chạy thử trong app với tài khoản thật.
- Đã chốt: "Lấy bài mới" chạy qua mọi tài khoản chỉ với một lần bấm.
- Mockup: [mockups/auto-collect.html](mockups/auto-collect.html), mở bằng trình duyệt.

## Mục tiêu

Hiện nay người dùng phải tự cuộn trang và bấm lưu từng bài. Kế hoạch này thêm hai nút trong **Tài khoản > Trình duyệt**:

| Nút | Làm gì | Lưu bài nào |
|---|---|---|
| **Quét trang này** | Tự cuộn trang đang mở cho đến hết | 20% bài có lượt thích + bình luận cao nhất |
| **Lấy bài mới** | Bấm một lần, tự mở lần lượt dấu trang của mọi tài khoản | Mọi bài chưa từng thấy |

Bài được lưu vào thư viện **Bài mẫu** đang có.

## Các quyết định đã duyệt

| # | Câu hỏi | Quyết định |
|---|---|---|
| 1 | Kế hoạch ngày 2026-12-30 ghi "Không tự động quét bài của kênh người khác". Có bỏ quy định đó không? | Bỏ, và khách chấp nhận rủi ro ở mục bên dưới |
| 2 | "Lấy bài mới" lưu tất cả hay cũng chỉ 20%? | Tất cả. Bài mới đăng chưa kịp có nhiều lượt thích nên lọc 20% sẽ sai |
| 3 | 20% tính trên từng trang hay gộp mọi trang? | Từng trang. Nếu gộp, trang lớn sẽ lấn hết trang nhỏ |
| 4 | Dấu trang chưa từng quét thì "Lấy bài mới" làm gì? | Quét toàn bộ và lưu 20% cho lần đầu. Từ lần sau chỉ lấy bài mới |

## Rủi ro khách cần biết

**Tài khoản có thể bị hạn chế hoặc khóa.** Điều khoản của Meta không cho thu thập dữ liệu tự động khi chưa được phép. App không thể loại bỏ rủi ro này, chỉ giảm bớt:

- Nên quét bằng tài khoản phụ, không dùng tài khoản quản trị fanpage chính.
- Mỗi lúc chỉ quét một trang, có nghỉ giữa các lần cuộn.
- Gặp trang đăng nhập, xác minh hoặc thông báo giới hạn thì dừng ngay với tài khoản đó, không tự thử lại và không tìm cách vượt qua.
- Lần đầu sử dụng, app hiện cảnh báo này và người dùng phải xác nhận.

App chỉ cuộn, đọc và bấm "Xem thêm" trong bài. App không thích, bình luận, chia sẻ hay tham gia nhóm.

## Nút 1: Quét trang này

1. Người dùng mở một trang, trang cá nhân hoặc nhóm rồi bấm **Quét trang này**.
2. Bảng bên phải cho chọn tỷ lệ (mặc định 20%) và phạm vi: đến hết (mặc định) hoặc tối đa N bài.
3. App đọc các bài đang hiện, mở phần "Xem thêm", rồi cuộn tiếp.
4. App coi là hết trang khi đã cuộn nhiều lần liên tiếp mà không có bài mới và trang không dài thêm.
5. App xếp hạng, lưu các bài được chọn và hiện kết quả.

Người dùng có thể **Tạm dừng** hoặc **Dừng**. Khi dừng giữa chừng, họ chọn lưu 20% của phần đã quét, hoặc bỏ.

### Cách chọn 20%

- Điểm = lượt thích (gồm mọi cảm xúc) + bình luận.
- Số bài lưu = 20% số bài không trùng đã quét, làm tròn lên, ít nhất 1 bài.
- Bằng điểm thì ưu tiên bài nhiều bình luận hơn, rồi đến bài gặp trước.
- Thiếu một trong hai số thì tính số đó là 0. Thiếu cả hai thì vẫn tính vào tổng nhưng không được chọn.
- Nếu nhiều bài không đọc được số, màn hình kết quả cảnh báo rằng xếp hạng có thể sai.

Ví dụ: quét 412 bài không trùng, 20% là 82,4, nên lưu 83 bài.

## Nút 2: Lấy bài mới

Nút nằm ở đầu màn hình Trình duyệt, dùng được cả khi chưa mở tab nào.

1. Người dùng bấm **Lấy bài mới** một lần. App chạy ngay, không hỏi thêm. Riêng lần đầu tiên có cảnh báo rủi ro cần xác nhận.
2. App đi lần lượt từng tài khoản, tự mở tab và quét hết dấu trang của tài khoản đó rồi mới sang tài khoản sau.
3. Ở mỗi dấu trang, app đọc từ bài mới nhất và lưu mọi bài chưa từng thấy.
4. App chuyển sang dấu trang tiếp theo khi gặp 10 bài cũ liên tiếp. Không dừng ở bài cũ đầu tiên vì bài ghim thường nằm trên cùng.
5. Kết thúc, app hiện một bảng kết quả chung, chia theo tài khoản và dấu trang.

Nút **Tùy chọn** bên cạnh dùng để bỏ bớt tài khoản hoặc dấu trang. Mặc định chọn tất cả. App nhớ lựa chọn cho các lần sau; tài khoản và dấu trang thêm sau này được chọn sẵn.

- App chỉ quét các trang đã lưu dấu trang. Tài khoản chưa có dấu trang được bỏ qua và ghi trong kết quả.
- Các tài khoản chạy lần lượt, không chạy song song. Nhiều tài khoản cùng tự cuộn trên một máy dễ bị chú ý hơn.
- Lần chạy đầu có thể rất lâu, vì mọi dấu trang chưa từng quét đều được quét toàn bộ.
- Nhóm phải được xem theo thứ tự **bài mới nhất**, nếu không sẽ sót bài.
- Một trang được hai tài khoản cùng lưu thì chỉ quét một lần.
- Một dấu trang bị lỗi thì ghi lý do và chạy tiếp trang sau. Nếu tài khoản bị đăng xuất hoặc phải xác minh thì bỏ qua các dấu trang còn lại của tài khoản đó và chạy tiếp tài khoản sau. Từ bảng kết quả, người dùng xử lý rồi chạy lại riêng tài khoản bị lỗi.
- Nút này chạy khi người dùng bấm. Chạy theo giờ không nằm trong bản này.

## Chống trùng

| Lớp | Trường hợp | Cách xử lý |
|---|---|---|
| Trong một lần quét | Trang hiện lại bài cũ khi cuộn | Cùng liên kết bài, hoặc cùng người đăng và cùng nội dung, thì tính một bài |
| Giữa các lần quét | Bài đã thấy lần trước | App nhớ **mọi** bài đã quét, kể cả 80% không lưu |
| Trong thư viện | Bài đã có, kể cả bài lưu bằng tay | Không tạo bản thứ hai, chỉ cập nhật số liệu. Ghi chú, nhãn và phân tích được giữ nguyên |

Các trường hợp riêng:

- Nhiều người đăng cùng một nội dung: thư viện giữ một bài. Trong cùng lần quét, chọn bản có điểm cao nhất. Nếu thư viện đã có nội dung đó từ người khác, giữ nguyên bài cũ.
- Bài người dùng đã xóa khỏi thư viện: quét tự động không lưu lại. Lưu bằng tay vẫn được.
- Bài chưa mở được toàn bộ nội dung: không lưu, vì bản cắt ngắn sẽ thành bài trùng ở lần sau. Kết quả có liệt kê để người dùng tự mở.
- "Lấy bài mới" bị dừng giữa chừng: bài đã đọc được giữ trong thư viện, nhưng trang chưa được đánh dấu là xong. Lần sau app đọc lại từ đầu nên không sót khoảng ở giữa.

## Giới hạn của bản đầu

- Chỉ Facebook và Threads, vì app chưa đọc được bài Instagram.
- Không quét Bảng tin, vì nó gần như vô tận.
- Chỉ lưu chữ, liên kết và số liệu như nút lưu hiện nay, chưa tải ảnh và video.
- Tab đang quét phải hiện trên màn hình. Chuyển sang mục khác hoặc thu nhỏ cửa sổ thì tạm dừng.
- Nhóm lớn có thể mất rất lâu để quét hết. Facebook cũng có thể tự ngừng tải bài cũ, khi đó app chỉ biết là không còn bài mới hiện ra.
- Phân loại **Thắng/Thua** hiện so với các bài trong thư viện. Khi thư viện chủ yếu là 20% bài tốt nhất, mức so sánh bị đẩy lên và bài tốt có thể thành "Trung bình". Bản này chưa sửa. Hướng xử lý sau là so với mọi bài đã quét.

## Phần kỹ thuật

- Phần quét chạy trong tiến trình chính (`src/main/collect/`), vì bảng bên phải bị đặt lại mỗi khi đổi trang.
- Dùng lại `readPagePosts`, `showWholePost`, kiểm tra checkpoint và `samples.save`.
- `readPagePosts` hiện chỉ lấy 100 bài đầu trên trang. Phải sửa để cuộn sâu không sót bài.
- `mergePosts` so từng bài với cả danh sách. Cần tra theo khóa để chạy được với hàng nghìn bài.
- Mở "Xem thêm" ngay khi bài đang hiện, vì Facebook có thể gỡ bài khỏi trang sau khi cuộn qua.

Bảng mới, thêm bằng một migration và nằm trong sao lưu:

| Bảng | Nội dung |
|---|---|
| `collect_sources` | Địa chỉ trang, nền tảng, lần quét toàn bộ và lần lấy bài mới gần nhất |
| `collect_runs` | Mỗi lần chạy: loại, tỷ lệ, trạng thái, lý do dừng, số bài đọc, lưu, trùng, lỗi |
| `collected_posts` | Mọi bài đã thấy: liên kết, khóa nội dung, số liệu, bài mẫu tương ứng. Nội dung chỉ giữ đến khi lần quét kết thúc |

Nhờ ghi dần vào `collected_posts`, nếu app tắt giữa chừng thì phần đã quét không mất. Lần mở sau app hỏi lưu hay bỏ.

## Các bước làm

### Bước 1. Thử trên trang thật

Cần bạn đăng nhập một tài khoản thử. Kiểm tra trên một trang Facebook, một nhóm Facebook và một tài khoản Threads:

- Cuộn và nhận biết hết trang có đúng không.
- Bao nhiêu phần trăm bài đọc được lượt thích, bình luận và liên kết. Facebook đôi khi chỉ hiện một con số mà không rõ là bình luận hay chia sẻ.
- Cách mở nhóm theo thứ tự bài mới nhất.
- Tốc độ thật, để báo khách thời gian quét.

**Xong khi:** có số đo cho từng mục. Nếu kết quả không đủ tốt, tôi báo lại trước khi làm tiếp.

#### Kết quả đo

Lần 1, ngày 2027-01-01, một nhóm Facebook, dừng ở giới hạn 100 bài:

| Mục | Kết quả |
|---|---|
| Cuộn và đọc chữ | Được: 101 bài khác nhau, đều có tên người đăng |
| Mở "Xem thêm" | Được: 31 trên 31 bài |
| Tốc độ | 101 bài trong 179 giây, khoảng 34 bài mỗi phút |
| Lượt thích, bình luận | **Không được: 0 trên 101 bài** |
| Liên kết bài | **Gần như không được: 2 trên 101 bài** |
| Thứ tự bài mới nhất | Chưa biết, vì thiếu liên kết |

- Nguyên nhân thiếu số: Facebook đã bỏ dòng "All reactions:" và chỉ để số trong nút Thích, Bình luận, Chia sẻ. Đã sửa `readPagePosts` để đọc cả hai giao diện.
- Ngày đăng bị Facebook trộn ký tự, và liên kết của nó chỉ trỏ về trang chủ. App không tìm cách giải mã, nên coi như **không có ngày và liên kết bài**.

Lần 2, cùng ngày, sau khi sửa, trên Bảng tin (chỉ để thử việc đọc số), 26 bài trong 35 giây:

| Mục | Kết quả |
|---|---|
| Có lượt thích | 20 trên 26 bài |
| Có bình luận | 23 trên 26 bài |
| Không có cả hai | 2 trên 26 bài |
| Liên kết bài | 0 trên 26 bài |


Lần 3, cùng ngày, với các trang bạn gửi:

| Trang | Kết quả |
|---|---|
| Nhóm Facebook | 40 bài trong 44 giây; 34 bài có lượt thích hoặc bình luận. Nhóm xếp đúng theo "New posts" |
| Tìm kiếm Threads, chưa đăng nhập | 7 bài, đủ lượt thích, bình luận, liên kết và ngày; sau đó trang không tải thêm |
| Trang cá nhân Facebook | Không dùng được: 4 mục không có tên và không có nút Thích. Chưa rõ vì sao |

- Trong nhóm, 15 bài không có lượt thích đều chưa có ai bày tỏ cảm xúc, nên thiếu số nghĩa là bằng 0.
- Thiếu liên kết thì chống trùng phải dựa vào người đăng và nội dung. Bài bị sửa sau khi đăng có thể bị coi là bài mới.
- Trang giữ hơn 100 bài cùng lúc, nên giới hạn 100 bài của `readPagePosts` chắc chắn phải bỏ khi quét.
- Chưa đo: nhận biết hết trang trên một trang Facebook thật có nhiều bài.

### Bước 2. Quét trang này

**Xong khi:** trên trang thử có bài lặp, app quét đến hết, lưu đúng 20%; quét lần hai không thêm bài trùng; dừng, tạm dừng và gặp trang xác minh đều đúng như mô tả.

#### Đã làm

- Nút **Quét trang này** trong Trình duyệt, theo mockup. Phần quét nằm trong `src/main/collect/`, bảng dữ liệu trong `021_collect.sql`.
- Khác mockup: không hiện số "bài lặp đã bỏ qua", vì mỗi lần cuộn app đều đọc lại các bài gần đó nên con số này không có ý nghĩa.
- Khác mockup: bài chưa lưu được chỉ hiện tên và đoạn đầu, không có nút mở, vì Facebook không cho đọc liên kết bài.
- Nếu app đóng khi đang quét, lần mở sau có thể lưu, quét tiếp hoặc bỏ.

### Bước 3. Lấy bài mới

**Xong khi:** một lần bấm chạy hết dấu trang của nhiều tài khoản và chỉ lưu bài mới; lựa chọn trong Tùy chọn được nhớ sau khi mở lại app; tài khoản bị đăng xuất được bỏ qua, tài khoản sau vẫn chạy; có bài ghim vẫn không sót; dừng giữa chừng rồi chạy lại vẫn lấy đủ; một trang lỗi không làm dừng các trang sau.

#### Đã làm

- Nút **Lấy bài mới** và **Tùy chọn** ở đầu màn hình Trình duyệt. Phần chạy nằm ở `src/main/collect/fetcher.ts`, dùng chung cách cuộn và lưu với **Quét trang này**.
- Khác mockup: không có màn hình xử lý lỗi riêng. Nút **Hiện trang** và **Chạy lại** nằm ngay dưới tài khoản bị lỗi trong bảng kết quả.
- Tab do app tự mở được đóng lại sau khi đọc xong tài khoản đó, trừ tab cần đăng nhập.
- Tài khoản đang đăng bài thì được bỏ qua.
- Trang lần đầu mà dừng giữa chừng: lưu 20% của phần đã đọc, lần sau vẫn quét hết từ đầu.
- App tắt giữa lúc lấy bài mới: các dấu trang đã xong vẫn giữ kết quả, dấu trang đang đọc dở được đọc lại từ đầu ở lần sau.
- Trang không xếp bài mới nhất lên đầu, ví dụ trang tìm kiếm, có thể bị sót bài vì app dừng khi gặp 10 bài cũ liên tiếp.
