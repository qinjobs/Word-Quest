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

/**
 * Select only a locally installed American-English voice. We intentionally do
 * not substitute another English locale or a cloud voice when it is absent.
 */
fun selectOfflineUsEnglishVoice(voices: Iterable<OfflineWordTtsVoice>): OfflineWordTtsVoice? =
    voices.firstOrNull { voice ->
        voice.languageTag.equals("en-US", ignoreCase = true) && !voice.requiresNetwork
    }

/**
 * Accept a short printable word or inflection list while keeping native input
 * bounded and rejecting control characters before it reaches TextToSpeech.
 */
fun isAllowedTtsLemma(value: String): Boolean =
    value.isNotBlank() && value.length <= 160 && value.none { character -> character.isISOControl() }
