package com.qinjobs.wordquest.speech

import android.Manifest
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Capacitor boundary for the on-device sherpa-onnx engine.
 *
 * This shell deliberately owns only opaque session IDs. Word IDs, expected
 * answers, and accepted Chinese meanings never cross from TypeScript into the
 * native layer. Task 11 supplies [AndroidSpeechEngine] behind this contract.
 */
@CapacitorPlugin(
    name = "SherpaOnnx",
    permissions = [Permission(alias = "microphone", strings = [Manifest.permission.RECORD_AUDIO])],
)
class SherpaOnnxPlugin : Plugin() {
    private val sessions = SessionRegistry()
    private val worker: ExecutorService = Executors.newSingleThreadExecutor()
    private val released = AtomicBoolean(false)
    private val runtimeLock = Any()
    private var runtime: NativeRuntime? = null

    @PluginMethod
    fun prepare(call: PluginCall) {
        execute(call) {
            try {
                runtime().provider.prepare()
                call.resolve(
                    JSObject()
                        .put("runtimeVersion", "1.13.4")
                        .put("modelVersion", "2023-02-23"),
                )
            } catch (error: Throwable) {
                call.reject(
                    "离线语音模型校验或初始化失败。",
                    codeFor(error),
                    error as? Exception ?: IllegalStateException("离线语音模型初始化失败", error),
                )
            }
        }
    }

    @PluginMethod
    fun start(call: PluginCall) {
        val sessionId = validSessionId(call)
        if (sessionId == null) {
            call.reject("无效的语音会话。", "ENGINE_RUNTIME_ERROR")
            return
        }
        if (released.get()) {
            emitError(sessionId, "ENGINE_INIT_FAILED")
            call.resolve()
            return
        }

        if (getPermissionState(MICROPHONE_ALIAS) != PermissionState.GRANTED) {
            requestPermissionForAlias(MICROPHONE_ALIAS, call, "onMicrophonePermission")
            return
        }
        startAfterPermission(call, sessionId)
    }

    @PermissionCallback
    fun onMicrophonePermission(call: PluginCall) {
        val sessionId = validSessionId(call)
        if (sessionId == null) {
            call.reject("无效的语音会话。", "ENGINE_RUNTIME_ERROR")
            return
        }
        if (getPermissionState(MICROPHONE_ALIAS) != PermissionState.GRANTED) {
            emitError(sessionId, "MIC_PERMISSION_DENIED")
            call.resolve()
            return
        }
        startAfterPermission(call, sessionId)
    }

    @PluginMethod
    fun cancel(call: PluginCall) {
        val sessionId = validSessionId(call)
        if (sessionId == null) {
            call.reject("无效的语音会话。", "ENGINE_RUNTIME_ERROR")
            return
        }
        if (sessions.cancel(sessionId)) runtime?.engine?.cancel(sessionId)
        call.resolve()
    }

    @PluginMethod
    fun release(call: PluginCall) {
        cancelActiveSession()
        closeRuntime()
        if (released.compareAndSet(false, true)) worker.shutdownNow()
        call.resolve()
    }

    override fun handleOnPause() {
        cancelActiveSession()
        super.handleOnPause()
    }

    override fun handleOnDestroy() {
        cancelActiveSession()
        closeRuntime()
        if (released.compareAndSet(false, true)) worker.shutdownNow()
        super.handleOnDestroy()
    }

    private fun startAfterPermission(call: PluginCall, sessionId: String) {
        execute(call) {
            if (!sessions.start(sessionId)) {
                emitError(sessionId, "MIC_IN_USE")
                call.resolve()
                return@execute
            }

            try {
                runtime().engine.start(
                    RecognitionOptions(
                        sessionId = sessionId,
                        maxDurationMs = call.getLong("maxDurationMs") ?: 5_000,
                        noSpeechTimeoutMs = call.getLong("noSpeechTimeoutMs") ?: 3_000,
                        trailingSilenceMs = call.getLong("trailingSilenceMs") ?: 800,
                    ),
                    callbacksFor(sessionId),
                )
            } catch (error: Throwable) {
                sessions.cancel(sessionId)
                emitError(sessionId, codeFor(error))
            }
            call.resolve()
        }
    }

    private fun execute(call: PluginCall, operation: () -> Unit) {
        if (released.get()) {
            call.reject("离线语音引擎已释放。", "ENGINE_INIT_FAILED")
            return
        }
        try {
            worker.execute {
                try {
                    operation()
                } catch (error: Exception) {
                    call.reject("离线语音引擎运行失败。", "ENGINE_RUNTIME_ERROR", error)
                }
            }
        } catch (error: Exception) {
            call.reject("离线语音引擎运行失败。", "ENGINE_RUNTIME_ERROR", error)
        }
    }

    private fun cancelActiveSession() {
        val sessionId = sessions.cancelActive() ?: return
        if (runtime?.engine?.cancel(sessionId) != true) emitError(sessionId, "SESSION_CANCELLED")
    }

    private fun runtime(): NativeRuntime = synchronized(runtimeLock) {
        runtime ?: NativeRuntime(getContext().applicationContext).also { runtime = it }
    }

    private fun closeRuntime() {
        val toClose = synchronized(runtimeLock) {
            val current = runtime
            runtime = null
            current
        } ?: return
        toClose.close()
    }

    private fun callbacksFor(sessionId: String): SpeechEngineCallbacks = object : SpeechEngineCallbacks {
        override fun onStatus(status: EngineStatus) {
            emitState(sessionId, when (status) {
                EngineStatus.Listening -> "listening"
                EngineStatus.Transcribing -> "transcribing"
            })
        }

        override fun onPartial(text: String) {
            emitState(sessionId, "transcribing", text)
        }

        override fun onComplete(outcome: EngineOutcome) {
            sessions.cancel(sessionId)
            when (outcome) {
                is EngineOutcome.Success -> notifyListeners(
                    "speechFinal",
                    JSObject().put("sessionId", sessionId).put("kind", "success").put("transcript", outcome.transcript),
                )

                EngineOutcome.NoSpeech -> notifyListeners(
                    "speechFinal",
                    JSObject().put("sessionId", sessionId).put("kind", "no-speech"),
                )
            }
        }

        override fun onError(code: String) {
            sessions.cancel(sessionId)
            emitError(sessionId, code)
        }
    }

    private fun emitState(sessionId: String, status: String, partial: String? = null) {
        val event = JSObject().put("sessionId", sessionId).put("status", status)
        if (!partial.isNullOrBlank()) event.put("partial", partial)
        notifyListeners("speechState", event)
    }

    private fun emitError(sessionId: String, code: String) {
        notifyListeners(
            "speechError",
            JSObject().put("sessionId", sessionId).put("code", code),
        )
    }

    private fun validSessionId(call: PluginCall): String? = call
        .getString("sessionId")
        ?.takeIf { SESSION_ID.matches(it) }

    private fun codeFor(error: Throwable): String = when (error) {
        is ModelIntegrityException -> "MODEL_INTEGRITY_FAILED"
        is SpeechInputException -> error.code
        else -> "ENGINE_INIT_FAILED"
    }

    private class NativeRuntime(context: android.content.Context) : AutoCloseable {
        val provider = SherpaRecognizerProvider(context)
        val engine = AndroidSpeechEngine(
            sourceFactory = { AudioRecordSource(context) },
            decoderFactory = { provider.createDecoder() },
        )

        override fun close() {
            engine.release()
            provider.close()
        }
    }

    private companion object {
        const val MICROPHONE_ALIAS = "microphone"
        val SESSION_ID = Regex("^[A-Za-z0-9-]{1,128}$")
    }
}
