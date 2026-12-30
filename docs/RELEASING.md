# Phát hành bản mới

Khách tải bộ cài ở <https://github.com/VyNguyen0102/SocialMedia/releases/latest>. App cũng tìm bản cập nhật ở đó, nên repo này **phải luôn công khai**. Không cần token hay secret nào.

## Mỗi lần phát hành

1. Nên build thử trước, không đăng gì lên: `git push origin main:release-check/thu`. Xem kết quả ở tab Actions, xong thì xóa nhánh: `git push origin --delete release-check/thu`.
2. Tăng phiên bản và tạo tag: `npm version patch` (hoặc `minor`, `major`).
3. `git push --follow-tags`. GitHub Actions build Windows, Mac Intel rồi Mac Apple Silicon, mở thử app trên từng hệ điều hành, và **tự publish** khi cả ba đều đạt. Nếu một máy lỗi thì bản phát hành vẫn là bản nháp, khách không thấy.

Hướng dẫn cài cho khách nằm trong `.github/release-notes.md`, được đưa vào trang của mỗi bản.

## Cập nhật

- **Windows:** các bản sau tự tải, bấm "Khởi động lại để cập nhật".
- **macOS:** app chỉ báo có bản mới; người dùng tự tải và cài đè.

## Build trên máy mình

`npm run dist` tạo bộ cài cho chính máy đang dùng trong thư mục `dist/`, không đăng lên đâu.
