package com.qinjobs.wordquest.speech

/**
 * A minimal, Android-free representation of a TTS voice used to enforce the
 * product rule that English word pronunciation must remain fully offline.
 */
data class OfflineWordTtsVoice(
    val name: String,
    val languageTag: String,
    val requiresNetwork: Boolean,
)

const val HIAI_TTS_ENGINE = "com.huawei.hiai"

/**
 * Select only a locally installed American-English voice. We intentionally do
 * not substitute another English locale or a cloud voice when it is absent.
 */
fun selectOfflineUsEnglishVoice(voices: Iterable<OfflineWordTtsVoice>): OfflineWordTtsVoice? =
    voices.firstOrNull { voice ->
        voice.languageTag.equals("en-US", ignoreCase = true) && !voice.requiresNetwork
    }

/**
 * Prefer a dedicated offline American-English voice. Huawei's bundled HIAI
 * engine is an explicit exception: its installed Mandarin speakers synthesize
 * English words locally, so its offline zh-CN speaker is valid for this
 * word-pronunciation feature. Other Mandarin-only engines are not accepted.
 */
fun selectOfflineWordVoice(
    voices: Iterable<OfflineWordTtsVoice>,
    enginePackageName: String?,
): OfflineWordTtsVoice? = selectOfflineUsEnglishVoice(voices)
    ?: voices.firstOrNull { voice ->
        enginePackageName == HIAI_TTS_ENGINE
            && isHiaiSimplifiedChineseTag(voice.languageTag)
            && !voice.requiresNetwork
    }

private fun isHiaiSimplifiedChineseTag(languageTag: String): Boolean =
    languageTag.equals("zh-CN", ignoreCase = true) || languageTag.equals("zh-Hans", ignoreCase = true)

/**
 * Accept a short printable word or inflection list while keeping native input
 * bounded and rejecting control characters before it reaches TextToSpeech.
 */
fun isAllowedTtsLemma(value: String): Boolean =
    value.isNotBlank() && value.length <= 160 && value.none { character -> character.isISOControl() }

/**
 * Capacitor can run React StrictMode's temporary effect cleanup without the
 * Android Activity being destroyed. Releasing an engine for that cleanup must
 * therefore keep the plugin available for the next screen mount.
 */
class WordTtsPluginLifecycle {
    private var destroyed = false

    fun canInitialize(): Boolean = !destroyed

    fun releaseForReuse() = Unit

    fun markDestroyed() {
        destroyed = true
    }
}
