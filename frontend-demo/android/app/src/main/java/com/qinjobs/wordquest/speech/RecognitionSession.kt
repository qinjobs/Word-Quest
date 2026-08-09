package com.qinjobs.wordquest.speech

import android.os.SystemClock
import java.util.concurrent.atomic.AtomicBoolean

data class RecognitionOptions(
    val sessionId: String,
    val maxDurationMs: Long,
    val noSpeechTimeoutMs: Long,
    val trailingSilenceMs: Long,
) {
    init {
        require(sessionId.isNotBlank()) { "sessionId must not be blank" }
        require(maxDurationMs > 0) { "maxDurationMs must be positive" }
        require(noSpeechTimeoutMs > 0) { "noSpeechTimeoutMs must be positive" }
        require(trailingSilenceMs >= 0) { "trailingSilenceMs must not be negative" }
    }
}

interface PcmSource : AutoCloseable {
    fun start()

    /** Returns one 100 ms, 16 kHz mono PCM frame, or null when the source has ended. */
    fun readFrame(): FloatArray?

    fun stop()
}

interface StreamingDecoder : AutoCloseable {
    fun acceptWaveform(samples: FloatArray)

    fun decode()

    fun text(): String

    fun isEndpoint(): Boolean

    fun reset()
}

interface MonotonicClock {
    fun elapsedRealtimeMs(): Long
}

object AndroidMonotonicClock : MonotonicClock {
    override fun elapsedRealtimeMs(): Long = SystemClock.elapsedRealtime()
}

interface EngineExecutor {
    fun execute(task: () -> Unit)

    fun shutdown()
}

object DirectEngineExecutor : EngineExecutor {
    override fun execute(task: () -> Unit) = task()

    override fun shutdown() = Unit
}

enum class EngineStatus {
    Listening,
    Transcribing,
}

sealed interface EngineOutcome {
    data class Success(val transcript: String) : EngineOutcome

    data object NoSpeech : EngineOutcome
}

interface SpeechEngineCallbacks {
    fun onStatus(status: EngineStatus)

    fun onPartial(text: String)

    fun onComplete(outcome: EngineOutcome)

    fun onError(code: String)
}

internal class RecognitionSession(
    private val options: RecognitionOptions,
    private val source: PcmSource,
    private val decoder: StreamingDecoder,
    private val clock: MonotonicClock,
    private val callbacks: SpeechEngineCallbacks,
    private val onFinished: () -> Unit,
) {
    private val cancelled = AtomicBoolean(false)
    private val sourceStopped = AtomicBoolean(false)
    private val terminalEventSent = AtomicBoolean(false)

    fun cancel(): Boolean {
        if (!cancelled.compareAndSet(false, true)) return false
        stopSourceOnce()
        return true
    }

    fun run() {
        try {
            if (cancelled.get()) {
                fail("SESSION_CANCELLED")
                return
            }

            source.start()
            if (cancelled.get()) {
                fail("SESSION_CANCELLED")
                return
            }

            callbacks.onStatus(EngineStatus.Listening)
            val startedAtMs = clock.elapsedRealtimeMs()
            var lastTranscript = ""
            var transcribingEmitted = false

            while (!cancelled.get()) {
                val samples = source.readFrame() ?: run {
                    complete(if (lastTranscript.isBlank()) EngineOutcome.NoSpeech else EngineOutcome.Success(lastTranscript))
                    return
                }
                decoder.acceptWaveform(samples)
                decoder.decode()

                val transcript = decoder.text().trim()
                if (transcript.isNotBlank() && transcript != lastTranscript) {
                    lastTranscript = transcript
                    if (!transcribingEmitted) {
                        callbacks.onStatus(EngineStatus.Transcribing)
                        transcribingEmitted = true
                    }
                    callbacks.onPartial(transcript)
                }

                val elapsedMs = clock.elapsedRealtimeMs() - startedAtMs
                when {
                    decoder.isEndpoint() -> {
                        complete(if (lastTranscript.isBlank()) EngineOutcome.NoSpeech else EngineOutcome.Success(lastTranscript))
                        return
                    }

                    lastTranscript.isBlank() && elapsedMs >= options.noSpeechTimeoutMs -> {
                        complete(EngineOutcome.NoSpeech)
                        return
                    }

                    elapsedMs >= options.maxDurationMs -> {
                        complete(if (lastTranscript.isBlank()) EngineOutcome.NoSpeech else EngineOutcome.Success(lastTranscript))
                        return
                    }
                }
            }

            fail("SESSION_CANCELLED")
        } catch (error: Throwable) {
            if (cancelled.get()) {
                fail("SESSION_CANCELLED")
            } else {
                fail((error as? SpeechInputException)?.code ?: "ENGINE_RUNTIME_ERROR")
            }
        } finally {
            stopSourceOnce()
            closeResources()
            onFinished()
        }
    }

    private fun complete(outcome: EngineOutcome) {
        if (terminalEventSent.compareAndSet(false, true)) callbacks.onComplete(outcome)
    }

    private fun fail(code: String) {
        if (terminalEventSent.compareAndSet(false, true)) callbacks.onError(code)
    }

    private fun stopSourceOnce() {
        if (sourceStopped.compareAndSet(false, true)) source.stop()
    }

    private fun closeResources() {
        var closeFailure: Throwable? = null
        try {
            source.close()
        } catch (error: Throwable) {
            closeFailure = error
        }
        try {
            decoder.close()
        } catch (error: Throwable) {
            if (closeFailure == null) closeFailure = error
        }
        if (closeFailure != null && !terminalEventSent.get()) fail("ENGINE_RUNTIME_ERROR")
    }
}
