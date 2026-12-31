<p align="center"><img src=".github/assets/logo-wordmark.svg" alt="Logo PkgSteward" width="340"></p>

# PkgSteward

**Công cụ CLI và giao diện trình duyệt chạy cục bộ giúp quét, phân tích, dọn dẹp và quản lý dự án Node.js / npm trên máy của bạn.**

[![CI](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml/badge.svg)](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml)
[![npm beta](https://img.shields.io/npm/v/pkgsteward/beta.svg)](https://www.npmjs.com/package/pkgsteward)
[![Website](https://img.shields.io/badge/Website-pkgsteward.js.org-E60023)](https://pkgsteward.js.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[Trang chủ & Tài liệu](https://pkgsteward.js.org/) · [English](README.md) · Tiếng Việt

## Bắt đầu nhanh

### Cài global một lần (khuyên dùng hằng ngày)

Sau khi cài global, bạn có thể gõ thẳng lệnh viết tắt **`pstw`** hoặc **`pkgsteward`** ở mọi terminal mà không cần gõ `npx`:

```bash
npm install -g pkgsteward
pstw
```

Hoặc cài bằng pnpm:

```bash
pnpm add -g pkgsteward
pstw
```

### Chạy thử ngay không cần cài đặt

```bash
npx pkgsteward
```

> [!NOTE]
> PkgSteward đang ở dòng **`0.x` beta**. Để cài/chạy rõ theo nhãn beta, dùng `npm install -g pkgsteward@beta` hoặc `npx pkgsteward@beta`. Chạy `pstw update` hoặc `pstw --version` bất kỳ lúc nào để kiểm tra phiên bản đang dùng (xem nhật ký thay đổi tại [`CHANGELOG.md`](CHANGELOG.md)). Nếu muốn tự build từ mã nguồn hoặc đóng góp, xem [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Lệnh CLI nhanh hằng ngày (không cần khởi chạy giao diện web)

Kiểm tra nhanh môi trường, soi cấu hình dự án, đo dung lượng `node_modules` hoặc xuất JSON cho script ngay trên terminal trong tích tắc:

```bash
# Kiểm tra Node.js, npm/pnpm/yarn, thư mục dữ liệu, plugin và cổng cục bộ
pstw doctor

# Soi nhanh packageManager, lockfile, tương thích Node, gói và dung lượng dự án hiện tại
pstw inspect

# Quét các dự án Node.js cũ hoặc nặng trong thư mục dạng bảng gọn
pstw scan ./projects --depth 3 --sort age --older-than 90d

# Đo dung lượng node_modules, bộ đệm build và build output có thể giải phóng (100% chỉ đọc)
pstw disk ./projects --profile all --top 10 --size-unit mb

# Xem trước và dọn dẹp node_modules & cache cũ an toàn ngay trên terminal (TUI tương tác)
pstw clean ./projects --older-than 90d --dry-run
pstw clean ./projects --profile node,caches --older-than 90d

# Xem cấu hình hiệu lực & đường dẫn lưu dữ liệu
pstw config show
pstw config path

# Kiểm tra phiên bản mới nhất trên npm & GitHub Releases
pstw update --check

# Trình hướng dẫn cấu hình lần đầu (thêm --yes để dùng mặc định hoặc --dry-run để xem trước)
pstw setup

# Quản lý plugin ngay trên terminal
pstw plugin catalog
pstw plugin list

# Tạo script gợi ý phím Tab cho shell (powershell, pwsh, bash, zsh)
pstw completion powershell
```

Thêm **`--json`** vào các lệnh `doctor`, `inspect`, `scan`, `disk`, `clean`, `config`, `update`, `setup`, `plugin` hoặc `--version` để xuất JSON thuần cho script/CI, **`--json-stream`** cho `scan` / `disk` để xuất từng dòng NDJSON, hoặc **`--plain`** để in văn bản thuần không màu.

## Tính năng chính

- **Quét dự án & phân tích phụ thuộc:** Tự động tìm dự án Node.js qua `pstw scan` hoặc giao diện trình duyệt; kiểm tra dependency, lockfile (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), bản cập nhật và cảnh báo lỗ hổng bảo mật.
- **Đo dung lượng & dọn dẹp an toàn:** Đo kích thước thực tế (unique apparent bytes) của `node_modules` và bộ nhớ đệm build qua lệnh chỉ đọc `pstw disk` hoặc trên giao diện; xóa hàng loạt qua bước bắt buộc **xem trước → xác nhận → nhật ký kiểm toán**.
- **Chạy lệnh dự án đa nền tảng:** Thực thi cài đặt, cập nhật, gỡ gói hoặc chạy script (`npm` / `pnpm` 9–12) trong cửa sổ CMD / PowerShell riêng trên Windows, hoặc chạy tiến trình tách nền kèm luồng log trực tiếp và hủy theo nhóm tiến trình (`-pgid`) trên Linux và macOS.
- **Quản lý gói global & ghim `packageManager`:** Xem, cài mới, nâng/hạ cấp hoặc gỡ gói global (`npm` 9–12, `pnpm` 10–12, `Yarn Classic 1.x`); ghim trường `packageManager` trong `package.json` và hỗ trợ hoàn tác 1 bước.
- **Kiểm tra tương thích Node.js:** Đối chiếu phiên bản Node.js đang chạy với `.nvmrc`, `.node-version` và `engines.node` qua `pstw inspect` hoặc giao diện web (chỉ đọc, kèm nút sao chép lệnh gợi ý).
- **Tùy biến linh hoạt:** Giao diện Sáng/Tối, song ngữ Việt/Anh, hệ thống **Shortcuts** (`Ctrl+K` tìm nhanh cài đặt, `Shift+?` bảng phím tắt), Hoàn tác/Làm lại theo phạm vi, lịch sử thao tác và kho plugin mở rộng.

## Yêu cầu hệ thống & tương thích

### Node.js & nền tảng hỗ trợ

- **Node.js `>=22.12`** (CI kiểm thử trên cả Node `22.12` / `22.13` và `24`).

| Hệ điều hành | Nhánh phát hành | Trạng thái |
|---|---|---|
| **Windows 11** | **Hỗ trợ chính** | Hỗ trợ trong nhánh `0.x` beta (Recycle Bin, File Explorer, cửa sổ CMD/PowerShell bản địa, nhận diện ổ đĩa, `nvm-windows`) |
| **Linux** | **Hỗ trợ (Beta)** | FreeDesktop Trash, `xdg-open` tự chặn khi không có GUI (headless), chạy lệnh luồng log (`-pgid`), nhận diện `nvm`/`mise`/`asdf` và bảo vệ prefix global hệ thống chỉ đọc |
| **macOS** | **Hỗ trợ (Beta)** | Trash (`~/.Trash`), mở Finder, chạy lệnh luồng log (`-pgid`), nhận diện `nvm`/`mise`/`asdf`, hiển thị phím tắt `⌘`/`⌥`/`⇧` và bảo vệ prefix global hệ thống chỉ đọc |

### Ma trận hỗ trợ trình quản lý gói

| Trình quản lý | Quét & Phân tích dự án | Gói global | Chạy lệnh dự án | Ghim `packageManager` |
|---|---|---|---|---|
| **npm 9–12** | Hỗ trợ (`package-lock.json` v2/v3; quy tắc `npm-shrinkwrap.json` áp dụng cho npm 12) | Hỗ trợ (cài, đổi phiên bản, gỡ, kiểm tra cập nhật, đổi/khôi phục/sửa npm) | Hỗ trợ (CMD / PowerShell trên Windows; luồng log trên Linux & macOS) | Hỗ trợ |
| **pnpm 9–12** | Hỗ trợ (`pnpm-lock.yaml` v9, gồm lockfile hai tài liệu của pnpm 12) | Hỗ trợ `pnpm 10–12` (cần chạy `pnpm setup` & có `PNPM_HOME`; pnpm 9 chỉ đọc) | Hỗ trợ (CMD / PowerShell trên Windows; luồng log trên Linux & macOS) | Hỗ trợ |
| **Yarn Classic 1.x** | Hỗ trợ (`yarn.lock` Classic) | Hỗ trợ (cần bin global trong `PATH` hoặc cấu hình `prefix`) | Chỉ đọc | Chỉ đọc |
| **Yarn Berry (2+)** | Chỉ đọc manifest & `yarn.lock` YAML (hỗ trợ kiểm tra cập nhật và lỗ hổng) | Không hỗ trợ (upstream đã bỏ `yarn global`) | Không hỗ trợ | Chỉ đọc |

## Tham chiếu CLI & biến môi trường

```text
pstw [lệnh] [tùy chọn]
pkgsteward [lệnh] [tùy chọn]
```

| Lệnh / Cờ CLI | Mô tả |
|---|---|
| *(mặc định)* / `start` | Khởi động dịch vụ cục bộ và mở giao diện tại `http://127.0.0.1:24680` |
| `doctor [--check-update]` | Kiểm tra Node.js, trình quản lý gói, thư mục dữ liệu, plugin, cổng và bản build |
| `inspect [path]` *(viết tắt `info`)* | Soi `package.json`, lockfile, tương thích Node, thời gian chạm mã nguồn cuối và dung lượng (`--no-size`, `--no-age`, `--no-stats`, `--size-unit`) |
| `scan [path]` | Quét nhanh dự án (`--depth <0-20>`, `--sort size\|age\|name\|path`, `--older-than <dur>`, `--min-size <sz>`, `--exclude <dirs>`, `--full`, `--limit <n>`, `--json-stream`) |
| `disk [path]` | Đo dung lượng theo hồ sơ chỉ đọc (`--profile node\|caches\|all\|list`, `--target <names>`, `--depth <0-20>`, `--top <n>`, `--older-than`, `--min-size`, `--size-unit auto\|mb\|gb`, `--json-stream`) |
| `clean [path]` | Xem trước và dọn dẹp `node_modules` / cache tái tạo được bằng TUI tương tác (`↑/↓`/`j/k`, `Space`, `a`, `/`, `s`, `o`, `Enter`, `q`), hỗ trợ `--dry-run`, `--yes`, `--no-tui` và luôn ghi nhật ký kiểm toán |
| `config [show\|path]` | Xem cấu hình hiệu lực theo thứ tự ưu tiên hoặc in đường dẫn `PKGSTEWARD_DATA_DIR` (`--data-dir <dir>`) |
| `update [--check]` | Kiểm tra bản phát hành mới nhất trên npm registry & GitHub Releases |
| `setup [tùy chọn]` | Trình hướng dẫn lần đầu tương tác cho thư mục dữ liệu, plugin và tùy chọn kiểm tra cập nhật (`--yes`, `--dry-run`, `--restore-all`, `--data-dir <dir>`, `--json`) |
| `plugin <lệnh>` | Chạy CLI quản lý plugin (`catalog`, `list`, `install`, `enable`, `disable`, `uninstall`, `init`, `pack`, `doctor`) |
| `completion <shell>` | Xuất script tự hoàn thiện phím Tab cho cả `pkgsteward` và `pstw` (`powershell`, `pwsh`, `bash`, `zsh`) |
| `help [command]` | Hiển thị hướng dẫn sử dụng chung hoặc hướng dẫn riêng từng lệnh (`pstw help clean`) |
| `-p, --port <n>` | Chỉ định cổng giao diện (`1024`–`65535`; báo lỗi ngay nếu cổng đang bị chiếm) |
| `--no-open` | Khởi chạy không tự mở trình duyệt |
| `--mode <mode>` | `production` (mặc định khi dùng CLI) hoặc `development` |
| `--plain` | Xuất văn bản thuần không màu / không ký tự trang trí |
| `--json` | Xuất dữ liệu JSON thuần (dùng `--json-stream` với `scan`/`disk` để xuất từng dòng NDJSON) |
| `-v, --version` | In phiên bản PkgSteward hiện tại rồi thoát |
| `-h, --help` | Hiển thị hướng dẫn CLI (`pstw <lệnh> --help` để xem hướng dẫn riêng từng lệnh) |

Mã thoát: `0` thành công, `1` kiểm tra không đạt hoặc lỗi thực thi, `2` sai cú pháp lệnh hoặc cờ.

Các biến môi trường tùy chọn:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` | `24680` | Cổng giao diện cục bộ (`1024`–`65535`); cờ CLI `--port` ưu tiên cao hơn |
| `SCAN_ROOT_PATHS` | `*` | Các thư mục gốc cần quét, cách nhau bằng dấu phẩy (VD `D:\Projects` hoặc `/home/user/projects`), hoặc `*` cho toàn bộ ổ đĩa / vị trí phát hiện được |
| `MAX_SCAN_DEPTH` | `0` | Độ sâu tối đa khi quét từ mỗi thư mục gốc (`0` = không giới hạn) |
| `SCAN_TIMEOUT_MS` | *(trống)* | Giới hạn thời gian quét tính bằng mili giây (tối thiểu `1000`) |
| `NPM_COMMAND_TIMEOUT_MS` | *(trống)* | Giới hạn thời gian chạy lệnh npm/pnpm tính bằng mili giây (tối thiểu `1000`) |
| `PKGSTEWARD_DATA_DIR` | Thư mục dữ liệu OS | Nơi lưu `settings.json`, nhật ký, bộ nhớ đệm và plugin (mặc định `%LOCALAPPDATA%\PkgSteward` trên Windows, `~/Library/Application Support/PkgSteward` trên macOS, `$XDG_DATA_HOME/PkgSteward` / `~/.local/share/PkgSteward` trên Linux, hoặc `PkgStewardLog` ở chế độ portable) |
| `PKGSTEWARD_NO_BROWSER` | *(trống)* | Đặt thành `1` để tắt tự mở trình duyệt khi khởi động |
| `PKGSTEWARD_NO_UPDATE_CHECK` | *(trống)* | Đặt thành `1` để tắt hoàn toàn kiểm tra cập nhật lúc khởi động và trên giao diện |
| `PKGSTEWARD_CONSOLE_UI` | `auto` | Đặt `branded` hoặc `plain` (`CI`, non-TTY và `NO_COLOR` tự động dùng `plain`) |
| `PKGSTEWARD_VERBOSE` | *(trống)* | Đặt `1` để hiển thị toàn bộ log khởi động và log chạy thô (mặc định production chỉ in khi có lỗi) |

Mọi thiết lập quét, nguồn registry ngoài, giới hạn khôi phục/kiểm toán, phím tắt và giao diện được lưu trong `settings.json` tại `PKGSTEWARD_DATA_DIR` và áp dụng ngay trong phần **Cài đặt** (`Ctrl+K` để tìm kiếm). Địa chỉ lắng nghe (`127.0.0.1`), cổng và chế độ máy chủ chỉ nhận từ CLI/biến môi trường và không lưu trong `settings.json`.

## An toàn & minh bạch kết nối mạng

> [!IMPORTANT]
> **Kiến trúc cục bộ hoàn toàn:** PkgSteward không có tài khoản, không dùng cơ sở dữ liệu từ xa và không gửi dữ liệu đo lường ngầm. Máy chủ luôn khóa tại `127.0.0.1`, kiểm tra chặt header `Host`/`Origin` theo URL chính xác (trả `403` nếu nguồn lạ), và mọi thao tác xóa hoặc thay đổi toàn máy đều đi qua bước **xem trước → xác nhận → nhật ký kiểm toán**.

> [!WARNING]
> **Chỉ chạy lệnh trên các dự án bạn tin cậy:** Thao tác cài/cập nhật/chạy script dự án và quản lý gói global gọi trực tiếp `npm` / `pnpm` / `Yarn` trên máy với quyền người dùng hiện tại mà không có sandbox; script vòng đời và `.npmrc` có thể truy cập mạng hoặc tệp bên ngoài dự án.

- **Hoạt động mạng:** Quét thư mục dự án, đọc manifest, đo dung lượng (`pstw scan`, `pstw inspect`, `pstw disk`) và dọn dẹp chạy **100% ngoại tuyến**. Kiểm tra bản mới/lỗ hổng dự án, danh sách gói global và cài plugin từ xa chỉ gọi HTTPS khi bạn thao tác. Kiểm tra phiên bản PkgSteward mới tới `registry.npmjs.org` và `api.github.com` được **bật mặc định kèm bộ nhớ đệm cục bộ 24 giờ** (không chặn khởi động; hiển thị chỉ báo ngay trên giao diện và hỗ trợ **Kiểm tra ngay** / **Khởi động lại để cập nhật**), và có thể tắt bất kỳ lúc nào trong **Cài đặt → Cập nhật & Giới thiệu**, qua `pstw setup` hoặc biến `PKGSTEWARD_NO_UPDATE_CHECK=1` (`CI=true` cũng tự tắt).

## Tài liệu & đóng góp

- Website & tài liệu: [pkgsteward.js.org](https://pkgsteward.js.org/)
- Gói npm: [pkgsteward trên npm](https://www.npmjs.com/package/pkgsteward)
- Báo lỗi và đề xuất tính năng: [GitHub Issues](https://github.com/LienThuan04/PkgSteward/issues)
- Báo cáo lỗ hổng bảo mật: **không mở issue công khai** — xem [`SECURITY.md`](SECURITY.md)
- Xác minh toàn vẹn bản phát hành (`SHA256SUMS.txt`, CycloneDX SBOM & chứng thực nguồn): [`SECURITY.md`](SECURITY.md#verifying-release-integrity)
- Lịch sử thay đổi: [`CHANGELOG.md`](CHANGELOG.md)
- Quy tắc ứng xử: [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)
- Phát triển từ mã nguồn, kiến trúc monorepo và kiểm thử: [`CONTRIBUTING.md`](CONTRIBUTING.md)

## Giấy phép

Bản quyền (c) 2026 LianHarman (LienThuan04). Phát hành theo [Giấy phép MIT](LICENSE).
Danh sách giấy phép mã nguồn mở bên thứ ba xem tại [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
