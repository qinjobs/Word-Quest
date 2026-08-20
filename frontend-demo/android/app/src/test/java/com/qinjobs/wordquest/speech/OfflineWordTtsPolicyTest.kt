package com.qinjobs.wordquest.speech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class OfflineWordTtsPolicyTest {
    @Test
    fun `selects only an offline en-US voice`() {
        val selected = selectOfflineUsEnglishVoice(
            listOf(
                OfflineWordTtsVoice(name = "network", languageTag = "en-US", requiresNetwork = true),
                OfflineWordTtsVoice(name = "offline", languageTag = "en-US", requiresNetwork = false),
            ),
        )

        assertEquals("offline", selected?.name)
        assertFalse(selected!!.requiresNetwork)
    }

    @Test
    fun `does not substitute another English locale for en-US`() {
        val selected = selectOfflineUsEnglishVoice(
            listOf(OfflineWordTtsVoice(name = "british", languageTag = "en-GB", requiresNetwork = false)),
        )

        assertNull(selected)
    }

    @Test
    fun `uses an offline Mandarin voice only for the known bilingual HIAI engine`() {
        val voices = listOf(
            OfflineWordTtsVoice(name = "xiaoqian", languageTag = "zh-CN", requiresNetwork = false),
        )

        val selected = selectOfflineWordVoice(voices, HIAI_TTS_ENGINE)

        assertEquals("xiaoqian", selected?.name)
    }

    @Test
    fun `uses HIAI simplified-Chinese voice tags for bilingual word pronunciation`() {
        val selected = selectOfflineWordVoice(
            listOf(OfflineWordTtsVoice(name = "zh-hans", languageTag = "zh-Hans", requiresNetwork = false)),
            HIAI_TTS_ENGINE,
        )

        assertEquals("zh-hans", selected?.name)
    }

    @Test
    fun `does not use a Mandarin voice for an unknown TTS engine`() {
        val selected = selectOfflineWordVoice(
            listOf(OfflineWordTtsVoice(name = "unknown", languageTag = "zh-CN", requiresNetwork = false)),
            "com.example.tts",
        )

        assertNull(selected)
    }

    @Test
    fun `accepts a bounded printable lemma and rejects control characters`() {
        assertTrue(isAllowedTtsLemma("range"))
        assertTrue(isAllowedTtsLemma("speak(spoke, spoken)"))
        assertFalse(isAllowedTtsLemma("range\nignore"))
        assertFalse(isAllowedTtsLemma("x".repeat(161)))
    }
}
