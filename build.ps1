<#
.SYNOPSIS
    Folia-Lite 本地编译脚本（Windows / PowerShell）。

.DESCRIPTION
    自动定位 JDK 和 Android SDK，准备只读上游的前端依赖，构建 WebUI，
    编译 arm64-v8a Release APK，并把本次产物和 SHA-256 收集到 build\dist\Folia-Lite-<版本>\。

    默认编译标准版（android-36，系统 WebView），仅生成 arm64-v8a（不生成 x86_64）。
    Gecko 版内核很大，按需选择。
    不指定 -Version 时，使用 app/build.gradle.kts 里的默认版本号。

.PARAMETER Variant
    Standard（默认）：标准版，系统 WebView。
    Gecko：GeckoView 内核版。
    Both：依次构建上面两个版本。

.PARAMETER Version
    可选，覆盖版本号，格式 major.minor.patch，例如 3.0.3。

.PARAMETER SkipWeb
    跳过 WebUI 重建，复用 app/src/main/assets/webui 中已有的产物。
    只在前端确实没有改动时使用。

.PARAMETER Clean
    先执行 Gradle clean，再完整编译。

.PARAMETER NoInstall
    上游 node_modules 缺失时不自动执行 npm ci，直接报错退出。

.PARAMETER JavaHome
    可选，显式指定 JDK 17+ 的根目录。默认使用 JAVA_HOME，否则自动探测。

.PARAMETER MajorPath
    可选，显式指定 chthollyphile/folia-major 的本地路径。
    默认读取 FOLIA_MAJOR_PATH，否则使用与 Folia-Lite 同级的 folia-major。

.EXAMPLE
    .\build.ps1
    编译标准版，产物收集到 build\dist\Folia-Lite-<版本>\。

.EXAMPLE
    .\build.ps1 -Variant Both
    同时编译标准版和 Gecko 版。

.EXAMPLE
    .\build.ps1 -Variant Gecko -Version 3.0.3 -Clean
    清理后按指定版本编译 Gecko 版。
#>
[CmdletBinding()]
param(
    [ValidateSet('Standard', 'Gecko', 'Both')]
    [string]$Variant = 'Standard',

    [string]$Version = '',

    [switch]$SkipWeb,

    [switch]$Clean,

    [switch]$NoInstall,

    [string]$JavaHome = '',

    [string]$MajorPath = ''
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$script:Root = $PSScriptRoot
$script:InvocationDirectory = (Get-Location).Path
$script:StartedAt = Get-Date

function Write-Step {
    param([Parameter(Mandatory = $true)][string]$Message)
    Write-Host ''
    Write-Host "==> $Message" -ForegroundColor Cyan
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)][string]$Label,
        [Parameter(Mandatory = $true)][string]$FilePath,
        [string[]]$Arguments = @(),
        [string]$WorkingDirectory = ''
    )

    Write-Step $Label
    if ($WorkingDirectory) {
        Push-Location -LiteralPath $WorkingDirectory
    }
    try {
        # Windows PowerShell 5.1 会把原生命令写到 stderr 的普通进度信息当成终止错误。
        $previousErrorAction = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            & $FilePath @Arguments
            $exitCode = $LASTEXITCODE
        }
        finally {
            $ErrorActionPreference = $previousErrorAction
        }
    }
    finally {
        if ($WorkingDirectory) {
            Pop-Location
        }
    }

    if ($exitCode -ne 0) {
        throw "$Label 失败（退出码 $exitCode）。请查看上方最后一段输出。"
    }
}

function Resolve-InputPath {
    param(
        [Parameter(Mandatory = $true)][string]$Path,
        [Parameter(Mandatory = $true)][string]$BaseDirectory
    )

    $expanded = [Environment]::ExpandEnvironmentVariables($Path.Trim().Trim('"'))
    if ([IO.Path]::IsPathRooted($expanded)) {
        return [IO.Path]::GetFullPath($expanded)
    }
    return [IO.Path]::GetFullPath((Join-Path $BaseDirectory $expanded))
}

function Find-CommandPath {
    param([Parameter(Mandatory = $true)][string[]]$Names)

    foreach ($name in $Names) {
        $command = Get-Command -Name $name -CommandType Application -ErrorAction SilentlyContinue |
            Select-Object -First 1
        if ($null -ne $command) {
            return $command.Source
        }
    }
    return $null
}

function ConvertTo-JavaMajor {
    param([AllowNull()][string]$VersionText)

    if ([string]::IsNullOrWhiteSpace($VersionText)) {
        return $null
    }
    if ($VersionText -match '^1\.(\d+)') {
        return [int]$Matches[1]
    }
    if ($VersionText -match '^v?(\d+)') {
        return [int]$Matches[1]
    }
    return $null
}

function Get-JavaHomeMajor {
    param([Parameter(Mandatory = $true)][string]$HomePath)

    $javaExe = Join-Path $HomePath 'bin\java.exe'
    if (-not (Test-Path -LiteralPath $javaExe -PathType Leaf)) {
        return $null
    }

    $releaseFile = Join-Path $HomePath 'release'
    if (Test-Path -LiteralPath $releaseFile -PathType Leaf) {
        $match = [regex]::Match(
            [IO.File]::ReadAllText($releaseFile),
            'JAVA_VERSION="([^"]+)"'
        )
        if ($match.Success) {
            return ConvertTo-JavaMajor $match.Groups[1].Value
        }
    }

    $oldPreference = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $versionLines = & $javaExe -version 2>&1
    }
    finally {
        $ErrorActionPreference = $oldPreference
    }
    foreach ($line in @($versionLines)) {
        $match = [regex]::Match("$line", 'version "([^"]+)"')
        if ($match.Success) {
            return ConvertTo-JavaMajor $match.Groups[1].Value
        }
    }
    return $null
}

function Resolve-Java {
    if ($JavaHome) {
        $homePath = Resolve-InputPath -Path $JavaHome -BaseDirectory $script:InvocationDirectory
        $major = Get-JavaHomeMajor -HomePath $homePath
        if ($null -eq $major -or $major -lt 17) {
            throw "-JavaHome 指向的目录不是可用的 JDK 17+：$homePath"
        }
        return [pscustomobject]@{ Home = $homePath; Major = $major; FromPath = $false }
    }

    if ($env:JAVA_HOME) {
        $envHome = $env:JAVA_HOME.Trim().Trim('"')
        $major = Get-JavaHomeMajor -HomePath $envHome
        if ($null -ne $major -and $major -ge 17) {
            return [pscustomobject]@{
                Home = [IO.Path]::GetFullPath($envHome)
                Major = $major
                FromPath = $false
            }
        }
        Write-Warning "环境变量 JAVA_HOME 不是可用的 JDK 17+，改为自动探测：$envHome"
    }

    $roots = @()
    if ($env:ProgramFiles) {
        $roots += @(
            (Join-Path $env:ProgramFiles 'Java'),
            (Join-Path $env:ProgramFiles 'Eclipse Adoptium'),
            (Join-Path $env:ProgramFiles 'Microsoft'),
            (Join-Path $env:ProgramFiles 'Android\Android Studio\jbr')
        )
    }
    if (${env:ProgramFiles(x86)}) {
        $roots += @(
            (Join-Path ${env:ProgramFiles(x86)} 'Java'),
            (Join-Path ${env:ProgramFiles(x86)} 'Eclipse Adoptium')
        )
    }
    if ($env:LOCALAPPDATA) {
        $roots += @(
            (Join-Path $env:LOCALAPPDATA 'Programs\Eclipse Adoptium'),
            (Join-Path $env:LOCALAPPDATA 'Programs\Microsoft')
        )
    }
    if ($env:USERPROFILE) {
        $roots += Join-Path $env:USERPROFILE '.jdks'
    }

    $candidates = @()
    $seen = @{}
    foreach ($root in $roots) {
        if (-not (Test-Path -LiteralPath $root -PathType Container)) {
            continue
        }
        foreach ($dir in @(Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue)) {
            $fullName = $dir.FullName
            if ($seen.ContainsKey($fullName)) {
                continue
            }
            $seen[$fullName] = $true
            $major = Get-JavaHomeMajor -HomePath $fullName
            if ($null -ne $major -and $major -ge 17) {
                $candidates += [pscustomobject]@{ Home = $fullName; Major = [int]$major; FromPath = $false }
            }
        }
    }

    if ($candidates.Count -gt 0) {
        # 项目文档要求 JDK 17；也接受本机已有的更高版本 JDK。
        return $candidates |
            Sort-Object @{ Expression = { if ($_.Major -eq 17) { 0 } else { 1 } } }, Major, Home |
            Select-Object -First 1
    }

    $javaOnPath = Find-CommandPath @('java.exe')
    if ($javaOnPath) {
        $oldPreference = $ErrorActionPreference
        $ErrorActionPreference = 'Continue'
        try {
            $versionLines = & $javaOnPath -version 2>&1
        }
        finally {
            $ErrorActionPreference = $oldPreference
        }
        foreach ($line in @($versionLines)) {
            $match = [regex]::Match("$line", 'version "([^"]+)"')
            if ($match.Success) {
                $major = ConvertTo-JavaMajor $match.Groups[1].Value
                if ($null -ne $major -and $major -ge 17) {
                    return [pscustomobject]@{ Home = $null; Major = $major; FromPath = $true }
                }
            }
        }
    }

    throw '没有找到 JDK 17+。请安装 JDK 17，或用 -JavaHome 指定 JDK 根目录。'
}

function Get-NodeInfo {
    $nodePath = Find-CommandPath @('node.exe')
    if (-not $nodePath) {
        throw '没有找到 Node.js。请安装 Node.js 24+ 并加入 PATH。'
    }

    $versionText = (& $nodePath --version | Select-Object -First 1).ToString().Trim()
    $major = ConvertTo-JavaMajor $versionText
    if ($null -eq $major -or $major -lt 24) {
        throw "需要 Node.js 24+，当前是 $versionText（$nodePath）。"
    }
    return [pscustomobject]@{ Path = $nodePath; Version = $versionText; Major = $major }
}

function Read-PropertiesFile {
    param([Parameter(Mandatory = $true)][string]$Path)

    $result = @{}
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return $result
    }
    foreach ($line in [IO.File]::ReadAllLines($Path, [Text.Encoding]::UTF8)) {
        $trimmed = $line.Trim()
        if (-not $trimmed -or $trimmed.StartsWith('#') -or $trimmed.StartsWith('!')) {
            continue
        }
        $match = [regex]::Match($trimmed, '^([^=:\s]+)\s*[=:]\s*(.*)$')
        if ($match.Success) {
            $result[$match.Groups[1].Value] = $match.Groups[2].Value.Trim()
        }
    }
    return $result
}

function Resolve-AndroidSdk {
    param([Parameter(Mandatory = $true)][hashtable]$LocalProperties)

    $sdkDir = $null
    if ($LocalProperties.ContainsKey('sdk.dir')) {
        $raw = $LocalProperties['sdk.dir']
        # Java .properties 里盘符常写作 D\:/Android/sdk。
        $raw = $raw -replace '\\([:\\])', '$1'
        $sdkDir = [IO.Path]::GetFullPath($raw)
        if (-not (Test-Path -LiteralPath $sdkDir -PathType Container)) {
            throw "local.properties 的 sdk.dir 不存在：$sdkDir"
        }
    }
    elseif ($env:ANDROID_HOME -and (Test-Path -LiteralPath $env:ANDROID_HOME -PathType Container)) {
        $sdkDir = [IO.Path]::GetFullPath($env:ANDROID_HOME)
    }
    elseif ($env:ANDROID_SDK_ROOT -and (Test-Path -LiteralPath $env:ANDROID_SDK_ROOT -PathType Container)) {
        $sdkDir = [IO.Path]::GetFullPath($env:ANDROID_SDK_ROOT)
    }
    else {
        throw '没有找到 Android SDK。请在 local.properties 写入 sdk.dir=...，或设置 ANDROID_HOME。'
    }

    $platformJar = Join-Path $sdkDir 'platforms\android-36\android.jar'
    if (-not (Test-Path -LiteralPath $platformJar -PathType Leaf)) {
        throw "Android SDK 缺少 platforms;android-36（$sdkDir）。请先用 sdkmanager 安装。"
    }
    $buildToolsRoot = Join-Path $sdkDir 'build-tools'
    $buildTools = @()
    if (Test-Path -LiteralPath $buildToolsRoot -PathType Container) {
        $buildTools = @(Get-ChildItem -LiteralPath $buildToolsRoot -Directory -ErrorAction SilentlyContinue |
            Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'aapt2.exe') -PathType Leaf })
    }
    if ($buildTools.Count -eq 0) {
        throw "Android SDK 缺少可用的 build-tools（$buildToolsRoot）。请安装 build-tools;36.0.0。"
    }
    return $sdkDir
}

function Resolve-UpstreamPath {
    if ($MajorPath) {
        return Resolve-InputPath -Path $MajorPath -BaseDirectory $script:InvocationDirectory
    }
    if ($env:FOLIA_MAJOR_PATH) {
        return Resolve-InputPath -Path $env:FOLIA_MAJOR_PATH -BaseDirectory $script:InvocationDirectory
    }
    return [IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $script:Root) 'folia-major'))
}

function Connect-WebDependencies {
    param(
        [Parameter(Mandatory = $true)][string]$WebDirectory,
        [Parameter(Mandatory = $true)][string]$UpstreamNodeModules
    )

    $linkPath = Join-Path $WebDirectory 'node_modules'
    $item = Get-Item -LiteralPath $linkPath -Force -ErrorAction SilentlyContinue
    if ($null -ne $item) {
        $isLink = ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0
        if ($isLink) {
            # 只删除 junction / 目录符号链接本身，不递归、不触碰它的目标。
            [IO.Directory]::Delete($linkPath, $false)
        }
        elseif ($item.PSIsContainer -and
            (Test-Path -LiteralPath (Join-Path $linkPath 'vite\package.json') -PathType Leaf)) {
            Write-Host "    使用现有的 web\node_modules（普通目录）。"
            return
        }
        else {
            throw "web\node_modules 是普通目录但缺少 vite。请先删除这个目录，再重新运行脚本。"
        }
    }

    New-Item -ItemType Junction -Path $linkPath -Target $UpstreamNodeModules | Out-Null
    if (-not (Test-Path -LiteralPath (Join-Path $linkPath 'vite\package.json') -PathType Leaf)) {
        throw '已创建 web\node_modules 链接，但仍无法找到 vite。'
    }
    Write-Host "    已把 web\node_modules 指向 $UpstreamNodeModules"
}

function Get-DefaultVersion {
    $buildScript = Join-Path $script:Root 'app\build.gradle.kts'
    if (-not (Test-Path -LiteralPath $buildScript -PathType Leaf)) {
        throw "找不到 $buildScript，请用 -Version 显式指定版本号。"
    }
    $text = [IO.File]::ReadAllText($buildScript, [Text.Encoding]::UTF8)
    $match = [regex]::Match(
        $text,
        'val\s+appVersionName\s*=\s*providers\.gradleProperty\("versionName"\)\.orNull\s*\?:\s*"([^"]+)"'
    )
    if (-not $match.Success) {
        throw '无法从 app/build.gradle.kts 读取默认版本号，请用 -Version major.minor.patch 显式指定。'
    }
    return $match.Groups[1].Value
}

try {
    if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
        throw '此脚本面向 Windows；其他系统请直接运行 gradlew 对应任务。'
    }
    if (-not (Test-Path -LiteralPath (Join-Path $script:Root 'gradlew.bat') -PathType Leaf)) {
        throw "脚本必须放在 Folia-Lite 仓库根目录：$script:Root"
    }

    if (-not $Version) {
        $Version = Get-DefaultVersion
    }
    if ($Version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$') {
        throw "-Version 必须是三段数字 major.minor.patch，例如 3.0.3；收到：$Version"
    }

    $variantTable = @{
        release = @{
            GradleVariant = 'release'
            Task = ':app:assembleRelease'
            Label = 'standard'
            Title = '标准版（系统 WebView）'
        }
        gecko = @{
            GradleVariant = 'geckoRelease'
            Task = ':app:assembleGeckoRelease'
            Label = 'gecko'
            Title = 'Gecko 版（内置 GeckoView）'
        }
    }
    $selectedVariants = switch ($Variant) {
        'Standard' { @($variantTable.release) }
        'Gecko' { @($variantTable.gecko) }
        'Both' { @($variantTable.release, $variantTable.gecko) }
    }

    Write-Host 'Folia-Lite 本地编译' -ForegroundColor Green
    Write-Host "    仓库: $script:Root"
    Write-Host "    版本: $Version"
    Write-Host "    目标: $(($selectedVariants | ForEach-Object { $_.Title }) -join ' + ')"

    # --- JDK ---------------------------------------------------------------
    Write-Step '检查 JDK'
    $jdk = Resolve-Java
    if ($jdk.Home) {
        $env:JAVA_HOME = $jdk.Home
        $javaBin = Join-Path $jdk.Home 'bin'
        if (($env:Path -split ';') -notcontains $javaBin) {
            $env:Path = "$javaBin;$env:Path"
        }
        Write-Host "    JDK $($jdk.Major): $($jdk.Home)"
    }
    else {
        Write-Host "    JDK $($jdk.Major)（来自 PATH）"
    }

    # --- Android SDK -------------------------------------------------------
    Write-Step '检查 Android SDK'
    $localPropertiesPath = Join-Path $script:Root 'local.properties'
    $localProperties = Read-PropertiesFile -Path $localPropertiesPath
    $sdkDir = Resolve-AndroidSdk -LocalProperties $localProperties
    $env:ANDROID_HOME = $sdkDir
    $env:ANDROID_SDK_ROOT = $sdkDir
    Write-Host "    SDK: $sdkDir"

    if ($localProperties.ContainsKey('folia.storeFile') -and $localProperties['folia.storeFile']) {
        Write-Host '    签名: 使用 local.properties 中的 folia.* 发布签名'
    }
    else {
        Write-Warning '未配置 folia.* 发布签名，Release APK 会是未签名包，不能直接安装。'
    }

    # --- Web dependencies / upstream ---------------------------------------
    $webDirectory = Join-Path $script:Root 'web'
    $skipWebBuild = [bool]$SkipWeb
    if ($skipWebBuild) {
        $webIndex = Join-Path $script:Root 'app\src\main\assets\webui\index.html'
        if (-not (Test-Path -LiteralPath $webIndex -PathType Leaf)) {
            throw '指定了 -SkipWeb，但 app\src\main\assets\webui\index.html 不存在，无法复用旧前端。'
        }
        Write-Warning '跳过 WebUI 重建，将打包 app\src\main\assets\webui 中现有产物。'
    }
    else {
        Write-Step '检查 Node.js 与上游前端依赖'
        $node = Get-NodeInfo
        $npmPath = Find-CommandPath @('npm.cmd', 'npm')
        if (-not $npmPath) {
            throw '没有找到 npm。请确认 Node.js 安装完整并已加入 PATH。'
        }
        Write-Host "    Node $($node.Version): $($node.Path)"

        $upstream = Resolve-UpstreamPath
        if (-not (Test-Path -LiteralPath (Join-Path $upstream 'package.json') -PathType Leaf)) {
            throw @"
找不到只读上游基座：$upstream
请把 chthollyphile/folia-major 的 main 克隆到 Folia-Lite 的同级目录，或用 -MajorPath / FOLIA_MAJOR_PATH 指定：
    git clone --depth 1 --branch main https://github.com/chthollyphile/folia-major.git "$upstream"
"@
        }
        $env:FOLIA_MAJOR_PATH = $upstream
        Write-Host "    上游基座: $upstream"

        $upstreamNodeModules = Join-Path $upstream 'node_modules'
        if (-not (Test-Path -LiteralPath (Join-Path $upstreamNodeModules 'vite\package.json') -PathType Leaf)) {
            if ($NoInstall) {
                throw "上游缺少 node_modules。请先在 $upstream 执行 npm ci，或去掉 -NoInstall 重试。"
            }
            Invoke-Checked -Label '安装上游前端依赖（首次安装或缓存被清理时需要一些时间）' `
                -FilePath $npmPath -Arguments @('ci', '--no-audit', '--no-fund') `
                -WorkingDirectory $upstream
            if (-not (Test-Path -LiteralPath (Join-Path $upstreamNodeModules 'vite\package.json') -PathType Leaf)) {
                throw "npm ci 已结束，但 $upstreamNodeModules 中仍找不到 vite。"
            }
        }
        else {
            Write-Host '    上游前端依赖已就绪。'
        }

        # 与 CI 一致：前端使用上游的 node_modules。先做本地检查，Gradle 的
        # buildWebUi 仍是最终打包步骤，不会绕过它的 preBuild / mergeAssets 依赖。
        Connect-WebDependencies -WebDirectory $webDirectory -UpstreamNodeModules $upstreamNodeModules
    }

    # --- Gradle ------------------------------------------------------------
    $gradlew = Join-Path $script:Root 'gradlew.bat'
    if ($Clean) {
        Invoke-Checked -Label 'Gradle clean' -FilePath $gradlew `
            -Arguments @('--console=plain', 'clean') -WorkingDirectory $script:Root
    }

    $gradleArguments = @('--console=plain', "-PversionName=$Version")
    if ($skipWebBuild) {
        $gradleArguments += '-PskipWebBuild=true'
    }
    foreach ($entry in $selectedVariants) {
        $gradleArguments += $entry.Task
    }
    Invoke-Checked -Label "编译 $Version（$Variant）" -FilePath $gradlew `
        -Arguments $gradleArguments -WorkingDirectory $script:Root

    # --- Collect fresh outputs ---------------------------------------------
    $payloads = @()
    foreach ($entry in $selectedVariants) {
        $apkDirectory = Join-Path $script:Root "app\build\outputs\apk\$($entry.GradleVariant)"
        $apks = @()
        if (Test-Path -LiteralPath $apkDirectory -PathType Container) {
            $apks = @(Get-ChildItem -LiteralPath $apkDirectory -File -Filter '*.apk' |
                Sort-Object Name)
        }
        if ($apks.Count -eq 0) {
            throw "Gradle 已结束，但在 $apkDirectory 中找不到 APK。"
        }
        foreach ($apk in $apks) {
            $pattern = '^app-(?:(.+)-)?' + [regex]::Escape($entry.GradleVariant) + '$'
            $match = [regex]::Match($apk.BaseName, $pattern)
            $abi = 'universal'
            if ($match.Success -and $match.Groups[1].Success) {
                $abi = $match.Groups[1].Value
            }
            if ($abi -ne 'arm64-v8a') {
                # 忽略 app/build 中上一次构建遗留的旧 ABI 产物。
                continue
            }
            $payloads += [pscustomobject]@{
                Source = $apk.FullName
                Name = "Folia-Lite-$Version-$($entry.Label)-$abi.apk"
            }
        }
    }
    if ($payloads.Count -eq 0) {
        throw "Gradle 已结束，但没有找到 arm64-v8a APK。"
    }

    $distRoot = Join-Path $script:Root 'build\dist'
    $destination = Join-Path $distRoot "Folia-Lite-$Version"
    if (Test-Path -LiteralPath $destination) {
        Remove-Item -LiteralPath $destination -Recurse -Force
    }
    New-Item -ItemType Directory -Path $destination -Force | Out-Null

    $results = @()
    foreach ($payload in $payloads) {
        $copiedTo = Join-Path $destination $payload.Name
        Copy-Item -LiteralPath $payload.Source -Destination $copiedTo -Force
        $hash = (Get-FileHash -LiteralPath $copiedTo -Algorithm SHA256).Hash.ToLowerInvariant()
        $sizeMb = [math]::Round((Get-Item -LiteralPath $copiedTo).Length / 1MB, 2)
        $results += [pscustomobject]@{
            Name = $payload.Name
            SizeMb = $sizeMb
            Sha256 = $hash
            Path = $copiedTo
        }
    }
    $checksumLines = @($results | ForEach-Object { "$($_.Sha256)  $($_.Name)" })
    [IO.File]::WriteAllLines(
        (Join-Path $destination 'SHA256SUMS.txt'),
        $checksumLines,
        (New-Object System.Text.UTF8Encoding($false))
    )

    $elapsed = (Get-Date) - $script:StartedAt
    Write-Host ''
    Write-Host ("编译完成，用时 {0:mm\:ss}。" -f $elapsed) -ForegroundColor Green
    Write-Host "输出目录: $destination"
    foreach ($result in $results) {
        Write-Host "  $($result.Name)  ($($result.SizeMb) MB)"
        Write-Host "    SHA-256: $($result.Sha256)"
    }
    exit 0
}
catch {
    Write-Host ''
    Write-Host "编译失败：$($_.Exception.Message)" -ForegroundColor Red
    exit 1
}
