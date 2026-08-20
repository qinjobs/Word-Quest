package com.qinjobs.wordquest.speech

import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Android TextToSpeech bridge for one-word English pronunciation.
 *
 * The bridge deliberately selects an installed, non-network en-US voice only.
 * It neither downloads a voice nor falls back to a cloud service.
 */
@CapacitorPlugin(name = "OfflineWordTts")
class OfflineWordTtsPlugin : Plugin() {
    private val lock = Any()
    private val released = AtomicBoolean(false)
    private var engine: TextToSpeech? = null
    private var initializing = false
    private val awaitingEngine = mutableListOf<EngineRequest>()

    @PluginMethod
    fun speak(call: PluginCall) {
        val lemma = call.getString("lemma")
        val utteranceId = call.getString("utteranceId")
        if (lemma == null || !isAllowedTtsLemma(lemma) || utteranceId == null || !UTTERANCE_ID.matches(utteranceId)) {
            call.reject("单词发音参数无效。", "ENGINE_RUNTIME_ERROR")
            return
        }
        if (released.get()) {
            call.reject("离线单词发音引擎已释放。", "ENGINE_INIT_FAILED")
            return
        }

        getActivity().runOnUiThread {
            withEngine(onReady = { textToSpeech ->
                val selected = selectOfflineUsEnglishVoice(
                    textToSpeech.voices.orEmpty().map { voice ->
                        OfflineWordTtsVoice(
                            name = voice.name,
                            languageTag = voice.locale.toLanguageTag(),
                            requiresNetwork = voice.isNetworkConnectionRequired,
                        )
                    },
                )
                val nativeVoice = selected?.let { selectedVoice ->
                    textToSpeech.voices.orEmpty().firstOrNull { voice -> voice.name == selectedVoice.name }
                }
                if (nativeVoice == null) {
                    call.reject("当前设备未安装离线英语语音包。", "VOICE_NOT_INSTALLED")
                    return@withEngine
                }
                if (textToSpeech.setVoice(nativeVoice) != TextToSpeech.SUCCESS) {
                    call.reject("离线英语语音包不可用。", "ENGINE_RUNTIME_ERROR")
                    return@withEngine
                }

                // QUEUE_FLUSH makes repeated taps restart the current word.
                val result = textToSpeech.speak(
                    lemma.trim(),
                    TextToSpeech.QUEUE_FLUSH,
                    Bundle(),
                    utteranceId,
                )
                if (result != TextToSpeech.SUCCESS) {
                    call.reject("离线英语发音启动失败。", "ENGINE_RUNTIME_ERROR")
                    return@withEngine
                }
                call.resolve(JSObject().put("utteranceId", utteranceId))
            }, onUnavailable = {
                call.reject("离线英语发音引擎初始化失败。", "ENGINE_INIT_FAILED")
            })
        }
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        getActivity().runOnUiThread {
            engine?.stop()
            call.resolve()
        }
    }

    @PluginMethod
    fun release(call: PluginCall) {
        releaseEngine()
        call.resolve()
    }

    override fun handleOnPause() {
        getActivity().runOnUiThread { engine?.stop() }
        super.handleOnPause()
    }

    override fun handleOnDestroy() {
        stopEngine()
        super.handleOnDestroy()
    }

    /** Runs [onReady] after engine initialization, or reports an init failure. */
    private fun withEngine(onReady: (TextToSpeech) -> Unit, onUnavailable: () -> Unit) {
        synchronized(lock) {
            if (released.get()) {
                onUnavailable()
                return
            }
            engine?.let(onReady)
            if (engine != null) return
            awaitingEngine += EngineRequest(onReady, onUnavailable)
            if (initializing) return
            initializing = true
        }

        val context = getContext().applicationContext
        TextToSpeech(context) { status ->
            getActivity().runOnUiThread {
                val callbacks: List<EngineRequest>
                val initialized: TextToSpeech?
                synchronized(lock) {
                    initializing = false
                    initialized = engine?.takeIf { status == TextToSpeech.SUCCESS && !released.get() }
                    callbacks = awaitingEngine.toList()
                    awaitingEngine.clear()
                }
                if (initialized == null) {
                    callbacks.forEach { callback -> callback.onUnavailable() }
                } else {
                    callbacks.forEach { callback -> callback.onReady(initialized) }
                }
            }
        }.also { created ->
            synchronized(lock) {
                if (released.get()) {
                    created.shutdown()
                } else {
                    engine = created
                    created.setOnUtteranceProgressListener(progressListener)
                }
            }
        }
    }

    private fun stopEngine() {
        getActivity().runOnUiThread { engine?.stop() }
    }

    /** `release` is the only lifecycle path that shuts the native engine down. */
    private fun releaseEngine() {
        val toClose = synchronized(lock) {
            released.set(true)
            initializing = false
            awaitingEngine.clear()
            engine.also { engine = null }
        } ?: return
        getActivity().runOnUiThread {
            toClose.stop()
            toClose.shutdown()
        }
    }

    private val progressListener = object : UtteranceProgressListener() {
        override fun onStart(utteranceId: String) = emitState(utteranceId, "started")

        override fun onDone(utteranceId: String) = emitState(utteranceId, "done")

        @Deprecated("Deprecated in Java")
        override fun onError(utteranceId: String) = emitState(utteranceId, "error")

        override fun onError(utteranceId: String, errorCode: Int) = emitState(utteranceId, "error")
    }

    private fun emitState(utteranceId: String, status: String) {
        notifyListeners(
            "wordTtsState",
            JSObject().put("utteranceId", utteranceId).put("status", status),
        )
    }

    private companion object {
        val UTTERANCE_ID = Regex("^[A-Za-z0-9-]{1,128}$")
    }

    private data class EngineRequest(
        val onReady: (TextToSpeech) -> Unit,
        val onUnavailable: () -> Unit,
    )
}
