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

    @PluginMethod
    fun prepare(call: PluginCall) {
        execute(call) {
            // The actual model loader is introduced with AndroidSpeechEngine in Task 11.
            // Rejecting here prevents the Web UI from claiming that offline speech is ready.
            call.reject("离线语音引擎尚未完成初始化。", "ENGINE_INIT_FAILED")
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
        sessions.cancel(sessionId)
        call.resolve()
    }

    @PluginMethod
    fun release(call: PluginCall) {
        cancelActiveSession("SESSION_CANCELLED")
        if (released.compareAndSet(false, true)) worker.shutdownNow()
        call.resolve()
    }

    override fun handleOnPause() {
        cancelActiveSession("SESSION_CANCELLED")
        super.handleOnPause()
    }

    override fun handleOnDestroy() {
        cancelActiveSession("SESSION_CANCELLED")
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

            // Task 11 replaces this bridge-only terminal error with AudioRecord + sherpa
            // inference. Keep the session lifecycle correct even before JNI is linked.
            sessions.cancel(sessionId)
            emitError(sessionId, "ENGINE_INIT_FAILED")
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

    private fun cancelActiveSession(code: String) {
        val sessionId = sessions.cancelActive() ?: return
        emitError(sessionId, code)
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

    private companion object {
        const val MICROPHONE_ALIAS = "microphone"
        val SESSION_ID = Regex("^[A-Za-z0-9-]{1,128}$")
    }
}
