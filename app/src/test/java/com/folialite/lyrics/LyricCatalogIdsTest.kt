package com.folialite.lyrics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LyricCatalogIdsTest {
    @Test
    fun neteaseUsesItsOwnNumericCatalogueId() {
        assertEquals(
            LyricCatalogId(LyricCatalog.NETEASE, "186016"),
            LyricCatalogIds.resolve("com.netease.cloudmusic", "186016"),
        )
        assertEquals(
            LyricCatalog.NETEASE,
            LyricCatalogIds.resolve("com.netease.cloudmusic.lite", "186016")?.catalog,
        )
    }

    @Test
    fun kugouUsesAlbumAudioIdForTheKugouPackageFamily() {
        for (packageName in listOf("com.kugou.android", "com.kugou.android.lite", "com.kugou.concept")) {
            assertEquals(
                LyricCatalogId(LyricCatalog.KUGOU, "32100650"),
                LyricCatalogIds.resolve(packageName, "32100650"),
            )
        }
    }

    @Test
    fun kuwoUsesMusicRidForTheKuwoPackageFamily() {
        for (packageName in listOf("cn.kuwo.player", "cn.kuwo.player.lite")) {
            assertEquals(
                LyricCatalogId(LyricCatalog.KUWO, "228908"),
                LyricCatalogIds.resolve(packageName, "228908"),
            )
        }
    }

    @Test
    fun qishuiUsesItsNumericTrackId() {
        assertEquals(
            LyricCatalogId(LyricCatalog.QISHUI, "7079108541549643812"),
            LyricCatalogIds.resolve("com.luna.music", "7079108541549643812"),
        )
    }

    @Test
    fun qqAcceptsSongMidOrNumericSongId() {
        assertEquals(
            LyricCatalogId(LyricCatalog.QQ, "0039MnYb0qxYhV"),
            LyricCatalogIds.resolve("com.tencent.qqmusic", "0039MnYb0qxYhV"),
        )
        assertEquals(
            LyricCatalogId(LyricCatalog.QQ, "97773"),
            LyricCatalogIds.resolve("com.tencent.qqmusicpad", "97773"),
        )
    }

    @Test
    fun qqLiteUsesItsIdOnlyWhenAModuleBackfillsTheStandardMediaId() {
        assertEquals(
            LyricCatalogId(LyricCatalog.QQ, "97773"),
            LyricCatalogIds.resolve("com.tencent.freemusic", "97773"),
        )
        assertEquals(
            LyricCatalogId(LyricCatalog.QQ, "97773"),
            LyricCatalogIds.resolve("com.tencent.qqmusic.lite", "97773"),
        )
        assertNull(LyricCatalogIds.resolve("com.tencent.freemusic", ""))
    }

    @Test
    fun sameNumberRemainsPlatformLocal() {
        val number = "186016"
        assertEquals(LyricCatalog.NETEASE, LyricCatalogIds.resolve("com.netease.cloudmusic", number)?.catalog)
        assertEquals(LyricCatalog.KUGOU, LyricCatalogIds.resolve("com.kugou.android", number)?.catalog)
        assertEquals(LyricCatalog.KUWO, LyricCatalogIds.resolve("cn.kuwo.player", number)?.catalog)
        assertEquals(LyricCatalog.QISHUI, LyricCatalogIds.resolve("com.luna.music", number)?.catalog)
        assertEquals(LyricCatalog.QQ, LyricCatalogIds.resolve("com.tencent.qqmusic", number)?.catalog)
    }

    @Test
    fun unknownOrUnrelatedPackageNeverBorrowsANumericId() {
        for (packageName in listOf("com.spotify.music", "com.example.player", "")) {
            assertNull(packageName, LyricCatalogIds.resolve(packageName, "186016"))
        }
    }

    @Test
    fun numericCatalogueIdsMustBeAsciiDigitsOfAtLeastFiveCharacters() {
        for (value in listOf("", "1234", "18601x", "18601 ", " 186016", "１８６０１６", "186016.0")) {
            assertNull(value, LyricCatalogIds.resolve("com.netease.cloudmusic", value))
            assertNull(value, LyricCatalogIds.resolve("com.kugou.android", value))
            assertNull(value, LyricCatalogIds.resolve("cn.kuwo.player", value))
            assertNull(value, LyricCatalogIds.resolve("com.luna.music", value))
        }
    }

    @Test
    fun qqRejectsMalformedIdsInsteadOfGuessing() {
        for (value in listOf("abc", "1234", "0039MnYb0qxYhV ", "0039MnYb-0qxYhV", "中文歌曲")) {
            assertNull(value, LyricCatalogIds.resolve("com.tencent.qqmusic", value))
        }
    }
}
