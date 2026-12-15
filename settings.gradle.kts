pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.PREFER_SETTINGS)
    repositories {
        google()
        mavenCentral()
        maven("https://maven.mozilla.org/maven2")
        // SuperLyricApi 通过 JitPack 发布。
        maven("https://jitpack.io")
    }
}

rootProject.name = "Folia-Lite"
include(":app")
