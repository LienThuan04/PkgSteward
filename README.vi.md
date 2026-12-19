<p align="center"><img src=".github/assets/logo-wordmark-badge.svg" alt="Logo PkgSteward" width="340"></p>

# PkgSteward

**Ứng dụng web chạy local để quét, phân tích và quản lý các dự án Node.js / npm trên máy Windows của bạn.**

[![CI](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml/badge.svg)](https://github.com/LienThuan04/PkgSteward/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) · Tiếng Việt

## Giới thiệu

PkgSteward chạy hoàn toàn trên máy của bạn: một API NestJS và giao diện web Next.js. Mục tiêu là trả lời các câu hỏi
như *"máy mình có những dự án nào, chúng phụ thuộc gì, gói nào đã cũ, `node_modules` chiếm bao nhiêu dung lượng?"*
và làm các việc thường gặp (cài/cập nhật package, xoá `node_modules`, ghim phiên bản package manager cho
từng dự án) một cách an toàn.

- **Chạy local, một người dùng:** không tài khoản, không xác thực, không database. Dữ liệu được đọc trực tiếp từ
  filesystem tại thời điểm gọi API.
- **An toàn là trên hết:** mọi thao tác xoá hoặc ảnh hưởng toàn máy đều đi qua bước *xem trước → xác nhận*; lệnh
  dự án bên dưới chạy ngay sau một cú nhấp bên cạnh cảnh báo tin cậy cố định.
- **Lệnh dự án:** chạy cài/cập nhật/gỡ gói hoặc một script khai báo sẵn từ trang chi tiết dự án bằng npm 10–12
  hoặc pnpm 10–12 trong cửa sổ console Windows **CMD** hoặc **PowerShell** riêng biệt (mặc định `cmd`, cửa sổ vẫn mở
  sau khi lệnh đầu kết thúc cho tới khi bạn đóng hoặc nhấn **Dừng**; package con trong workspace chỉ chạy được script).
  Nếu phiên trước chưa đóng sạch hoặc backend bị tắt đột ngột, **khoá khôi phục (recovery hold)** sẽ chặn thao tác
  mới cho tới khi bạn xác nhận dọn tiến trình và gỡ khoá.

> [!WARNING]
> Chỉ chạy các dự án bạn tin cậy. Lệnh sẽ thực thi mã dự án/script vòng đời và cấu hình (`.npmrc`, pnpmfile,
> plugin) với quyền tài khoản của bạn mà không có sandbox; lệnh có thể truy cập mạng, bộ nhớ đệm dùng chung
> và tệp bên ngoài dự án. Đầu ra tương tác nằm trong cửa sổ console Windows vừa mở. Không có cơ chế hoàn tác;
> lệnh bị dừng hoặc thất bại có thể để lại thay đổi dở dang. Nút Dừng có thể bỏ sót tiến trình thoát khỏi cây
> tiến trình theo dõi, và không thể ngăn hoàn toàn việc tráo junction đúng lúc khởi chạy.
> Xem [Command runner API](apps/api/README.md#command-runner-api) để biết giới hạn công cụ/cấu hình và hành vi dọn tiến trình.

## Cài đặt ứng dụng

Mở **Cài đặt** từ thanh điều hướng để đổi chủ đề, bố cục, hình nền, thư mục quét, thời gian chờ, **Shortcuts** (phím tắt tùy chỉnh) và tùy chọn hiển thị. Nhấn `Ctrl+K` trong Cài đặt để dùng **Tìm kiếm cài đặt** song ngữ Việt/Anh. Các thiết lập vận hành, nguồn ngoài và giới hạn khôi phục được hỗ trợ áp dụng ngay (hot-reload). Bật chế độ **Nâng cao** để xem thẻ chỉ đọc **Máy chủ đang chạy** (`127.0.0.1:<port>`, chế độ, phiên bản, nút sao chép địa chỉ) và đường dẫn hệ thống, chỉnh ghi đè URL endpoint/registry bên thứ ba, **Giới hạn khôi phục & Nhật ký** (độ sâu lịch sử Hoàn tác/Làm lại, thùng rác plugin, bộ nhớ đệm rollback pin PM, giới hạn nhật ký kiểm toán, thời gian chờ mở File Explorer), hoặc xuất, nhập, đặt lại và xem **Lịch sử thao tác & Khôi phục** trong mục Sao lưu. Địa chỉ lắng nghe (`127.0.0.1`), cổng và chế độ máy chủ không còn lưu trong `settings.json` (khóa cũ còn sót sẽ bị bỏ qua im lặng); đổi cổng qua cờ CLI `--port <n>` (`pnpm dev -- --port 3000`, `node scripts/run-apps.mjs dev --port 3000`) hoặc biến môi trường `PORT` (`1024`–`65535`). Thay đổi thiết lập vận hành, endpoint và giới hạn khôi phục đều đi qua bước xem trước, xác nhận và ghi nhật ký kiểm toán.

Xem [hướng dẫn Cài đặt](apps/web/README.md#settings) để biết thêm về giao diện và plugin (tiếng Anh), hoặc [`apps/plugins/README.md`](apps/plugins/README.md) cho Plugin Harness độc lập (`pnpm plugins:setup`, `pnpm plugin`).

## Ma trận hỗ trợ Package Manager

| Trình quản lý | Quét & Phân tích dự án | Gói global | Chạy lệnh dự án | Ghim `packageManager` |
|---|---|---|---|---|
| **npm 10–12** (ổn định) | Hỗ trợ (`package-lock.json` v2/v3; quy tắc shrinkwrap áp dụng với npm 12) | Hỗ trợ (cài, đổi phiên bản, gỡ, kiểm tra cập nhật, đổi/khôi phục/sửa npm) | Hỗ trợ (console CMD / PowerShell) | Hỗ trợ |
| **pnpm 10–12** (ổn định) | Hỗ trợ (`pnpm-lock.yaml` v9, gồm lockfile hai tài liệu của pnpm 12) | Hỗ trợ (cần `pnpm setup` & `PNPM_HOME`) | Hỗ trợ (console CMD / PowerShell) | Hỗ trợ |
| **Yarn Classic 1.x** | Hỗ trợ (`yarn.lock` Classic) | Hỗ trợ (cần thư mục bin global trong `PATH` hoặc `prefix` rõ ràng) | Không hỗ trợ (chỉ phân tích đọc) | Chỉ đọc (không ghi) |
| **Yarn Berry (2+)** | Chỉ đọc manifest (không kiểm tra lỗ hổng) | Không hỗ trợ (upstream đã bỏ `yarn global`) | Không hỗ trợ | Chỉ đọc |

## Kiểm tra môi trường Node.js

Mở **Môi trường Node** từ thanh điều hướng để xem phiên bản Node.js đang chạy API của PkgSteward và đối chiếu
với yêu cầu của các dự án trong lần quét gần nhất. Để xem từng dự án, vào **Dự án → Xem chi tiết** và tìm thẻ
**Tương thích Node.js của dự án**.

PkgSteward đọc các khai báo như `.nvmrc`, `.node-version` và `engines.node` trong `package.json`.
**Tương thích** nghĩa là phiên bản đang chạy đáp ứng yêu cầu. **Không khớp phiên bản** nghĩa là phiên bản
nằm ngoài yêu cầu. **Chưa xác định dải phiên bản** nghĩa là PkgSteward chưa diễn giải được khai báo.
**Chưa khai báo** nghĩa là dự án chưa có khai báo phiên bản Node.js mà công cụ này đọc được.

Công cụ chỉ đọc dữ liệu. Khi có lệnh gợi ý, nút **Sao chép** đưa lệnh vào bộ nhớ tạm để bạn xem lại
và tự chạy trong terminal.

## Gói global

Quản lý gói global bằng npm 10/11/12, pnpm 10/11/12 hoặc Yarn Classic (1.x) qua bước **xem trước → xác nhận** (Yarn 2+ đã bỏ `yarn global` nên bị từ chối).
Cần thiết lập pnpm global trước: chạy `pnpm setup` trong terminal, bảo đảm `PNPM_HOME` (hoặc thư mục lệnh
global đã cấu hình) có trong PATH, mở terminal mới rồi khởi động lại PkgSteward. Với Yarn Classic, thư mục
bin global của Yarn cần có trong PATH hoặc cấu hình `prefix` rõ ràng trong `PREFIX` / `.yarnrc`; nếu không,
PkgSteward báo `YARN_GLOBAL_NOT_CONFIGURED`.

pnpm 10 và Yarn Classic (1.x) giữ mọi gói global trong một dự án dùng chung. Đổi phiên bản hoặc xoá một gói sẽ
chạy lại trình quản lý trên dự án đó. Bản xem trước liệt kê các gói khác; sau thao tác, PkgSteward kiểm tra chúng vẫn giữ nguyên.
Nếu kiểm tra thất bại, kết quả không thể xác minh: hãy làm mới danh sách và kiểm tra các gói trước thao tác tiếp theo.
Ứng dụng không tự thử lại hay hoàn tác. Các gói cài bằng `link:`, file, git, tarball và alias chỉ được hiển thị,
không thể sửa tại đây. Phiên bản gói cũ có thể còn trên đĩa đến khi pnpm dọn chúng. Chỉ thay đổi gói bạn tin cậy:
script vòng đời và mã phụ thuộc có thể ảnh hưởng toàn máy với quyền của bạn, không có môi trường cô lập.
Xem [Gói global](apps/web/README.md#global-packages) để biết đầy đủ quy trình và giới hạn (tiếng Anh).

## Yêu cầu

- Windows 11
- Node.js 22.18 trở lên (đã kiểm trên Node 22 và 24; phát triển dùng Node 24, xem [`.nvmrc`](.nvmrc)). Node cũ hơn sẽ in cảnh báo khi khởi động và có thể không chạy được.
- Để cài PkgSteward: pnpm 11 (khuyên dùng), pnpm 10, npm hoặc Yarn 1. Lệnh dự án và quản lý gói global cũng hỗ trợ pnpm 12 trong phạm vi đã nêu ở từng tính năng.

## Bắt đầu

### 1. Cài đặt

```bash
git clone https://github.com/LienThuan04/PkgSteward.git
cd PkgSteward

# Chạy một trong các lệnh sau ở thư mục gốc; lệnh sẽ cài cả apps/api và apps/web cho từng trình quản lý gói mà bạn dùng (chỉ chạy 1 trong 3 lệnh sau):
pnpm install
npm install
yarn install
```

Lệnh cài ở thư mục gốc chạy cùng trình quản lý gói đó bên trong `apps/api` và `apps/web`. Chỉ pnpm đọc
các file `pnpm-lock.yaml` có sẵn trong repo, nơi ghi đúng phiên bản đã kiểm thử. npm và Yarn sẽ lấy phiên
bản mới nhất mà từng `package.json` cho phép, và lockfile do chúng tạo ra không được commit.

Nếu `npm install` hoặc `yarn install` không tìm thấy phiên bản phù hợp (ví dụ npm báo `ETARGET`) hoặc
khi tải tệp tarball nhận HTTP 404, hãy kiểm tra đúng tên gói, phiên bản và registry ghi trong lỗi.
Điền các giá trị đó vào lệnh `npm view "PACKAGE@VERSION" dist.tarball --registry "REGISTRY_URL"`.
Phiên bản có thể xuất hiện trên registry trước khi tải được tệp. Hãy chạy lại lệnh cài khi registry
đã cung cấp tệp tarball.

Nếu có thể dùng các phiên bản dependency đã kiểm thử, hãy chạy `pnpm install` bằng pnpm 11 tại thư mục
gốc. Lệnh dùng các lockfile có sẵn của cả hai ứng dụng và vẫn cần tải được các tarball đã khóa phiên bản.

Khi cài mới bằng Yarn Classic (`1.22.22`), dùng bản Node.js 24 mới để đáp ứng yêu cầu của các dependency
được tải về. Chạy `yarn install` ở thư mục gốc, sau đó chạy `yarn build` và `yarn start`, hoặc dùng
`yarn dev` khi phát triển.

Dùng `yarn install --offline` tại thư mục gốc để cài cả hai ứng dụng từ bộ nhớ đệm của Yarn.

Sau khi cài bằng Yarn, chạy các bộ kiểm thử từ thư mục gốc:

```bash
yarn --cwd apps/web test                  # kiểm thử đơn vị frontend
yarn --cwd apps/api test --runInBand       # kiểm thử đơn vị backend
yarn --cwd apps/api test:e2e --runInBand   # kiểm thử HTTP đầu cuối của backend
```

PkgSteward nhận diện dự án Yarn và đọc lockfile Yarn Classic để phân tích dependency. Trình chạy lệnh
trong ứng dụng dùng npm và pnpm, còn `NPM_COMMAND_TIMEOUT_MS` áp dụng cho thao tác do ứng dụng khởi chạy.

### 2. Cấu hình

Sao chép `apps/api/.env.example` thành `apps/api/.env` rồi điền `SCAN_ROOT_PATHS`. Các biến chính:

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `MODE` | `development` (hoặc `NODE_ENV`) | Biến nội bộ: `development` bật Swagger |
| `PORT` | `24681` | Cổng lắng nghe của backend (`1024`–`65535`); host luôn khóa cố định ở `127.0.0.1`. Khi chạy qua `scripts/run-apps.mjs`, launcher gốc tự chọn và đồng bộ cả hai cổng |
| `GLOBAL_PREFIX`, `VERSION` | `api`, `1` | Biến nội bộ tiền tố URL, ví dụ `/api/v1` |
| `LIST_ORIGIN_CORS` | Tự suy ra | Giá trị nội bộ luôn tự suy ra từ `FRONTEND_PORT` (mặc định `24680` → `http://localhost:24680,http://127.0.0.1:24680,http://[::1]:24680`); bỏ qua mọi ghi đè từ bên ngoài |
| `SCAN_ROOT_PATHS` | `*` | Các thư mục gốc (đường dẫn tuyệt đối, VD `D:\Projects`) để quét, phân cách bằng dấu phẩy, hoặc `*` (hay để trống) để quét mọi ổ đĩa cố định; `*` phải đứng một mình. Đồng thời là danh sách path cho phép (thư mục hệ thống luôn bị loại) |
| `MAX_SCAN_DEPTH` | `0` | Độ sâu tối đa khi quét, tính từ mỗi thư mục gốc (từ gốc mỗi ổ đĩa khi dùng `*`); `0` là không giới hạn |
| `SCAN_TIMEOUT_MS` | (trống) | Không giới hạn thời gian; đặt số mili giây (tối thiểu `1000`) để dừng lần quét sau khoảng đó |
| `PKGSTEWARD_DATA_DIR` | (trống) | Thư mục dữ liệu runtime (log, cache, `settings.json`): đường dẫn tuyệt đối (hoặc tương đối trong dev checkout/portable) nếu đặt rõ; nếu để trống thì dùng `PkgStewardLog` khi chạy từ checkout `.git` hoặc chế độ portable (`PORTABLE_EXECUTABLE_DIR` / `portable.flag`), ngược lại dùng thư mục dữ liệu người dùng của OS (`%LOCALAPPDATA%\PkgSteward` trên Windows, `~/Library/Application Support/PkgSteward` trên macOS, `$XDG_DATA_HOME/PkgSteward` hoặc `~/.local/share/PkgSteward` trên Linux). Báo lỗi rõ ràng nếu thư mục không ghi được |
| `NPM_COMMAND_TIMEOUT_MS` | (trống) | Không giới hạn thời gian; đặt số mili giây (tối thiểu `1000`) để dừng lệnh npm hoặc pnpm sau khoảng đó |

Giá trị trong `settings.json` ở thư mục dữ liệu ghi đè biến môi trường cho nhóm vận hành, nguồn ngoài và giới hạn khôi phục (host, port, mode và các tham số máy chủ nội bộ không đọc từ `settings.json`; khóa cũ còn sót trong tệp cũ sẽ bị bỏ qua im lặng). Các giới hạn khôi phục, thùng rác plugin, hoàn tác pin PM, nhật ký kiểm toán và thời gian chờ mở File Explorer cũng áp dụng thứ tự ưu tiên `settings.json → .env → src/config/recovery-defaults.config.json`; xem [`apps/api/.env.example`](apps/api/.env.example) để biết cả 9 biến môi trường `PKGSTEWARD_*` tùy chọn.

Biến của frontend đặt trong `apps/web/.env.local` hoặc `apps/web/.env` (sao chép từ `.env.example` của frontend):

| Biến | Mặc định khi trống hoặc không đặt | Ý nghĩa |
|---|---|---|
| `PORT` | `24680` | Cổng lắng nghe của frontend; số nguyên thập phân từ `1024` đến `65535` (host luôn khóa ở `127.0.0.1`) |
| `API_BASE_URL` | `http://127.0.0.1:24681/api/v1` | URL backend, chỉ đọc phía server, gồm cả tiền tố và phiên bản API |

Với `PORT` của frontend, giá trị không rỗng đầu tiên được dùng: cờ CLI `--port` → biến môi trường `PORT` → `.env.local` → `.env` → mặc định.
Giá trị chỉ có khoảng trắng tính là rỗng; giá trị sai sẽ dừng khởi động. Nếu cổng do người dùng chỉ định (`--port` hoặc `PORT`) bị chiếm, ứng dụng báo lỗi rõ ràng và không tự đổi cổng; chỉ cổng mặc định mới tự dò tối đa 20 cổng liên tiếp khi gặp `EADDRINUSE` và in địa chỉ thực tế. Khi chạy độc lập với cổng tùy chỉnh, đặt `FRONTEND_PORT` trên backend cho khớp origin mở trên trình duyệt (backend luôn tự suy ra danh sách origin loopback từ `FRONTEND_PORT` và kiểm tra `Host`/`Origin` chặt chẽ bằng parse URL trên mọi phương thức). Cập nhật
`API_BASE_URL` của frontend khi đổi `PORT`, `GLOBAL_PREFIX` hoặc `VERSION` của backend. Ví dụ, với
`GLOBAL_PREFIX=steward` và `VERSION=2` trên địa chỉ mặc định, đặt `API_BASE_URL=http://127.0.0.1:24681/steward/v2`
trong `apps/web/.env.local`.

#### Đổi cổng khi khởi động cả hai ứng dụng

Launcher gốc (`scripts/run-apps.mjs`) là nguồn duy nhất chọn và đồng bộ cổng cho cả hai ứng dụng. Truyền `--port <n>` (`1024`–`65535`) hoặc đặt `PORT` (và tùy chọn `API_PORT`):

```bash
pnpm dev -- --port 24780      # hoặc: node scripts/run-apps.mjs dev --port 24780
```

Launcher tự truyền `PORT`, `API_BASE_URL`, `FRONTEND_PORT` và `LIST_ORIGIN_CORS` đã đồng bộ xuống cả hai ứng dụng và khóa `127.0.0.1`. Nếu `--port` / `PORT` chỉ định sẵn đang bị chiếm, lệnh dừng với lỗi rõ ràng thay vì tự chuyển cổng; nếu cổng mặc định (`24680` / `24681`) bị chiếm, launcher tự dò tối đa 20 lần khi gặp `EADDRINUSE` và in địa chỉ thực tế.

Nếu đã đặt `PORT` trong phiên PowerShell và muốn quay về cổng mặc định:

```powershell
Remove-Item Env:PORT -ErrorAction SilentlyContinue
```

> [!IMPORTANT]
> API không có xác thực theo thiết kế. Cả hai máy chủ luôn khóa cố định tại `127.0.0.1`, bỏ qua mọi giá trị ghi đè `HOST`, và trả `403` cho header `Host` ngoài loopback hoặc `Origin` lạ/giả mạo (kể cả `null` và tên miền giả dạng) bằng so sánh URL chính xác.

### 3. Chạy

Chạy cả hai ứng dụng từ thư mục gốc, bằng trình quản lý gói bạn đã dùng để cài:

```bash
pnpm dev        # hoặc: npm run dev / yarn dev
```

Sau khi kéo bản cập nhật, các lệnh `dev`, `build` và `start` ở thư mục gốc kiểm tra các gói đã khai báo
trong từng ứng dụng, gồm cả gói dùng khi phát triển. Nếu thiếu gói, lệnh chạy `install` trong ứng dụng đó
bằng cùng trình quản lý gói. Nếu cài thất bại, lệnh nêu tên ứng dụng gặp lỗi và dừng trước khi khởi chạy ứng dụng nào.
Dùng bước cài đặt ở trên cho lần đầu hoặc khi cần cập nhật phiên bản gói theo lockfile mới.

Hai ứng dụng chạy chung một terminal (`apps/api` khởi động trước, sau khi backend sẵn sàng mới chạy `apps/web`). Trong terminal tương tác, các lệnh `install`, `dev`, `build` và `start` ở thư mục gốc hiển thị giao diện console mang nhận diện riêng của PkgSteward (tiền tố `API ▕` / `WEB ▕`, tiến trình cài đặt, thẻ trạng thái và liên kết loopback bấm mở trực tiếp); trong môi trường non-TTY, CI hoặc có `NO_COLOR`, đầu ra tự chuyển sang văn bản thuần gọn nhẹ (`[api]` / `[web]`). Nhấn `Ctrl+C` để dừng cả hai.
Nếu một ứng dụng dừng (ví dụ vì giá trị trong `.env` không hợp lệ), ứng dụng còn lại cũng được dừng theo (hoặc `apps/web` sẽ không được khởi động nếu `apps/api` lỗi lúc khởi chạy).

Lệnh `dev` và `start` ở thư mục gốc chờ tối đa hai phút để mỗi ứng dụng báo sẵn sàng. Khi hết thời gian, lệnh nêu tên ứng dụng chưa sẵn sàng, dừng các ứng dụng đã khởi chạy và thoát với mã lỗi.

Muốn chạy production: đặt `MODE=production` trong `apps/api/.env` (tắt Swagger), rồi chạy ở thư mục gốc:

```bash
pnpm build      # hoặc: npm run build / yarn build (build apps/api rồi đến apps/web)
pnpm start      # hoặc: npm start / yarn start (chạy start:prod trong apps/api trước rồi đến start trong apps/web)
```

`start` tự mở giao diện web trong trình duyệt mặc định khi cả hai ứng dụng đã sẵn sàng (mỗi lần chạy mở một tab; `dev` không mở).

Bạn cũng có thể chạy riêng từng ứng dụng ngay trong `apps/api/` hoặc `apps/web/` (ví dụ `cd apps/api && pnpm dev` hoặc `cd apps/web && pnpm dev`): trong terminal tương tác, các lệnh `install`, `dev`, `build` và `start` chạy độc lập đều hiển thị giao diện console riêng của ứng dụng đó, đồng thời tự động chạy xuyên suốt khi được điều phối từ thư mục gốc (`PKGSTEWARD_ROOT_MANAGED=1`).

#### Tùy chọn giao diện console và trình khởi chạy

| Biến | Tác dụng |
|---|---|
| `PKGSTEWARD_CONSOLE_UI` | `branded` hoặc `plain`. Terminal tương tác mặc định dùng `branded`; CI, luồng non-TTY, `NO_COLOR`, `FORCE_COLOR=0` và `TERM=dumb` mặc định dùng `plain`. |
| `PKGSTEWARD_VERBOSE=1` | Phát trực tiếp toàn bộ log gốc của trình quản lý gói và quá trình khởi động khi chạy `install`, `dev`, `start` thay cho chế độ thu gọn (vẫn lọc các mã xóa màn hình). |
| `PKGSTEWARD_NO_BROWSER=1` | Bỏ qua tự mở trình duyệt khi chạy `start` ở thư mục gốc (PowerShell: `$env:PKGSTEWARD_NO_BROWSER = "1"`, bật lại bằng `Remove-Item Env:PKGSTEWARD_NO_BROWSER`). |
| `PKGSTEWARD_STARTUP_TIMEOUT_MS` | Số nguyên dương tính bằng mili giây để thay đổi giới hạn 2 phút chờ mỗi ứng dụng sẵn sàng cho `dev` và `start` ở thư mục gốc. |

Để xem trước bố cục giao diện console mà không cần khởi chạy ứng dụng (URL tự phân giải từ biến môi trường hoặc các file `.env` / `.env.local`):

```bash
node scripts/console-ui.mjs --preview
```

| | URL |
|---|---|
| Giao diện web | http://localhost:24680 |
| API | http://localhost:24681/api/v1 |
| Swagger (chỉ development) | http://localhost:24681/swagger |

Lệnh ở thư mục gốc chạy cả hai ứng dụng; các lệnh còn lại trong bảng chạy trong thư mục của ứng dụng đó. Với npm, dùng
`npm run <lệnh>`; với Yarn, dùng `yarn <lệnh>`.

## Lệnh

Dùng bản Node.js 24 mới để chạy bộ kiểm thử Jest của backend (`test` và `test:e2e`). Backend chạy
được trên Node.js 22.18 trở lên.

| Ứng dụng | Lệnh | Việc |
|---|---|---|
| Thư mục gốc | `pnpm install` | Cài cả hai ứng dụng (`scripts/install-apps.mjs`) |
| | `pnpm dev` | Chạy cả hai ứng dụng ở chế độ development (`scripts/run-apps.mjs`) |
| | `pnpm build` / `pnpm start` | Build cả hai ứng dụng / chạy cả hai bản build production (`scripts/run-apps.mjs`) |
| | `pnpm plugins:setup` / `pnpm plugin` | Thiết lập plugin mặc định có sẵn / chạy CLI plugin harness |
| | `pnpm test:scripts` | Chạy kiểm thử Node cho script thư mục gốc và `apps/api` |
| | `pnpm test:plugins` | Chạy kiểm thử Node cho harness và CLI của `apps/plugins` |
| Backend | `pnpm dev` / `pnpm start:dev` | Chạy ở chế độ watch (`scripts/run-api.mjs`) |
| | `pnpm start` / `pnpm start:debug` | Chạy một lần / chạy kèm debugger (`scripts/run-api.mjs`) |
| | `pnpm build` / `pnpm start:prod` | Biên dịch ra `dist/` / chạy bản đã biên dịch (`scripts/run-api.mjs`) |
| | `pnpm lint` / `pnpm typecheck` | ESLint (tự sửa) / Kiểm tra kiểu TypeScript không xuất tệp |
| | `pnpm test` / `pnpm test:e2e` | Unit test / e2e test (Jest) |
| Frontend | `pnpm dev` | Chạy dev server Next.js (`scripts/run-next.mjs`) |
| | `pnpm build` / `pnpm start` | Build production (`scripts/run-web-task.mjs`) / chạy bản build (`scripts/run-next.mjs`) |
| | `pnpm lint` | ESLint |
| | `pnpm test` | Chạy kiểm thử đơn vị frontend và script bằng Node.js |
| | `pnpm theme:check` | Kiểm tra độ tương phản WCAG AA của theme |
| | `pnpm i18n:check` | So key của từng ngôn ngữ với ngôn ngữ mặc định (`vi`): thừa key báo lỗi, thiếu key chỉ cảnh báo |

## Cấu trúc thư mục

```
apps/api/          API backend (NestJS 12) + CLI wrapper chạy độc lập (`scripts/run-api.mjs`)
apps/web/          Giao diện web (Next.js 16, React 19, Tailwind CSS v4, shadcn/ui, next-intl) + CLI wrapper chạy độc lập
apps/plugins/      Plugin harness, danh mục, gói plugin tích hợp và CLI
scripts/           Script của repo (giao diện console, cài/chạy từ thư mục gốc, danh sách thư viện bên thứ ba)
package.json       Lệnh ở thư mục gốc: cài, chạy, build, thiết lập plugin và kiểm thử script/plugin
```

Hai ứng dụng là hai dự án pnpm độc lập, mỗi bên có lockfile riêng. `package.json` ở thư mục gốc không có
dependency nào; nó chỉ cài, chạy và build cả hai ứng dụng bằng đúng trình quản lý gói bạn gọi.

## Đóng góp

Rất hoan nghênh đóng góp. Vui lòng đọc [CONTRIBUTING.md](CONTRIBUTING.md) (tiếng Anh) và [Bộ quy tắc ứng xử](CODE_OF_CONDUCT.md).

- Báo lỗi và đề xuất tính năng: [GitHub Issues](https://github.com/LienThuan04/PkgSteward/issues)
- Lỗ hổng bảo mật: **không mở issue công khai**, xem [SECURITY.md](SECURITY.md)

## Giấy phép

Bản quyền (c) 2026 LianHarman (LienThuan04). Phát hành theo [Giấy phép MIT](LICENSE).

## Giấy phép bên thứ ba

PkgSteward sử dụng các gói mã nguồn mở theo giấy phép riêng của từng gói. Bản quyền của các gói này thuộc về
tác giả tương ứng. Xem danh sách đầy đủ cùng phiên bản và giấy phép trong
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Mỗi ứng dụng cũng có tệp `LICENSE` riêng.

## Thương hiệu

PkgSteward là dự án độc lập, không liên kết, không được bảo trợ hay tài trợ bởi npm, Inc. / GitHub, OpenJS
Foundation (Node.js), dự án pnpm hay Yarn, hoặc Vercel (Next.js). Tên sản phẩm chỉ được dùng để mô tả khả năng tương
thích. Frontend không dùng logo hay font thương hiệu của bên thứ ba.
