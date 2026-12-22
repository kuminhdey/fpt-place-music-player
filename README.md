# FPT Place Music Player

Floating HLS music player dành riêng cho post nhạc `[GÓC REQUEST NHẠC]` (`01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0`) trên FPT Place.

Mọi bản cập nhật đẩy lên `player.js` nhánh `main` sẽ **tự động cập nhật cho tất cả người dùng** ngay ở lần mở tiếp theo — không cần cài lại Bookmark hay copy code lại.

## Tính năng
- Tự động bấm "Xem thêm bình luận" / "Xem X phản hồi" **chỉ bên trong đúng post nhạc** (`01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0`).
- Đọc toàn bộ link HLS `.m3u8` từ React Fiber (không bỏ sót video lazy-load, không dính video feed nền).
- Phát trực tiếp qua `window.Hls` (`Auto / 360p / 480p / 720p / 1080p`), không lỗi `blob:`.
- Nút **`🔀 Xáo bài`**, lặp **Tắt / Tất cả / 1 bài**, chỉnh tốc độ (`0.75x` – `2x`), tìm nhanh tên bài.
- Thả tim **`♡ / ♥ Yêu thích`** lưu trên `localStorage`, lọc nghe **chỉ các bài đã chọn**.
- Không chứa token/mật khẩu hardcode — đọc phiên đăng nhập trực tiếp từ trình duyệt của người dùng.

---

## Cách 1: Bookmarklet 1 dòng (Không cần cài extension)

Tạo 1 Bookmark trên Chrome với URL sau:

```javascript
javascript:(()=>{const u='https://chat.fpt.com/place/photo?id=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0&set=eyJGaWxlU2l6ZSI6MTk1MTE0NSwiV2lkdGgiOjEyNTQsIkhlaWdodCI6MTI1NCwiU2FsdCI6IkkzRlBsRDBMIn0&postId=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0';if(!location.href.includes('01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0')){location.href=u;return;}fetch('https://raw.githubusercontent.com/kuminhdey/fpt-place-music-player/main/player.js?t='+Date.now(),{cache:'no-store'}).then(r=>r.text()).then(eval).catch(e=>alert('Khong tai duoc player: '+e));})();
```

- **Đang mở sẵn post nhạc:** bấm 1 lần → tải bản mới nhất & chạy ngay.
- **Đang ở trang khác:** bấm lần 1 → mở đúng URL post nhạc; tải xong bấm lần 2 → chạy ngay.

---

## Cách 2: Tampermonkey + Bookmark thường (1 click mở URL + tự chạy luôn)

1. Cài **Tampermonkey** (Chrome Web Store).
2. Bấm link cài 1-click:
   https://raw.githubusercontent.com/kuminhdey/fpt-place-music-player/main/fpt-music-player.user.js
3. Tạo Bookmark thường trỏ tới:
   ```text
   https://chat.fpt.com/place/photo?id=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0&set=eyJGaWxlU2l6ZSI6MTk1MTE0NSwiV2lkdGgiOjEyNTQsIkhlaWdodCI6MTI1NCwiU2FsdCI6IkkzRlBsRDBMIn0&postId=01a1cdbe-3b8e-763c-914c-eaaf9a61f6b0#fpt-player
   ```
4. Bấm Bookmark từ bất kỳ tab nào → tự mở URL & tự bật player bản mới nhất!

## Cập nhật cho toàn bộ người dùng
Chỉ cần sửa `player.js`, commit và push lên `main`. Tất cả user dùng Cách 1 hay Cách 2 đều nhận bản mới ngay lập tức!
