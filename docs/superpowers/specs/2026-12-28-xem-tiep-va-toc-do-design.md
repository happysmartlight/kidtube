# Xem tiếp sau khi mở khoá + tăng tốc mở app

Ngày: 2026-12-28 · Trạng thái: đã duyệt

## Vì sao
Đang xem mà hết giờ, bố mẹ cho thêm giờ thì bé bị đưa về Trang chủ và phải tìm
lại video, xem lại từ đầu. Mở app và mở tab Kênh cũng chậm.

## Làm gì
- **Vị trí xem lưu ở server**, theo (bé, video): bảng `watch_progress`.
  Heartbeat và lúc rời video gửi kèm vị trí; `/api/kid/video/:id` trả `resumeSec`
  (đã lùi 3 giây). Dưới 10 giây hoặc gần hết video thì không nhớ → xem từ đầu.
- **Mở khoá giữ nguyên trang đang xem.** Người lớn vừa bấm (cho thêm giờ / kiểm
  tra lại) → chạy tiếp ngay. Tự mở khoá (hết lượt nghỉ, cấp từ máy khác) → hiện
  nút ▶ to, không tự phát tiếng.
- **Tính giờ theo thời gian phát thật**, cộng dồn qua tạm dừng / tua / mạng giật.
- **Sắp hết giờ**: hình + chuông một lần ở mốc cảnh báo và một lần ở phút cuối.
- **Quay ra từ video** về đúng kệ, đúng bộ video, đúng chỗ đang cuộn.
- **Tốc độ**: index `shelf_items(video_id)`, nén sẵn gzip/brotli lúc build, tách
  trang bố mẹ khỏi gói JS của bé, gộp lời gọi lúc mở app, ảnh bìa cỡ vừa, màn
  khởi động khoảng 1 giây, player báo thời gian 4 lần/giây.

## Hàng "Xem tiếp" (làm ngay sau đó)
Đầu Trang chủ, chỉ ở kệ đầu tiên, đúng một hàng theo số cột màn hình, không cuộn
ngang. Mới xem nhất trước, tối đa 8, bỏ video dở quá 30 ngày. Vẫn qua hai tầng
cửa. Dữ liệu về cùng `/api/kid/shelves`, không thêm lượt gọi.

## Không làm trong đợt này
Giới hạn theo thứ trong tuần, sao lưu tự động, Telegram, sticker.

## Cách đã cân nhắc
| Cách | Đánh đổi |
|---|---|
| **Lưu ở server (chọn)** | Còn nguyên khi tải lại, sang ngày khác, đổi máy; dùng lại được cho hàng "Xem tiếp" |
| localStorage | Không theo bé sang máy khác |
| Giữ player dưới màn khoá | Đơn giản nhất, nhưng tải lại trang hay TV tắt là mất |

## Ràng buộc giữ nguyên
Quota do server quyết định (P5); hai tầng cửa cho mọi video (P1); chạy được trên
Chromium 79 của LG webOS 6.
