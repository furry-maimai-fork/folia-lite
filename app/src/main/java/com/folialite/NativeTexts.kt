package com.folialite

import android.content.Context

/**
 * 原生侧直接显示给用户的文案（系统通知渠道/标题/正文、Toast、系统弹窗、原生返回给网页的错误）。
 *
 * 文案集中放在这里，不散落在各个 Service/Activity 里；语言跟随 [Prefs.uiLanguageCode]
 * （也就是应用内「设置 → 语言」的选择，已存在 SharedPreferences 里，重启后仍在）。
 * 网页切换语言时调用 [refreshNativeNotifications]，正在显示的通知会立刻换成新语言。
 * 喵文只覆盖 Lite 的独立文案，这里跟随简体中文，与原版组件在喵文下的做法一致。
 */
object NativeTexts {
    private fun pick(
        zhCN: String,
        zhTW: String,
        en: String,
        id: String,
        vi: String,
        miao: String = zhCN,
    ): String = when (Prefs.uiLanguageCode) {
        "miao" -> miao
        "zh-TW" -> zhTW
        "en" -> en
        "in" -> id
        "vi" -> vi
        else -> zhCN
    }

    // ---- 悬浮窗通知 ----
    fun overlayChannel(): String =
        pick("悬浮窗", "懸浮視窗", "Floating window", "Jendela melayang", "Cửa sổ nổi")

    fun overlayTitle(): String =
        pick("Folia-Lite 悬浮窗", "Folia-Lite 懸浮視窗", "Folia-Lite Floating window", "Folia-Lite Jendela melayang", "Folia-Lite Cửa sổ nổi")

    fun overlayText(): String = pick(
        "只显示可视化舞台，触摸穿透",
        "只顯示視覺化舞台，觸控穿透",
        "Shows only the visual stage; touches pass through",
        "Hanya menampilkan panggung visual; sentuhan tembus",
        "Chỉ hiển thị sân khấu ảo; chạm xuyên qua",
    )

    // ---- 状态栏歌词通知 ----
    fun statusBarChannel(): String =
        pick("状态栏歌词", "狀態欄歌詞", "Status bar lyrics", "Lirik bilah status", "Lời bài hát thanh trạng thái")

    fun statusBarTitle(): String = pick(
        "Folia-Lite 状态栏歌词",
        "Folia-Lite 狀態欄歌詞",
        "Folia-Lite Status bar lyrics",
        "Folia-Lite Lirik bilah status",
        "Folia-Lite Lời bài hát thanh trạng thái",
    )

    fun statusBarText(): String = pick(
        "当前歌词正在显示",
        "目前歌詞正在顯示",
        "Showing the current lyric",
        "Menampilkan lirik saat ini",
        "Đang hiển thị lời bài hát hiện tại",
    )

    // ---- Live Update 歌词通知 ----
    fun liveUpdateChannel(): String = pick(
        "Live Update 歌词",
        "Live Update 歌詞",
        "Live Update lyrics",
        "Lirik Live Update",
        "Lời Live Update",
    )

    fun liveUpdateChannelDesc(): String = pick(
        "在通知栏和锁屏实时显示当前歌词分词",
        "在通知欄和鎖屏即時顯示目前歌詞分詞",
        "Shows the current lyric word in real time on the lock screen and in notifications",
        "Menampilkan kata lirik saat ini secara real time di layar kunci dan notifikasi",
        "Hiển thị từ lời bài hát hiện tại theo thời gian thực trên màn hình khóa và thông báo",
    )

    fun liveUpdateTitle(): String = pick(
        "Folia-Lite 歌词",
        "Folia-Lite 歌詞",
        "Folia-Lite Lyrics",
        "Folia-Lite Lirik",
        "Folia-Lite Lời bài hát",
    )

    fun liveUpdateWaiting(): String = pick(
        "等待播放",
        "等待播放",
        "Waiting for playback",
        "Menunggu pemutaran",
        "Đang chờ phát",
    )

    // ---- 妙控窗通知 ----
    fun remoteChannel(): String =
        pick("妙控窗", "妙控窗", "Magic Window", "Jendela Magic", "Cửa sổ điều khiển")

    fun remoteTitle(): String =
        pick("Folia-Lite 妙控窗", "Folia-Lite 妙控窗", "Folia-Lite Magic Window", "Folia-Lite Jendela Magic", "Folia-Lite Cửa sổ điều khiển")

    fun remoteText(): String = pick(
        "播放控制小窗",
        "播放控制小窗",
        "Small playback control window",
        "Jendela kecil kontrol pemutaran",
        "Cửa sổ nhỏ điều khiển phát",
    )

    fun remoteUnlock(): String =
        pick("解锁妙控窗", "解鎖妙控窗", "Unlock Magic Window", "Buka kunci Jendela Magic", "Mở khóa cửa sổ điều khiển")

    // ---- 按应用显示通知 ----
    fun appFilterChannel(): String =
        pick("按应用显示", "依應用程式顯示", "Per-app display", "Tampilan per aplikasi", "Hiển thị theo ứng dụng")

    fun appFilterTitle(): String = pick(
        "Folia-Lite 按应用显示",
        "Folia-Lite 依應用程式顯示",
        "Folia-Lite Per-app display",
        "Folia-Lite Tampilan per aplikasi",
        "Folia-Lite Hiển thị theo ứng dụng",
    )

    fun appFilterText(): String = pick(
        "正在检测前台应用，命中白名单时显示悬浮窗",
        "正在偵測前景應用程式，命中白名單時顯示懸浮視窗",
        "Watching the foreground app; shows the floating window when it matches the allowlist",
        "Memantau aplikasi latar depan; menampilkan jendela melayang saat cocok dengan daftar izin",
        "Đang theo dõi ứng dụng nền trước; hiện cửa sổ nổi khi trùng danh sách cho phép",
    )

    // ---- 锁屏可视化通知 ----
    fun lockChannel(): String =
        pick("锁屏可视化", "鎖定螢幕視覺化", "Lock screen visualizer", "Visualisasi layar kunci", "Hiển thị hình ảnh màn hình khóa")

    fun lockTitle(): String = pick(
        "Folia-Lite 锁屏可视化",
        "Folia-Lite 鎖定螢幕視覺化",
        "Folia-Lite Lock screen visualizer",
        "Folia-Lite Visualisasi layar kunci",
        "Folia-Lite Hiển thị màn hình khóa",
    )

    fun lockText(): String = pick(
        "锁屏时显示可视化界面",
        "鎖定螢幕時顯示視覺化介面",
        "Shows the visualizer on the lock screen",
        "Menampilkan visualisasi di layar kunci",
        "Hiển thị hình ảnh trực quan trên màn hình khóa",
    )

    fun back(): String = pick("返回", "返回", "Back", "Kembali", "Quay lại")

    fun lockExit(): String = pick("退出", "退出", "Exit", "Keluar", "Thoát")

    fun lockExitDesc(): String =
        pick("退出锁屏", "退出鎖屏", "Exit lock screen", "Keluar dari layar kunci", "Thoát màn hình khóa")

    // ---- 多端同步（被控端）通知 ----
    fun syncChannel(): String = pick(
        "多端同步（被控端）",
        "多端同步（被控端）",
        "Folia Multi-Sync (Host)",
        "Folia Multi-Sync (Host)",
        "Folia Đa Thiết Bị (Máy chủ)",
    )

    fun syncChannelDesc(): String = pick(
        "被控端共享播放状态、歌词与样式时显示",
        "被控端共用播放狀態、歌詞與樣式時顯示",
        "Shows while the host shares playback state, lyrics and styles",
        "Tampil saat host berbagi status pemutaran, lirik, dan gaya",
        "Hiển thị khi máy chủ chia sẻ trạng thái phát, lời bài hát và kiểu",
    )

    fun syncTitle(): String = pick(
        "Folia 多端同步 · 被控端",
        "Folia 多端同步 · 被控端",
        "Folia Multi-Sync · Host",
        "Folia Multi-Sync · Host",
        "Folia Đa Thiết Bị · Máy chủ",
    )

    fun syncText(name: String, port: Int): String = when (Prefs.uiLanguageCode) {
        "zh-TW" -> "$name 正在共用播放與歌詞（連接埠 $port）"
        "en" -> "$name is sharing playback and lyrics (port $port)"
        "in" -> "$name sedang berbagi pemutaran dan lirik (port $port)"
        "vi" -> "$name đang chia sẻ phát lại và lời bài hát (cổng $port)"
        else -> "$name 正在共享播放与歌词（端口 $port）"
    }

    // ---- 系统音频/频谱通知与状态 ----
    fun spectrumChannel(): String =
        pick("系统音频频谱", "系統音訊頻譜", "System audio spectrum", "Spektrum audio sistem", "Quang phổ âm thanh hệ thống")

    fun spectrumTitle(): String =
        pick("Folia-Lite 频谱", "Folia-Lite 頻譜", "Folia-Lite Spectrum", "Folia-Lite Spektrum", "Folia-Lite Quang phổ")

    fun spectrumMicText(): String =
        pick("正在分析麦克风", "正在分析麥克風", "Analyzing microphone", "Menganalisis mikrofon", "Đang phân tích micrô")

    fun spectrumSystemText(): String = pick(
        "正在分析系统音频",
        "正在分析系統音訊",
        "Analyzing system audio",
        "Menganalisis audio sistem",
        "Đang phân tích âm thanh hệ thống",
    )

    fun inputMic(): String = pick("麦克风", "麥克風", "Microphone", "Mikrofon", "Micrô")

    fun inputSystemAudio(): String =
        pick("系统音频", "系統音訊", "System audio", "Audio sistem", "Âm thanh hệ thống")

    fun errNoMicPermission(): String =
        pick("没有麦克风权限", "沒有麥克風權限", "Microphone permission denied", "Izin mikrofon ditolak", "Không có quyền micrô")

    fun errMicServiceStart(detail: String): String = when (Prefs.uiLanguageCode) {
        "zh-TW" -> "麥克風服務啟動失敗：$detail"
        "en" -> "Failed to start the microphone service: $detail"
        "in" -> "Gagal memulai layanan mikrofon: $detail"
        "vi" -> "Không khởi động được dịch vụ micrô: $detail"
        else -> "麦克风服务启动失败：$detail"
    }

    fun errMicStart(): String =
        pick("麦克风启动失败", "麥克風啟動失敗", "Failed to start the microphone", "Gagal memulai mikrofon", "Không khởi động được micrô")

    fun errNoSystemAudioAuth(): String = pick(
        "没有拿到系统音频授权",
        "沒有取得系統音訊授權",
        "System audio permission not granted",
        "Izin audio sistem tidak didapat",
        "Chưa có quyền âm thanh hệ thống",
    )

    fun errSystemAudioServiceStart(detail: String): String = when (Prefs.uiLanguageCode) {
        "zh-TW" -> "系統音訊服務啟動失敗：$detail"
        "en" -> "Failed to start the system audio service: $detail"
        "in" -> "Gagal memulai layanan audio sistem: $detail"
        "vi" -> "Không khởi động được dịch vụ âm thanh hệ thống: $detail"
        else -> "系统音频服务启动失败：$detail"
    }

    fun errNeedAndroid10(): String = pick(
        "系统音频需要 Android 10 及以上",
        "系統音訊需要 Android 10 及以上",
        "System audio requires Android 10 or later",
        "Audio sistem memerlukan Android 10 atau lebih baru",
        "Âm thanh hệ thống cần Android 10 trở lên",
    )

    fun errSystemAudioStart(): String = pick(
        "系统音频启动失败",
        "系統音訊啟動失敗",
        "Failed to start system audio",
        "Gagal memulai audio sistem",
        "Không khởi động được âm thanh hệ thống",
    )

    fun errNoSignal(label: String): String = when (Prefs.uiLanguageCode) {
        "zh-TW" -> "$label 沒有訊號，檢查權限和音源"
        "en" -> "$label has no signal; check permissions and audio source"
        "in" -> "$label tidak ada sinyal; periksa izin dan sumber audio"
        "vi" -> "$label không có tín hiệu; kiểm tra quyền và nguồn phát"
        else -> "$label 没有信号，检查权限和音源"
    }

    fun errAudioAuthCancelled(): String = pick(
        "已取消系统音频授权",
        "已取消系統音訊授權",
        "System audio permission canceled",
        "Izin audio sistem dibatalkan",
        "Đã hủy quyền âm thanh hệ thống",
    )

    fun errNoRecordPermissionSystemAudio(): String = pick(
        "没有录音权限，无法分析系统音频",
        "沒有錄音權限，無法分析系統音訊",
        "No recording permission; cannot analyze system audio",
        "Tidak ada izin rekam; tidak bisa menganalisis audio sistem",
        "Không có quyền ghi âm, không thể phân tích âm thanh hệ thống",
    )

    fun errNoRecordPermission(): String =
        pick("没有录音权限", "沒有錄音權限", "No recording permission", "Tidak ada izin rekam", "Không có quyền ghi âm")

    fun audioFileLabel(): String =
        pick("音频文件", "音訊檔案", "Audio file", "File audio", "Tệp âm thanh")

    // ---- 下载与安装 ----
    fun downloadCancelled(): String =
        pick("已取消下载", "已取消下載", "Download canceled", "Unduhan dibatalkan", "Đã hủy tải xuống")

    fun onlyHttpsDownload(): String = pick(
        "只允许 HTTPS 下载地址",
        "只允許 HTTPS 下載網址",
        "Only HTTPS download URLs are allowed",
        "Hanya URL unduhan HTTPS yang diizinkan",
        "Chỉ cho phép URL tải xuống HTTPS",
    )

    fun downloadFailed(): String =
        pick("下载失败", "下載失敗", "Download failed", "Unduhan gagal", "Tải xuống thất bại")

    fun apkNotFound(): String =
        pick("安装包不存在", "安裝包不存在", "Install package not found", "Paket instalasi tidak ditemukan", "Không tìm thấy gói cài đặt")

    fun allowUnknownApps(): String = pick(
        "请允许 Folia Lite 安装未知应用",
        "請允許 Folia Lite 安裝未知應用程式",
        "Allow Folia Lite to install unknown apps",
        "Izinkan Folia Lite memasang aplikasi tak dikenal",
        "Hãy cho phép Folia Lite cài đặt ứng dụng không rõ nguồn gốc",
    )

    fun cannotOpenInstaller(): String = pick(
        "无法打开安装程序",
        "無法開啟安裝程式",
        "Cannot open the installer",
        "Tidak dapat membuka pemasang",
        "Không thể mở trình cài đặt",
    )

    // ---- 选择器 / 弹窗按钮 ----
    fun notSelectedZip(): String = pick("未选择 zip", "未選擇 zip", "No zip selected", "Tidak ada zip yang dipilih", "Chưa chọn tệp zip")

    fun notSelectedVideo(): String =
        pick("未选择视频", "未選擇影片", "No video selected", "Tidak ada video dipilih", "Chưa chọn video")

    fun notSelectedFont(): String =
        pick("未选择字体", "未選擇字型", "No font selected", "Tidak ada font dipilih", "Chưa chọn phông chữ")

    fun notSelectedImage(): String =
        pick("未选择图片", "未選擇圖片", "No image selected", "Tidak ada gambar dipilih", "Chưa chọn hình ảnh")

    fun ok(): String = pick("确定", "確定", "OK", "OK", "OK")

    fun cancel(): String = pick("取消", "取消", "Cancel", "Batal", "Hủy")

    fun noGalleries(): String =
        pick("没有可用的相册", "沒有可用的相簿", "No gallery available", "Tidak ada galeri tersedia", "Không có thư viện ảnh khả dụng")

    fun noFileManager(): String = pick(
        "没有可用的文件管理器",
        "沒有可用的檔案管理器",
        "No file manager available",
        "Tidak ada pengelola berkas tersedia",
        "Không có trình quản lý tệp khả dụng",
    )

    fun cannotOpenFontPicker(): String = pick(
        "无法打开字体选择器",
        "無法開啟字型選擇器",
        "Cannot open the font picker",
        "Tidak dapat membuka pemilih font",
        "Không thể mở trình chọn phông chữ",
    )

    fun cannotOpenImagePicker(): String = pick(
        "无法打开图片选择器",
        "無法開啟圖片選擇器",
        "Cannot open the image picker",
        "Tidak dapat membuka pemilih gambar",
        "Không thể mở trình chọn hình ảnh",
    )

    fun cannotOpenVideoPicker(): String = pick(
        "无法打开视频选择器",
        "無法開啟影片選擇器",
        "Cannot open the video picker",
        "Tidak dapat membuka pemilih video",
        "Không thể mở trình chọn video",
    )

    fun cannotOpenZipPicker(): String = pick(
        "无法打开 zip 选择器",
        "無法開啟 zip 選擇器",
        "Cannot open the zip picker",
        "Tidak dapat membuka pemilih zip",
        "Không thể mở trình chọn zip",
    )

    fun qrNotRecognized(): String = pick(
        "这张图里没认出配对二维码",
        "這張圖裡沒認出配對 QR 碼",
        "No pairing QR code found in this image",
        "Tidak ada kode QR pairing di gambar ini",
        "Không nhận ra mã QR ghép nối trong ảnh này",
    )

    // ---- 封面 / 图标 / 队列 / 市场 ----
    fun noCover(): String = pick(
        "当前歌曲没有可用封面",
        "目前歌曲沒有可用的封面",
        "No cover available for the current song",
        "Tidak ada sampul untuk lagu saat ini",
        "Bài hát hiện tại không có ảnh bìa",
    )

    fun noThisIcon(): String = pick("没有这个图标", "沒有這個圖示", "No such icon", "Ikon tidak ada", "Không có biểu tượng này")

    fun switchIconFailed(): String =
        pick("切换图标失败", "切換圖示失敗", "Failed to switch icon", "Gagal mengganti ikon", "Đổi biểu tượng thất bại")

    fun imageUnreadable(): String =
        pick("图片无法读取", "圖片無法讀取", "Cannot read the image", "Gambar tidak dapat dibaca", "Không đọc được hình ảnh")

    fun setImageFailed(): String =
        pick("设置图片失败", "設定圖片失敗", "Failed to set image", "Gagal mengatur gambar", "Đặt hình ảnh thất bại")

    fun setCoverFailed(): String =
        pick("设置封面失败", "設定封面失敗", "Failed to set cover", "Gagal mengatur sampul", "Đặt ảnh bìa thất bại")

    fun shortcutMaybeNotRefreshed(): String = pick(
        "桌面快捷方式已更新，但桌面可能还没刷新",
        "桌面捷徑已更新，但桌面可能還沒重新整理",
        "Home screen shortcut updated, but the launcher may not have refreshed yet",
        "Pintasan beranda diperbarui, tetapi peluncur mungkin belum menyegarkan",
        "Đã cập nhật lối tắt màn hình chính, nhưng trình khởi chạy có thể chưa làm mới",
    )

    fun shortcutUnsupported(): String = pick(
        "当前桌面不支持添加快捷方式",
        "目前桌面不支援新增捷徑",
        "This launcher does not support adding shortcuts",
        "Peluncur ini tidak mendukung penambahan pintasan",
        "Trình khởi chạy này không hỗ trợ thêm lối tắt",
    )

    fun errNoQueueOnHost(): String =
        pick("被控端上没有这条队列", "被控端上沒有這條佇列", "The host has no such queue", "Host tidak memiliki antrean itu", "Máy chủ không có hàng đợi này")

    fun errFoliaCannotJump(): String =
        pick("Folia 无法跳转", "Folia 無法跳轉", "Folia cannot jump", "Folia tidak dapat melompat", "Folia không thể chuyển đến")

    fun errHostCannotShuffle(): String = pick(
        "被控端没能打乱队列",
        "被控端沒能打亂佇列",
        "The host could not shuffle the queue",
        "Host tidak dapat mengacak antrean",
        "Máy chủ không thể xáo trộn hàng đợi",
    )

    fun errNeedFoliaRemote(): String = pick(
        "需要先打开「Folia 专属遥控器」",
        "需要先開啟「Folia 專屬遙控器」",
        "Open the Folia dedicated remote first",
        "Buka remot khusus Folia terlebih dahulu",
        "Hãy mở điều khiển từ xa Folia trước",
    )

    fun errFoliaCannotShuffle(): String = pick(
        "Folia 没能打乱队列",
        "Folia 沒能打亂佇列",
        "Folia could not shuffle the queue",
        "Folia tidak dapat mengacak antrean",
        "Folia không thể xáo trộn hàng đợi",
    )

    fun marketReadFailed(): String =
        pick("市场读取失败", "市場讀取失敗", "Failed to read the market", "Gagal membaca pasar", "Không đọc được chợ")

    fun marketLoading(): String = pick(
        "市场正在加载，请稍后重试",
        "市場正在載入，請稍後重試",
        "The market is loading, try again later",
        "Pasar sedang dimuat, coba lagi nanti",
        "Chợ đang tải, hãy thử lại sau",
    )

    fun downloadFailedHttp(code: Int): String = when (Prefs.uiLanguageCode) {
        "zh-TW" -> "下載失敗：HTTP $code"
        "en" -> "Download failed: HTTP $code"
        "in" -> "Unduhan gagal: HTTP $code"
        "vi" -> "Tải xuống thất bại: HTTP $code"
        else -> "下载失败：HTTP $code"
    }

    fun modTooLarge(): String =
        pick("模组包过大", "模組包過大", "Mod package is too large", "Paket mod terlalu besar", "Gói mod quá lớn")

    fun shaFailed(): String =
        pick("SHA-256 校验失败", "SHA-256 驗證失敗", "SHA-256 verification failed", "Verifikasi SHA-256 gagal", "Xác minh SHA-256 thất bại")

    fun downloadUrlOutsideMarket(): String = pick(
        "下载地址不在市场域名内",
        "下載網址不在市場網域內",
        "Download URL is outside the market domain",
        "URL unduhan di luar domain pasar",
        "URL tải xuống nằm ngoài tên miền chợ",
    )

    fun marketChecksumInvalid(): String = pick(
        "市场校验值无效",
        "市場校驗值無效",
        "Invalid market checksum",
        "Nilai checksum pasar tidak valid",
        "Giá trị kiểm tra của chợ không hợp lệ",
    )

    fun installFailed(): String =
        pick("安装失败", "安裝失敗", "Installation failed", "Pemasangan gagal", "Cài đặt thất bại")

    fun importFailed(): String =
        pick("导入失败", "匯入失敗", "Import failed", "Impor gagal", "Nhập thất bại")

    fun modZipUnreadable(): String =
        pick("无法读取 zip", "無法讀取 zip", "Cannot read the zip", "Tidak dapat membaca zip", "Không đọc được tệp zip")

    fun modManifestMissing(): String =
        pick("mod.json 不存在", "mod.json 不存在", "mod.json not found", "mod.json tidak ditemukan", "Không tìm thấy mod.json")

    fun modMissingId(): String =
        pick("mod.json 缺少 id", "mod.json 缺少 id", "mod.json has no id", "mod.json tidak punya id", "mod.json thiếu id")

    fun modExtractFailed(): String =
        pick("解压失败", "解壓失敗", "Extraction failed", "Gagal mengekstrak", "Giải nén thất bại")

    /** 把 ModStore 内部用于判定的中文错误换成当前语言；未知错误原样返回。 */
    fun modImportError(message: String): String = when (message) {
        "无法读取 zip" -> modZipUnreadable()
        "mod.json 不存在" -> modManifestMissing()
        "mod.json 缺少 id" -> modMissingId()
        "解压失败" -> modExtractFailed()
        else -> message
    }

    // ---- 字体 / 视频 / AI / 更新检查 ----
    fun fontTooLarge(): String = pick(
        "字体超过 20 MB 限制",
        "字型超過 20 MB 限制",
        "Font exceeds the 20 MB limit",
        "Font melebihi batas 20 MB",
        "Phông chữ vượt quá giới hạn 20 MB",
    )

    fun fontUnreadable(): String =
        pick("无法读取字体文件", "無法讀取字型檔案", "Cannot read the font file", "Tidak dapat membaca file font", "Không đọc được tệp phông chữ")

    fun fontImportFailed(): String =
        pick("字体导入失败", "字型匯入失敗", "Font import failed", "Gagal mengimpor font", "Nhập phông chữ thất bại")

    fun onlyVideoFiles(): String =
        pick("只支持视频文件", "只支援影片檔案", "Only video files are supported", "Hanya file video yang didukung", "Chỉ hỗ trợ tệp video")

    fun videoTooLarge(label: String): String = when (Prefs.uiLanguageCode) {
        "zh-TW" -> "影片超過 $label 限制"
        "en" -> "Video exceeds the $label limit"
        "in" -> "Video melebihi batas $label"
        "vi" -> "Video vượt quá giới hạn $label"
        else -> "视频超过 $label 限制"
    }

    fun videoUnreadable(): String =
        pick("无法读取视频文件", "無法讀取影片檔案", "Cannot read the video file", "Tidak dapat membaca file video", "Không đọc được tệp video")

    fun videoImportFailed(): String =
        pick("视频导入失败", "影片匯入失敗", "Video import failed", "Gagal mengimpor video", "Nhập video thất bại")

    fun aiNoApiKey(): String = pick(
        "请先在 AI 设置里填写 API Key",
        "請先在 AI 設定裡填寫 API Key",
        "Enter an API Key in AI settings first",
        "Isi API Key di pengaturan AI terlebih dahulu",
        "Hãy nhập API Key trong cài đặt AI trước",
    )

    fun aiRequestFailed(): String =
        pick("AI 请求失败", "AI 請求失敗", "AI request failed", "Permintaan AI gagal", "Yêu cầu AI thất bại")

    fun aiEmptyResponse(finish: String): String = when (Prefs.uiLanguageCode) {
        "zh-TW" -> "AI 回傳為空（$finish）"
        "en" -> "AI returned an empty response ($finish)"
        "in" -> "Respons AI kosong ($finish)"
        "vi" -> "AI trả về nội dung rỗng ($finish)"
        else -> "AI 返回为空（$finish）"
    }

    fun checkFailed(): String =
        pick("检查失败", "檢查失敗", "Check failed", "Pemeriksaan gagal", "Kiểm tra thất bại")

    // ---- 队列 / 节拍 / Folia 联动状态（Settings、队列页直接显示） ----
    fun queueSwitching(): String =
        pick("正在切换", "正在切換", "Switching", "Sedang beralih", "Đang chuyển")

    fun queueTargetMissing(): String = pick(
        "目标不在队列里",
        "目標不在佇列裡",
        "Target is not in the queue",
        "Target tidak ada di antrean",
        "Mục tiêu không có trong hàng đợi",
    )

    fun queueCurrentMissing(): String = pick(
        "当前歌不在队列里",
        "目前歌曲不在佇列裡",
        "Current song is not in the queue",
        "Lagu saat ini tidak ada di antrean",
        "Bài hiện tại không có trong hàng đợi",
    )

    fun queueAlignFailed(): String = pick(
        "切换失败，已按实际播放位置对齐",
        "切換失敗，已依實際播放位置對齊",
        "Switch failed; aligned with the actual playback position",
        "Gagal beralih; disesuaikan dengan posisi pemutaran sebenarnya",
        "Chuyển bài thất bại; đã căn theo vị trí phát thực tế",
    )

    fun beatDisabled(): String = pick(
        "智能动感已关闭",
        "智慧動感已關閉",
        "Smart beat is off",
        "Smart beat nonaktif",
        "Smart beat đã tắt",
    )

    fun beatNoSong(): String =
        pick("没有在播放的歌曲", "沒有在播放的歌曲", "No song is playing", "Tidak ada lagu yang diputar", "Không có bài hát đang phát")

    fun beatFoliaNoAnalysis(): String = pick(
        "Folia 没有给出这首歌的分析（检查联动或签名）",
        "Folia 沒有給出這首歌的分析（檢查聯動或簽名）",
        "Folia has no analysis for this song (check link or signature)",
        "Folia tidak memberi analisis untuk lagu ini (periksa tautan atau tanda tangan)",
        "Folia không cung cấp phân tích cho bài này (kiểm tra liên kết hoặc chữ ký)",
    )

    fun beatFoliaNoBeats(): String = pick(
        "Folia 有这首歌的档案，但还没跑出拍点",
        "Folia 有這首歌的檔案，但還沒跑出拍點",
        "Folia has this song, but no beats yet",
        "Folia punya lagu ini, tetapi belum menghasilkan ketukan",
        "Folia có bài này nhưng chưa tạo nhịp",
    )

    fun beatFoliaTooFewBeats(): String = pick(
        "Folia 的拍点不足两拍，也没有鼓点",
        "Folia 的拍點不足兩拍，也沒有鼓點",
        "Folia has fewer than two beats and no drum hits",
        "Folia punya kurang dari dua ketukan dan tanpa pukulan drum",
        "Folia có ít hơn hai nhịp và không có tiếng trống",
    )

    fun foliaNotInstalled(): String =
        pick("未安装 Folia", "未安裝 Folia", "Folia is not installed", "Folia tidak terpasang", "Chưa cài Folia")

    fun foliaOff(): String = pick("已关闭", "已關閉", "Off", "Nonaktif", "Đã tắt")

    fun foliaLinkOff(): String =
        pick("Folia 未开启联动", "Folia 未開啟聯動", "Folia link is off", "Tautan Folia tidak aktif", "Folia chưa bật liên kết")

    fun foliaSignatureMismatch(): String = pick(
        "签名不一致，无法读取",
        "簽名不一致，無法讀取",
        "Signature mismatch; cannot read",
        "Tanda tangan tidak cocok; tidak bisa membaca",
        "Chữ ký không khớp; không thể đọc",
    )

    fun foliaDedicatedRemote(): String =
        pick("专属遥控器", "專屬遙控器", "Dedicated remote", "Remot khusus", "Điều khiển từ xa riêng")

    fun foliaNoReadPermission(): String =
        pick("无读取权限", "無讀取權限", "No read permission", "Tidak ada izin baca", "Không có quyền đọc")

    // ---- 悬浮窗没显示时的检查提示（原生 Toast） ----
    fun overlayWhyDisabled(): String =
        pick("悬浮窗开关是关的", "懸浮視窗開關是關的", "The floating window switch is off", "Sakelar jendela melayang mati", "Công tắc cửa sổ nổi đang tắt")

    fun overlayWhyPermission(): String = pick(
        "缺少「显示在其他应用上层」权限",
        "缺少「顯示在其他應用程式上層」權限",
        "Missing \"Display over other apps\" permission",
        "Izin \"Tampilkan di atas aplikasi lain\" tidak ada",
        "Thiếu quyền \"Hiển thị trên ứng dụng khác\"",
    )

    fun overlayWhyNotRunning(): String = pick(
        "悬浮窗服务没起来",
        "懸浮視窗服務沒起來",
        "Floating window service is not running",
        "Layanan jendela melayang tidak berjalan",
        "Dịch vụ cửa sổ nổi chưa chạy",
    )

    fun overlayWhyVisible(): String =
        pick("正在显示", "正在顯示", "Showing", "Sedang ditampilkan", "Đang hiển thị")

    fun overlayWhyAppForeground(): String = pick(
        "Folia 在前台时悬浮窗会隐藏",
        "Folia 在前台時懸浮視窗會隱藏",
        "The floating window hides while Folia is in the foreground",
        "Jendela melayang tersembunyi saat Folia di latar depan",
        "Cửa sổ nổi ẩn khi Folia ở nền trước",
    )

    fun overlayWhyNoTrack(): String = pick(
        "没有接上正在播放的歌",
        "沒有接上正在播放的歌",
        "No playing song detected",
        "Tidak ada lagu yang sedang diputar",
        "Chưa kết nối bài hát đang phát",
    )

    fun overlayWhyPaused(): String =
        pick("播放已暂停", "播放已暫停", "Playback is paused", "Pemutaran dijeda", "Đang tạm dừng phát")

    fun overlayWhyMatching(): String =
        pick("正在匹配歌词", "正在比對歌詞", "Matching lyrics", "Mencocokkan lirik", "Đang ghép lời bài hát")

    fun overlayWhyNoLyrics(): String =
        pick("这首歌还没有歌词", "這首歌還沒有歌詞", "No lyrics for this song yet", "Belum ada lirik untuk lagu ini", "Bài này chưa có lời")

    fun overlayWhyDesktopOnly(): String = pick(
        "只在桌面显示，切回桌面才出现",
        "只在桌面顯示，切回桌面才出現",
        "Shown on the home screen only; switch back to it",
        "Hanya tampil di beranda; kembali ke beranda",
        "Chỉ hiển thị trên màn hình chính; hãy quay lại đó",
    )

    fun overlayWhyReady(): String = pick(
        "条件都满足，稍等一下会淡入",
        "條件都滿足，稍等一下會淡入",
        "All conditions met; it will fade in shortly",
        "Semua syarat terpenuhi; akan muncul sebentar lagi",
        "Đủ điều kiện, sẽ hiện ra ngay",
    )

    /** 语言切换后刷新正在显示的原生通知（渠道名、标题、正文一起换）。 */
    fun refreshNativeNotifications(context: Context) {
        runCatching { com.folialite.overlay.OverlayService.refreshNotification() }
        runCatching { com.folialite.statusbar.StatusBarLyricsService.refreshNotification() }
        runCatching { com.folialite.liveupdate.LiveUpdateLyricsService.refreshNotification() }
        runCatching { com.folialite.remote.RemoteWindowService.refreshNotification() }
        runCatching { com.folialite.overlay.AppFilterWatchService.refreshNotification() }
        runCatching { com.folialite.lan.SyncHostService.refreshNotification(context.applicationContext) }
        runCatching { com.folialite.LockScreenService.refreshNotification() }
        runCatching { com.folialite.audio.SystemAudioService.refreshNotification() }
    }
}
