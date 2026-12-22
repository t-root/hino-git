# HINO Git

Web quản lý repo GitHub (xem, tìm, lọc, archive, đổi public/private, xoá, xem Actions runs).
Chạy hoàn toàn trên trình duyệt, gọi trực tiếp GitHub API bằng Personal Access Token (lưu localStorage).

## Chạy local
    npm install
    npm run dev

## Deploy
Push lên `main` → GitHub Actions (`.github/workflows/deploy.yml`) build và deploy lên GitHub Pages.
Bật một lần: Repo → Settings → Pages → Source: **GitHub Actions**.

## Token
Classic PAT với scope `repo` (+ `delete_repo` để xoá, `workflow` để xem Actions).

## Điều khiển bằng cử chỉ tay
Bấm nút **✋ Bật điều khiển tay** (góc dưới trái) và cho phép camera. Camera chỉ dùng để tracking (không hiển thị hình);
xử lý hoàn toàn trong trình duyệt bằng MediaPipe Hand Landmarker. Port từ dự án `hand_control`.

| Cử chỉ | Hành động |
|---|---|
| Chụm cái + trỏ rồi thả | Click |
| Chụm giữ lâu hoặc chụm rồi kéo | Kéo thả |
| Giơ 2 ngón (trỏ + giữa, các ngón khác cụp) rồi di chuyển | Cuộn nội dung trong file / khung dưới con trỏ |
| Hai tay cùng chụm, ra xa / lại gần | Phóng to / thu nhỏ trang |
| Ngón cái chạm giữa / áp út / út | Nhập chữ mã 6-bit vào ô đang focus (bit 1 / bit 0 / xoá, út giữ = khoảng trắng) |

Kiểm thử logic cử chỉ (không cần camera): `npm test`.

## Mã hoá key bằng mật khẩu
```
npm run keys
```
Script hỏi GitHub token và mật khẩu (từ 10 ký tự), rồi ghi `public/keys.enc.json`
(PBKDF2-SHA256 600.000 vòng + AES-256-GCM). Commit file này: trang web sẽ hỏi mật khẩu thay vì token và giải mã ngay trong trình duyệt;
key chỉ nằm trong bộ nhớ, không lưu vào localStorage. Muốn đổi key hoặc mật khẩu thì chạy lại script. Xoá file để quay về nhập token tay.
File nằm công khai trên web nên an toàn phụ thuộc vào độ mạnh của mật khẩu — dùng cụm từ dài và đặt hạn dùng ngắn cho token.
