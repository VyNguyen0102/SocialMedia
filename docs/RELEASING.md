# Phát hành bản mới

## Chuẩn bị (một lần)

1. Tạo repo **công khai** `VyNguyen0102/SocialMedia-releases` có ít nhất một commit (tick "Add a README"). App tải bản cập nhật từ đây.
2. Tạo fine-grained personal access token trên GitHub: chỉ chọn repo `SocialMedia-releases`, quyền **Contents: Read and write**.
3. Trong repo mã nguồn: Settings → Secrets and variables → Actions → thêm secret `RELEASES_TOKEN` với token đó. Khi token hết hạn, tạo token mới và thay secret.

## Mỗi lần phát hành

1. Tăng phiên bản và tạo tag: `npm version patch` (hoặc `minor`, `major`).
2. `git push --follow-tags`. GitHub Actions build Windows, Mac Intel rồi Mac Apple Silicon.
3. Mở bản nháp trong `SocialMedia-releases`, tải về cài thử, rồi bấm **Publish release**. App chỉ thấy bản đã publish.

## Cài lần đầu

App chưa có chứng chỉ trả phí nên hệ điều hành sẽ cảnh báo:

- **Windows:** More info → Run anyway. Các bản sau tự tải, bấm "Khởi động lại để cập nhật".
- **macOS:** mở app một lần, rồi vào System Settings → Privacy & Security → Open Anyway. App chỉ báo có bản mới; bạn tự tải và cài đè.

## Build trên máy mình

`npm run dist` tạo bộ cài cho chính máy đang dùng trong thư mục `dist/`, không đăng lên đâu.
