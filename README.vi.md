<p align="center"><img src=".github/assets/logo-wordmark-badge.svg" alt="Logo PkgSteward" width="340"></p>

# PkgSteward

**Công cụ CLI và giao diện trình duyệt chạy cục bộ giúp quét, phân tích, dọn dẹp và quản lý dự án Node.js / npm trên máy của bạn.**

[![CI](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml/badge.svg)](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) · Tiếng Việt

## Bắt đầu nhanh

Khởi chạy PkgSteward trực tiếp qua `npx` mà không cần clone mã nguồn:

```bash
npx pkgsteward@beta
```

Các lệnh CLI thường dùng hằng ngày:

```bash
# Kiểm tra phiên bản đang cài đặt
npx pkgsteward@beta --version

# Khởi chạy ở cổng tùy chỉnh và không tự mở tab trình duyệt
npx pkgsteward@beta --port 3000 --no-open

# Khởi tạo tương tác lần đầu (thêm --yes để dùng mặc định hoặc --dry-run để xem trước)
npx pkgsteward@beta setup --yes

# Quản lý plugin ngay từ terminal
npx pkgsteward@beta plugin catalog
npx pkgsteward@beta plugin list
```

> [!NOTE]
> PkgSteward đang ở dòng **`0.x` beta** trên nhãn npm `beta`. Chạy `npm view pkgsteward dist-tags` hoặc `npx pkgsteward@beta --version` để kiểm tra đúng phiên bản beta mới nhất (xem nhật ký thay đổi tại [`CHANGELOG.md`](CHANGELOG.md)). Nếu muốn tự build từ mã nguồn hoặc đóng góp vào dự án, xem [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Tính năng chính

- **Quét dự án & phân tích phụ thuộc:** Tự động tìm các thư mục chứa dự án Node.js theo cấu hình hoặc toàn bộ ổ đĩa cố định; kiểm tra dependency, lockfile (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), bản cập nhật và cảnh báo lỗ hổng bảo mật.
- **Đo dung lượng & dọn dẹp an toàn:** Đo kích thước thực tế (unique apparent bytes) của `node_modules` và bộ nhớ đệm build; hỗ trợ xóa hàng loạt qua bước bắt buộc **xem trước → xác nhận → nhật ký kiểm toán**.
- **Chạy lệnh dự án bản địa Windows:** Thực thi cài đặt, cập nhật, gỡ gói hoặc chạy script (`npm` / `pnpm` 10–12) trong cửa sổ CMD / PowerShell riêng biệt, có theo dõi cây tiến trình và khóa khôi phục an toàn.
- **Quản lý gói global & ghim `packageManager`:** Xem, cài mới, nâng/hạ cấp hoặc gỡ gói global (`npm` 10–12, `pnpm` 10–12, `Yarn Classic 1.x`); ghim trường `packageManager` trong `package.json` và hỗ trợ hoàn tác 1 bước.
- **Kiểm tra tương thích Node.js:** Đối chiếu phiên bản Node.js đang chạy với `.nvmrc`, `.node-version` và `engines.node` trên các dự án (chỉ đọc, kèm nút sao chép lệnh gợi ý).
- **Tùy biến linh hoạt:** Giao diện Sáng/Tối, song ngữ Việt/Anh, hệ thống **Shortcuts** (`Ctrl+K` tìm nhanh cài đặt, `Shift+?` bảng phím tắt), Hoàn tác/Làm lại theo phạm vi, lịch sử thao tác và kho plugin mở rộng.

## Yêu cầu hệ thống & tương thích

### Node.js & nền tảng hỗ trợ

- **Node.js `>=22.18`** (bắt buộc vì bộ thực thi tiến trình dùng `execa@10` yêu cầu Node.js `>=22`; CI kiểm thử trên cả `22.18` và `24`).

| Hệ điều hành | Nhánh phát hành | Trạng thái |
|---|---|---|
| **Windows 11** | **Hỗ trợ chính** | Hỗ trợ trong nhánh `0.x` beta hiện tại (`"os": ["win32"]`) |
| **Linux** | Kế hoạch (chặng cross-OS tiếp theo) | Hỗ trợ bảo vệ đường dẫn, gói global và kiểm thử Docker ở bản tiếp theo |
| **macOS** | Thử nghiệm (chặng cross-OS tiếp theo) | Phát triển song song với Linux ở chặng tiếp theo |

### Ma trận hỗ trợ trình quản lý gói

| Trình quản lý | Quét & Phân tích dự án | Gói global | Chạy lệnh dự án | Ghim `packageManager` |
|---|---|---|---|---|
| **npm 10–12** | Hỗ trợ (`package-lock.json` v2/v3; quy tắc `npm-shrinkwrap.json` áp dụng cho npm 12) | Hỗ trợ (cài, đổi phiên bản, gỡ, kiểm tra cập nhật, đổi/khôi phục/sửa npm) | Hỗ trợ (CMD / PowerShell) | Hỗ trợ |
| **pnpm 10–12** | Hỗ trợ (`pnpm-lock.yaml` v9, gồm lockfile hai tài liệu của pnpm 12) | Hỗ trợ (cần chạy `pnpm setup` & có `PNPM_HOME`) | Hỗ trợ (CMD / PowerShell) | Hỗ trợ |
| **Yarn Classic 1.x** | Hỗ trợ (`yarn.lock` Classic) | Hỗ trợ (cần bin global trong `PATH` hoặc cấu hình `prefix`) | Chỉ đọc | Chỉ đọc |
| **Yarn Berry (2+)** | Chỉ đọc manifest (không kiểm tra lỗ hổng) | Không hỗ trợ (upstream đã bỏ `yarn global`) | Không hỗ trợ | Chỉ đọc |

## Tham chiếu CLI & biến môi trường

```text
npx pkgsteward [lệnh] [tùy chọn]
```

| Lệnh / Cờ CLI | Mô tả |
|---|---|
| *(mặc định)* / `start` | Khởi động dịch vụ cục bộ và mở giao diện tại `http://127.0.0.1:24680` |
| `-p, --port <n>` | Chỉ định cổng giao diện (`1024`–`65535`; báo lỗi ngay nếu cổng đang bị chiếm) |
| `--api-port <n>` | Chỉ định cổng dịch vụ nền (`1024`–`65535`; mặc định `webPort + 1` hoặc `24681`) |
| `--no-open` | Khởi chạy không tự mở trình duyệt |
| `--mode <mode>` | `production` (mặc định khi dùng CLI) hoặc `development` |
| `setup [tùy chọn]` | Trình hướng dẫn lần đầu tương tác cho thư mục dữ liệu, plugin và kiểm tra cập nhật (`--yes`, `--dry-run`, `--restore-all`, `--data-dir <dir>`, `--json`) |
| `plugin <lệnh>` | Chạy CLI quản lý plugin (`catalog`, `list`, `install`, `enable`, `disable`, `uninstall`, `init`, `pack`, `doctor`) |
| `-v, --version` | In phiên bản PkgSteward hiện tại rồi thoát |
| `-h, --help` | Hiển thị hướng dẫn sử dụng CLI |

Các biến môi trường tùy chọn:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `24680` | Cổng giao diện cục bộ (`1024`–`65535`); cờ CLI `--port` ưu tiên cao hơn |
| `SCAN_ROOT_PATHS` | `*` | Các thư mục gốc cần quét, cách nhau bằng dấu phẩy (VD `D:\Projects`), hoặc `*` cho toàn bộ ổ đĩa cố định |
| `MAX_SCAN_DEPTH` | `0` | Độ sâu tối đa khi quét từ mỗi thư mục gốc (`0` = không giới hạn) |
| `SCAN_TIMEOUT_MS` | *(trống)* | Giới hạn thời gian quét tính bằng mili giây (tối thiểu `1000`) |
| `NPM_COMMAND_TIMEOUT_MS` | *(trống)* | Giới hạn thời gian chạy lệnh npm/pnpm tính bằng mili giây (tối thiểu `1000`) |
| `PKGSTEWARD_DATA_DIR` | Thư mục dữ liệu OS | Nơi lưu `settings.json`, nhật ký, bộ nhớ đệm và plugin (mặc định `%LOCALAPPDATA%\PkgSteward` trên Windows, hoặc `PkgStewardLog` khi dùng `portable.flag` / `PORTABLE_EXECUTABLE_DIR`) |
| `PKGSTEWARD_NO_BROWSER` | *(trống)* | Đặt thành `1` để tắt tự mở trình duyệt khi khởi động |
| `PKGSTEWARD_NO_UPDATE_CHECK` | *(trống)* | Đặt thành `1` để tắt kiểm tra cập nhật lúc khởi động kể cả khi đã bật opt-in |
| `PKGSTEWARD_CONSOLE_UI` | `auto` | Đặt `branded` hoặc `plain` (`CI`, non-TTY và `NO_COLOR` tự động dùng `plain`) |
| `PKGSTEWARD_VERBOSE` | *(trống)* | Đặt `1` để hiển thị toàn bộ log khởi động và log chạy thô (mặc định production chỉ in khi có lỗi) |

Mọi thiết lập quét, nguồn registry ngoài, giới hạn khôi phục/kiểm toán, phím tắt và giao diện được lưu trong `settings.json` tại `PKGSTEWARD_DATA_DIR` và áp dụng ngay trong phần **Cài đặt** (`Ctrl+K` để tìm kiếm). Địa chỉ lắng nghe (`127.0.0.1`), cổng và chế độ máy chủ chỉ nhận từ CLI/biến môi trường và không lưu trong `settings.json`.

## An toàn & minh bạch kết nối mạng

> [!IMPORTANT]
> **Kiến trúc cục bộ hoàn toàn:** PkgSteward không có tài khoản, không dùng cơ sở dữ liệu từ xa và không gửi dữ liệu đo lường ngầm. Máy chủ luôn khóa tại `127.0.0.1`, kiểm tra chặt header `Host`/`Origin` theo URL chính xác (trả `403` nếu nguồn lạ), và mọi thao tác xóa hoặc thay đổi toàn máy đều đi qua bước **xem trước → xác nhận → nhật ký kiểm toán**.

> [!WARNING]
> **Chỉ chạy lệnh trên các dự án bạn tin cậy:** Thao tác cài/cập nhật/chạy script dự án và quản lý gói global gọi trực tiếp `npm` / `pnpm` / `Yarn` trên máy với quyền người dùng hiện tại mà không có sandbox; script vòng đời và `.npmrc` có thể truy cập mạng hoặc tệp bên ngoài dự án.

- **Hoạt động mạng:** Quét thư mục dự án, đọc manifest, đo dung lượng và dọn dẹp chạy **100% ngoại tuyến**. Kết nối HTTPS tới npm/Yarn registry hoặc GitHub chỉ phát sinh **khi bạn chủ động yêu cầu** kiểm tra phiên bản mới, lỗ hổng bảo mật, danh sách gói global hoặc cài plugin từ xa. Cơ chế kiểm tra cập nhật PkgSteward lúc khởi động chỉ chạy khi bạn bật tùy chọn cho phép.

## Tài liệu & đóng góp

- Báo lỗi và đề xuất tính năng: [GitHub Issues](https://github.com/LienThuan04/PkgSteward/issues)
- Báo cáo lỗ hổng bảo mật: **không mở issue công khai** — xem [`SECURITY.md`](SECURITY.md)
- Lịch sử thay đổi: [`CHANGELOG.md`](CHANGELOG.md)
- Quy tắc ứng xử: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
- Phát triển từ mã nguồn, kiến trúc monorepo và kiểm thử: [`CONTRIBUTING.md`](CONTRIBUTING.md)

## Giấy phép

Bản quyền (c) 2026 LianHarman (LienThuan04). Phát hành theo [Giấy phép MIT](LICENSE).
Danh sách giấy phép mã nguồn mở bên thứ ba xem tại [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
