# Code Review Report — Social Media Manager

- **Ngày thực hiện:** 2026-12-30
- **Phạm vi:** Toàn bộ mã nguồn (`src/main`, `src/preload`, `src/renderer`, `src/shared`, `tests`)
- **Kết quả:** Đã phát hiện, chứng minh và sửa **33 issue** trên **38 file mã nguồn**, bổ sung **5 bộ regression unit test**.

## Tổng quan kết quả kiểm chứng sau khi sửa

| Kiểm tra | Lệnh | Kết quả |
| --- | --- | --- |
| TypeScript | `npm run typecheck` (`tsc -b`) | Pass (0 lỗi) |
| ESLint | `npm run lint` (`eslint src tests --max-warnings 0`) | Pass (0 lỗi, 0 cảnh báo) |
| Unit Tests | `npx vitest run --testTimeout 15000` | Pass (45/45 file, 417/417 test) |
| Production Build | `npm run build` (`electron-vite build`) | Pass (main, preload, renderer) |

---

## 1. Bảo mật & Rò rỉ bí mật (Security)

### 1.1. Thiếu chặn điều hướng và `window.open` trên `mainWindow` có preload
- **Mức độ:** High
- **Vị trí:** `src/main/index.ts`
- **Chứng minh:** `createMainWindow()` gắn `preload/index.js` (expose `window.api` trên hơn 85 kênh IPC nhạy cảm như `secrets:set`, `backup:restore`, `accounts:*`, `ai:*`), nhưng không cài `setWindowOpenHandler` hay `will-navigate`. Kéo-thả file HTML hoặc gọi `window.open` có thể tải trang ngoài trong cửa sổ có sẵn preload.
- **Khắc phục:** Từ chối mọi `window.open` (`{ action: 'deny' }`) và chặn `will-navigate` ra ngoài origin hợp lệ của renderer (`ELECTRON_RENDERER_URL` ở dev, `renderer/index.html` ở production).

### 1.2. Rò rỉ API key AI khi đổi `baseUrl` trong `ai:test`
- **Mức độ:** High
- **Vị trí:** `src/main/ai/registry.ts`
- **Chứng minh:** `toConfig()` lấy plaintext secret bằng `readKey(id)` mỗi khi `apiKey === ''` và `id !== ''`, không kiểm tra `baseUrl` hay `kind`/`type` có khớp bản ghi đã lưu hay không. Gọi `ai:test` với `id` cũ và `baseUrl` tùy ý sẽ gửi API key thật sang máy chủ mới.
- **Khắc phục:** Chỉ tái sử dụng key đã lưu khi bản ghi tồn tại và khớp `kind`, `type`, cùng `new URL(baseUrl).origin`.

### 1.3. URL từ AI provider & avatar chấp nhận `file://` qua `net.fetch` và không giới hạn dung lượng
- **Mức độ:** High
- **Vị trí:** `src/main/avatars.ts`, `src/main/ai/images.ts`, `src/main/ai/video-jobs.ts`
- **Chứng minh:** `net.fetch()` của Electron hỗ trợ `file://` và custom schemes. Các hàm tải ảnh/video từ provider và `saveAvatar()` không kiểm tra scheme URL trước khi gọi `net.fetch()`; `saveAvatar()` còn dùng `response.arrayBuffer()` không giới hạn RAM.
- **Khắc phục:** Chỉ chấp nhận scheme `http:` / `https:` trước khi tải; giới hạn dung lượng avatar tối đa 5 MB khi đọc theo stream.

### 1.4. Rò rỉ `x-goog-api-key` khi downgrade HTTP hoặc redirect cross-origin
- **Mức độ:** High
- **Vị trí:** `src/main/ai/videos.ts`, `src/main/ai/video-jobs.ts`
- **Chứng minh:** `geminiVideos.headersFor()` so sánh `.host` thay vì `.origin` (cho phép gửi key qua `http://`), đồng thời `video-jobs.ts` dùng `redirect: 'follow'` mặc định khiến custom header `x-goog-api-key` bị chuyển tiếp sang domain đích khi redirect.
- **Khắc phục:** So sánh `.origin` (có `URL.canParse`) và xử lý redirect thủ công (`redirect: 'manual'`, tối đa 5 hop), tính lại `adapter.headersFor(nextUrl)` ở mỗi bước.

### 1.5. Thiếu permission handler trên session cửa sổ đăng nhập cá nhân
- **Mức độ:** High
- **Vị trí:** `src/main/accounts/personal-login.ts`
- **Chứng minh:** Electron mặc định chấp thuận toàn bộ web permission (camera, micro, vị trí, clipboard-read...) nếu session chưa cài `setPermissionRequestHandler` / `setPermissionCheckHandler`. Khác với `browser/service.ts`, `personal-login.ts` mở trang web mà chưa giới hạn quyền, đồng thời lưu `Session` trong `Set` không bao giờ xóa khi đóng tài khoản.
- **Khắc phục:** Chỉ cho phép `['fullscreen', 'clipboard-sanitized-write']` và chuyển `sessions` sang `Map<string, Session>` để dọn sạch khi đóng.

### 1.6. Che Telegram bot token thất bại trên token thật khi có lỗi mạng
- **Mức độ:** Medium
- **Vị trí:** `src/main/notify/telegram.ts`
- **Chứng minh:** Request URL dùng `encodeURIComponent(token)` khiến dấu `:` trong token (`123456:AAH...`) thành `%3A` (`123456%3AAAH...`), nhưng khối `catch` chỉ `.replaceAll(token, '***')` nên không xóa được token đã mã hóa trong thông báo lỗi.
- **Khắc phục:** Thay thế cả `encodeURIComponent(token)` và `token` gốc bằng `***`.
- **Test bổ sung:** `tests/unit/notify/telegram.test.ts`

### 1.7. Proxy auth có thể gửi credentials sang proxy cũ & ném lỗi khi tài khoản đã bị xóa
- **Mức độ:** Medium
- **Vị trí:** `src/main/accounts/network.ts`
- **Chứng minh:** `answer()` không so sánh `challenge.host`/`port` với `proxyHost`/`proxyPort` hiện tại của tài khoản và gọi `accounts.getNetwork(accountId)` không bọc `try/catch`, dễ gửi nhầm credentials mới cho kết nối proxy cũ đang mở hoặc throw `NOT_FOUND` nếu tài khoản vừa bị xóa.
- **Khắc phục:** Bọc `try/catch` (gọi `callback()` nếu không tìm thấy tài khoản) và kiểm tra `proxyType !== 'none' && host === settings.proxyHost && port === settings.proxyPort`.
- **Test bổ sung:** `tests/unit/accounts/network.test.ts`

### 1.8. CSV formula injection khi xuất thống kê cho Excel
- **Mức độ:** Medium
- **Vị trí:** `src/shared/stats/stats.ts`
- **Chứng minh:** `csvField()` chỉ escape `[",\r\n]`, không vô hiệu hóa tiền tố công thức (`=`, `+`, `-`, `@`, `\t`, `\r`) trên cột `account`. Tên tài khoản dạng `=HYPERLINK(...)` sẽ bị Excel thực thi như công thức.
- **Khắc phục:** Thêm tiền tố `'` cho chuỗi bắt đầu bằng `/^[=+\-@\t\r]/` trước khi quote CSV.
- **Test bổ sung:** `tests/unit/stats/stats.test.ts`

---

## 2. Scheduler, Đăng bài, Assisted Posting & Accounts

### 2.1. Bài `overdue` của tài khoản cá nhân lập tức quay lại `overdue` sau khi bấm "Đăng ngay"
- **Mức độ:** High
- **Vị trí:** `src/main/scheduler/runtime.ts`
- **Chứng minh:** `postNow()` gọi `dispatch()` chuyển `overdue` → `due` nhưng giữ nguyên `scheduled_at` cũ (đã quá 24 giờ). Trong vòng ≤ 30 giây ở lần `tick()` tiếp theo, điều kiện `time - Date.parse(scheduledAt) >= DUE_MS` thỏa mãn và lập tức đưa bài quay lại `overdue`.
- **Khắc phục:** Khi chuyển từ `overdue` → `due`, cập nhật `scheduled_at: now().toISOString()`.
- **Test bổ sung:** `tests/unit/scheduler/runtime.test.ts`

### 2.2. `pageUrl()` hardcode `facebook.com` cho tài khoản Instagram và Threads
- **Mức độ:** High
- **Vị trí:** `src/main/scheduler/status-view.ts`
- **Chứng minh:** `pageUrl()` luôn trả về `https://www.facebook.com/<externalId>`, khiến nút mở trang kiểm tra bài đăng trên Instagram và Threads trỏ đến trang lỗi 404 của Facebook.
- **Khắc phục:** Phân nhánh theo `account.platform` (`instagram.com/<name>/`, `threads.com/@<name>`, `facebook.com/<externalId>`).

### 2.3. `PostsService.save()` từ chối bài hợp lệ chỉ có nội dung variation
- **Mức độ:** Medium
- **Vị trí:** `src/main/posts/service.ts`
- **Chứng minh:** Khi mọi tài khoản đích đều có variation riêng (`onBase` rỗng) và nội dung gốc để trống, `verify(base, [])` vẫn chạy và ném `INVALID_POST (EMPTY_POST)`.
- **Khắc phục:** Chỉ gọi `verify(base, onBase)` khi `onBase.length > 0 || targets.length === 0`.

### 2.4. Race condition trong `FacebookConnect.connect()` có thể lưu nhầm platform
- **Mức độ:** Medium
- **Vị trí:** `src/main/facebook/connect.ts`
- **Chứng minh:** Biến `foundOn` bị ghi đè trước `await findPages(...)`, trong khi `found` được gán sau `await`. Hai lần gọi `connect()` nối tiếp cho Facebook và Instagram có thể lưu page Facebook dưới `platform: 'instagram'` (hoặc ngược lại).
- **Khắc phục:** Lưu `{ page, platform }` trực tiếp trong `found` thay vì dùng biến `foundOn` dùng chung.

### 2.5. Sai tính độ dài text + link cho bài Facebook có media
- **Mức độ:** Low
- **Vị trí:** `src/shared/platforms/limits.ts`
- **Chứng minh:** `publishedText()` coi link là trường riêng cho mọi bài Facebook, nhưng `facebook/publisher.ts` chỉ gửi trường `link` riêng cho bài chỉ có text — bài ảnh/video ghép `\n${link}` vào thân text.
- **Khắc phục:** Đặt `separate = (platform === 'facebook' || platform === 'threads') && !content.hasMedia`.

### 2.6. `readRedirect()` ném `TypeError: Invalid URL` nếu `redirectUrl` sai định dạng
- **Mức độ:** Low
- **Vị trí:** `src/main/facebook/login-window.ts`
- **Chứng minh:** `readRedirect()` chỉ kiểm tra `URL.canParse(url)` mà gọi `new URL(redirectUrl)` trực tiếp, có thể ném lỗi chưa bắt trong event handler điều hướng khi `threads.redirectUri` có port/host không hợp lệ.
- **Khắc phục:** Kiểm tra `if (!URL.canParse(url) || !URL.canParse(redirectUrl)) return null;`.

### 2.7. Assisted posting chạy trước khi `openHome()` điều hướng xong & rò rỉ thư mục fallback
- **Mức độ:** High
- **Vị trí:** `src/main/browser/service.ts`, `src/main/assisted/service.ts`, `src/main/index.ts`
- **Chứng minh:** `browser.openHome()` gọi `void contents.loadURL(homeUrl)` không chờ xong rồi trả về `contents` ngay. `assisted` lập tức kiểm tra URL/DOM cũ (gây báo nhầm `LOGGED_OUT`/`CHECKPOINT` hoặc mất composer khi trang reload xong). Ngoài ra `stopFlow()` không xóa thư mục tạm do `handOver()` tạo.
- **Khắc phục:** Chuyển `openHome()` / `openPage()` thành `async` và `await contents.loadURL(homeUrl).catch(() => undefined)`; gọi `folders.remove(flow.targetId)` trong `stopFlow()`.

### 2.8. Lỗi selector, thiếu `composerTextbox` và CDP `setFiles()` trong Assisted posting
- **Mức độ:** Medium
- **Vị trí:** `src/main/assisted/page.ts`, `src/main/assisted/automation.ts`, `src/main/assisted/click.ts`
- **Chứng minh:**
  - Selector CSS lỗi trong `assisted-selectors.json` ném `SyntaxError` làm dừng toàn bộ vòng lặp fallback (và có thể phá hỏng check `postButton` trong `click.ts`).
  - `fill()` gọi `box.focus()` không kiểm tra `!box`, ném `TypeError` làm hủy flow thay vì chuyển sang `handOver('TEXT')`.
  - `setFiles()` không kiểm tra `exceptionDetails` từ `Runtime.evaluate` và ném lỗi nếu DevTools/debugger đã attach sẵn.
- **Khắc phục:** Bọc `querySelectorAll` trong `try/catch` ở `findScript()`, fail-closed ở `click.ts`, kiểm tra `!box` và dùng `?.innerText` ở `automation.ts`, kiểm tra `exceptionDetails` và `connection.isAttached()` ở `page.ts`.

### 2.9. Xóa custom User-Agent không khôi phục UA mặc định & rò rỉ tài nguyên (`Session`, `answered`, `Notification`)
- **Mức độ:** Medium
- **Vị trí:** `src/main/accounts/network.ts`, `src/main/accounts/proxy-tester.ts`, `src/main/scheduler/reminder.ts`
- **Chứng minh:**
  - `network.ts` gọi `plainUserAgent(target.getUserAgent())` khi `settings.userAgent` rỗng, nhưng `target.getUserAgent()` lúc này trả về chính UA tùy chỉnh đã gán trước đó.
  - `proxy-tester.ts` tạo `session.fromPartition('proxy-test-' + randomUUID())` mỗi lần test (Electron giữ vĩnh viễn trong bộ nhớ) và thiếu handler `error`/`aborted` trên `response`.
  - `network.ts` không xóa `contents.id` khỏi `answered` khi tab bị hủy; `reminder.ts` không xóa `Notification` khỏi `shown` khi đóng.
- **Khắc phục:** Cache UA gốc bằng `WeakMap<NetworkSession, string>`; dùng 1 partition `'proxy-test'` chạy tuần tự qua promise queue + bắt `response` `error`/`aborted`; dọn `answered` theo `destroyed` và dọn `shown` theo `'close'`.

---

## 3. Update, Backup, Tray, Media & Import

### 3.1. Race condition ở `UpdateService.apply()` / `dismiss()` và kẹt `checking: true`
- **Mức độ:** High
- **Vị trí:** `src/main/update/service.ts`
- **Chứng minh:** `dismiss()` không hủy `apply()` đang chờ `postsDone()` và không gọi `holdPosts(false)`, nên khi bài đăng xong app vẫn tự `quitAndInstall()`. Tương tự, lỗi từ `failed()` gọi `holdPosts(false)` nhưng không hủy `apply()`. Ngoài ra, nếu `checkForUpdates()` resolve `null` mà không phát event nào, `state.checking` kẹt `true` vĩnh viễn.
- **Khắc phục:** Dùng `applyToken` để vô hiệu hóa `apply()` khi `dismiss()`/`failed()`, gọi `holdPosts(false)` khi dismiss lúc đang chờ, và reset `checking: false` sau `await run()` nếu vẫn còn `true`.
- **Test bổ sung:** `tests/unit/update/update.test.ts`

### 3.2. Thiếu kiểm tra kiểu chuỗi và `JSON.parse` không bọc `try/catch` trong `decryptSecrets()`
- **Mức độ:** Low
- **Vị trí:** `src/main/backup/crypto.ts`
- **Chứng minh:** `String(data[name])` ép `undefined` thành `'undefined'` khi thiếu `ciphertext`, khiến lỗi trả về nhầm `WRONG_PASSWORD` thay vì `BACKUP_DAMAGED`. `JSON.parse(plain)` không nằm trong `try/catch`, có thể ném `SyntaxError` (`INTERNAL_ERROR`).
- **Khắc phục:** Kiểm tra `typeof value === 'string'` trước khi decode base64 và bọc `JSON.parse(plain)` để ném `BACKUP_DAMAGED`.

### 3.3. Lỗi `Object has been destroyed` trong `tray.ts` khi thoát app lúc hộp thoại đang mở
- **Mức độ:** Low
- **Vị trí:** `src/main/tray.ts`
- **Chứng minh:** Nếu người dùng thoát app trong khi hộp thoại thông báo thu gọn xuống tray lần đầu đang hiển thị, callback `.then(hide)` gọi `win.isFullScreen()` trên cửa sổ đã bị hủy.
- **Khắc phục:** Kiểm tra `if (quitting || win.isDestroyed()) return;` trong `hide()` và callback `leave-full-screen`.

### 3.4. `readProbe()` loại video hợp lệ có `format.duration === "N/A"` và `createPoster()` trả buffer rỗng
- **Mức độ:** Medium
- **Vị trí:** `src/main/media/video.ts`
- **Chứng minh:** Toán tử `??` không fallback sang `video?.duration` khi `format.duration` là chuỗi `"N/A"`. Với video > 1s nhưng không có frame video sau mốc 1.0s, `ffmpeg -ss 1` trả về 0 byte khiến Sharp báo lỗi `INVALID_VIDEO`.
- **Khắc phục:** Ưu tiên `Number(output.format?.duration)` nếu dương, ngược lại dùng `Number(video?.duration)`; trong `createPoster()` nếu `-ss 1` rỗng thì thử lại với `-ss 0`.

### 3.5. `generateImages` chấp nhận định dạng `'other'` rồi mới báo lỗi khi lưu
- **Mức độ:** Low
- **Vị trí:** `src/main/ai/images.ts`
- **Chứng minh:** `detectImageFormat(data) !== null` trả `true` cho `'other'` (BMP/TIFF/HEIF...), vượt qua bước generate nhưng bị từ chối `UNSUPPORTED_FORMAT` ở bước lưu media.
- **Khắc phục:** Kiểm tra `format !== null && format !== 'other'`.

### 3.6. Lỗi Import Excel (`cell.text` crash) và tải media URL (`..`, `URIError`, `|`, giây `:99`)
- **Mức độ:** High / Medium
- **Vị trí:** `src/main/import/service.ts`, `src/main/import/workbook.ts`
- **Chứng minh:**
  - `importMedia()` gọi `decodeURIComponent()` không `try/catch` (vỡ với URL chứa `%` như `50%_off.jpg`) và cho phép tên file `.`/`..` thoát ra ngoài thư mục tạm (`/%2e%2e`).
  - `checkRow()` kiểm tra `cells.accounts === ''` bỏ lọt giá trị chỉ gồm dấu phân cách `"|"`; `parseTime()` chấp nhận giây `:99`.
  - `workbook.ts` gọi `cell.text.trim()` gây `TypeError` với styled hyperlink (RichText) hoặc merged cell rỗng, và trả về `"[object Object]"` với công thức bị lỗi.
- **Khắc phục:** Bọc `decodeURIComponent`, chặn tên `.`/`..`, kiểm tra `splitCell(cells.accounts).length === 0`, siết regex giây `[0-5]\d`, và trích xuất giá trị ô Excel trực tiếp qua `extractValue(cell.value)`.

---

## 4. Renderer UI & React Hooks

### 4.1. Kẹt trang rỗng hoặc hiển thị `"101-100 of 100"` khi số lượng giảm trên `StatusPage`
- **Mức độ:** High
- **Vị trí:** `src/renderer/src/posts/StatusPage.tsx`
- **Chứng minh:** `offset` không được clamp khi `total` giảm sau thao tác xóa/hủy lịch, làm mất thanh phân trang hoặc hiển thị khoảng đảo ngược.
- **Khắc phục:** Tự động clamp `offset` về trang hợp lệ cuối cùng khi `offset >= total`.

### 4.2. `PostEditorPage` giữ nguyên bài cũ khi chuyển sang `/posts/new` và race condition khi đổi `postId`
- **Mức độ:** High
- **Vị trí:** `src/renderer/src/posts/PostEditorPage.tsx`
- **Chứng minh:** Khi route đổi từ `/posts/<id>` sang `/posts/new`, `useEffect` return sớm mà không reset `post` về `NEW_POST`, và `call('posts:get')` không có cờ hủy khi chuyển giữa 2 bài.
- **Khắc phục:** Gắn `id` vào state `loaded`/`loadError`/`refusedState`, derive `post` theo `postId` hiện tại và thêm cờ hủy `active` trong `useEffect`.

### 4.3. `<select>` trên `StatsPage` giữ giá trị lọc cũ đã biến mất khi đổi khoảng ngày
- **Mức độ:** Medium
- **Vị trí:** `src/renderer/src/stats/StatsPage.tsx`
- **Chứng minh:** Khi đổi `range` từ 30 ngày sang 7 ngày khiến tài khoản đang lọc không còn trong danh sách, dropdown hiển thị "Tất cả tài khoản" nhưng state vẫn lọc theo tài khoản cũ dẫn đến màn hình trống.
- **Khắc phục:** Derive `activeAccount` và `activeTag` đối chiếu với danh sách option hiện có.

### 4.4. Inline `ref` ở `CalendarPage` Week view tự nhảy scroll về 07:00 mỗi lần re-render
- **Mức độ:** Medium
- **Vị trí:** `src/renderer/src/calendar/CalendarPage.tsx`
- **Chứng minh:** Inline callback `ref` chạy lại trên mọi render; khi người dùng cuộn lên `00:00` (`scrollTop === 0`) và kéo thả bài viết, state thay đổi làm calendar lập tức nhảy xuống `07:00`.
- **Khắc phục:** Memoize `weekRef` bằng `useCallback(..., [])`.

### 4.5. Double-submit tạo trùng bài và unhandled rejection trong `PostForm`
- **Mức độ:** Medium
- **Vị trí:** `src/renderer/src/posts/PostForm.tsx`
- **Chứng minh:** `save()` không khóa nút khi đang gửi IPC (double-click tạo 2 bài giống nhau); `takeSlot()` và `unschedule()` không có `try/catch` nên lỗi IPC thành unhandled rejection và không hiển thị thông báo lỗi.
- **Khắc phục:** Thêm state `saving` khóa các nút lưu/lên lịch/thêm hàng đợi và bọc `try/catch` hiển thị lỗi cho `takeSlot()` / `unschedule()`.

### 4.6. Rò rỉ session ảnh AI trong main process khi `GenerateImagesDialog` unmount
- **Mức độ:** Medium
- **Vị trí:** `src/renderer/src/ai/GenerateImagesDialog.tsx`
- **Chứng minh:** `images:close` chỉ được gọi trong handler `close()`, không có cleanup khi unmount (ví dụ khi điều hướng qua thông báo `app:navigate`), để lại `Buffer[]` ảnh trong bộ nhớ main process.
- **Khắc phục:** Bổ sung `useEffect` cleanup gọi `images:close` khi unmount.

### 4.7. `NetworkDialog` có thể ghi đè cấu hình proxy sang tài khoản khác khi `account.id` đổi
- **Mức độ:** Medium
- **Vị trí:** `src/renderer/src/accounts/NetworkDialog.tsx`, `src/renderer/src/accounts/AccountsPage.tsx`
- **Chứng minh:** `NetworkDialog` và `NetworkForm` không gắn `key={account.id}` và `useEffect` thiếu cờ hủy, có thể lưu form của tài khoản A vào tài khoản B nếu query `?network=` thay đổi khi dialog đang mở.
- **Khắc phục:** Truyền `key={networkOf.id}` / `key={account.id}`, gắn `id` vào state `loaded`/`loadError` và thêm cờ hủy `active`.

### 4.8. `Avatar` không hiển thị ảnh mới sau khi URL cũ từng bị lỗi
- **Mức độ:** Low
- **Vị trí:** `src/renderer/src/accounts/Avatar.tsx`
- **Chứng minh:** `failed` là boolean không reset khi `account.avatarUrl` cập nhật URL mới sau khi kết nối lại tài khoản.
- **Khắc phục:** Lưu `failedUrl: string | null` và chỉ ẩn `<img>` khi `failedUrl === account.avatarUrl`.
