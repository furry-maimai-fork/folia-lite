import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 绛惧悕淇℃伅鍙湪鏈湴 local.properties 閲岋紙宸?gitignore锛夛紝涓嶆妸 keystore 璺緞鍜屽彛浠ゅ啓杩涗粨搴撱€?
val localSigning = Properties().apply {
    val file = rootProject.file("local.properties")
    if (file.exists()) file.reader(Charsets.UTF_8).use { load(it) }
}

val appVersionName = providers.gradleProperty("versionName").orNull ?: "3.0.1"

/**
 * 版本序列直接由语义版本算出：major * 10000 + minor * 100 + patch。
 * 2.0.0 -> 20000，1.3.4 -> 10304。
 * 不再使用 Actions run number 或手写 versionCode。
 */
fun versionCodeFromName(name: String): Int {
    val match = Regex("""^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$""").find(name)
        ?: error("versionName 必须是 major.minor.patch：$name")
    val (major, minor, patch) = match.destructured
    return major.toInt() * 10_000 + minor.toInt() * 100 + patch.toInt()
}

val appVersionCode = providers.gradleProperty("versionCode").orNull?.toIntOrNull()
    ?: versionCodeFromName(appVersionName)

android {
    namespace = "com.folialite"
    compileSdk = 36

    defaultConfig {
        applicationId = "folia.maimai.cn"
        minSdk = 26
        targetSdk = 36
        // 鏈湴榛樿锛汣I 鐢?-PversionName=... -PversionCode=... 浠?release tag 娉ㄥ叆銆?
        versionCode = appVersionCode
        versionName = appVersionName
        buildConfigField(
            "String",
            "UPDATE_REPO",
            "\"${providers.gradleProperty("updateRepo").orNull ?: "furry-maimai-fork/folia-lite"}\"",
        )
        // 浠撳簱鍏紑鏃剁敤 GitHub Releases锛涗粨搴撶鏈夊垯濉竴涓叕寮€鐨?version.json 鍦板潃銆?
        buildConfigField(
            "String",
            "UPDATE_MANIFEST_URL",
            "\"${providers.gradleProperty("updateManifestUrl").orNull ?: ""}\"",
        )
        buildConfigField("boolean", "GECKO_BUILD", "false")
    }

    signingConfigs {
        val storePath = localSigning.getProperty("folia.storeFile")
        if (!storePath.isNullOrBlank()) {
            create("release") {
                storeFile = file(storePath)
                storePassword = localSigning.getProperty("folia.storePassword")
                keyAlias = localSigning.getProperty("folia.keyAlias")
                keyPassword = localSigning.getProperty("folia.keyPassword")
            }
        }
    }

    // GeckoView ships every ABI in one AAR; keep the PoC APK installable.
    splits {
        abi {
            isEnable = true
            reset()
            include("arm64-v8a", "x86_64")
            isUniversalApk = false
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
        debug {
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            // Default PoC can be installed alongside the stable package.
            // -PsameData=true produces an upgrade build that keeps the existing
            // themes, mods and settings of folia.maimai.cn.
            if (project.findProperty("sameData") != "true") applicationIdSuffix = ".gecko"
            versionNameSuffix = "-gecko"
        }
        // Non-debuggable, release-signed build that still bundles GeckoView.
        create("geckoRelease") {
            initWith(getByName("debug"))
            isDebuggable = false
            applicationIdSuffix = ""
            versionNameSuffix = ""
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            matchingFallbacks += listOf("debug")
            buildConfigField("boolean", "GECKO_BUILD", "true")
        }
    }



    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources.excludes += setOf("META-INF/*.kotlin_module")
    }

    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

// Local/Android Studio builds must not silently package stale Web UI assets.
// CI already builds the web bundle explicitly; local builds now do it here too.
val buildWebUi = tasks.register<Exec>("buildWebUi") {
    workingDir = rootProject.file("web")
    environment("FOLIA_VERSION_NAME", appVersionName)
    val npm = if (System.getProperty("os.name").lowercase().contains("windows")) "npm.cmd" else "npm"
    commandLine(npm, "run", "build")
}

if (providers.gradleProperty("skipWebBuild").orNull != "true") {
    tasks.named("preBuild") { dependsOn(buildWebUi) }
    // preBuild alone is not enough: asset-merging tasks can run before it in
    // parallel, which silently packages the previous webui directory.
    tasks.configureEach {
        if (name.startsWith("merge") && name.endsWith("Assets")) {
            dependsOn(buildWebUi)
        }
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.webkit:webkit:1.12.1")
    // 相册扫码：只要解码器（纯 Java，不带相机界面）。相机扫码交给系统相机/App Link。
    implementation("com.google.zxing:core:3.5.3")

    // Bundled browser engine for the Gecko release flavor.
    "geckoReleaseImplementation"("org.mozilla.geckoview:geckoview:146.0.20251217121356")

    // 把当前歌曲和歌词提供给 Lyricon（状态栏歌词）使用；subscriber 用来接收 Lyrics。
    implementation("io.github.proify.lyricon:provider:0.1.70")
    implementation("io.github.proify.lyricon:subscriber:0.1.70")
    // SuperLyric API：读取 SuperLyric 歌词，或把 Folia-Lite 歌词发布给它。
    implementation("com.github.HChenX:SuperLyricApi:4.0")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
