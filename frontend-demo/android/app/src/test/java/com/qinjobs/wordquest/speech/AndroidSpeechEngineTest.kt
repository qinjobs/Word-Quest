package com.qinjobs.wordquest.speech

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidSpeechEngineTest {
    @Test
    fun `forwards each 100 millisecond frame to the streaming decoder`() {
        val clock = FakeClock()
        val source = FakePcmSource(clock, listOf(FloatArray(1600) { 0.25f }))
        val decoder = FakeDecoder(listOf(DecoderFrame(endpoint = true)))
        val callbacks = RecordingCallbacks()

        engine(source, decoder, clock).start(options(), callbacks)

        assertEquals(1, decoder.acceptedFrames.size)
        assertEquals(1600, decoder.acceptedFrames.single().size)
        assertEquals(EngineOutcome.NoSpeech, callbacks.outcomes.single())
    }

    @Test
    fun `emits only changed partial transcripts before endpoint success`() {
        val clock = FakeClock()
        val source = FakePcmSource(clock, listOf(frame(), frame(), frame()))
        val decoder = FakeDecoder(
            listOf(
                DecoderFrame(text = "范"),
                DecoderFrame(text = "范"),
                DecoderFrame(text = "范围", endpoint = true),
            ),
        )
        val callbacks = RecordingCallbacks()

        engine(source, decoder, clock).start(options(), callbacks)

        assertEquals(listOf("范", "范围"), callbacks.partials)
        assertEquals(EngineOutcome.Success("范围"), callbacks.outcomes.single())
        assertEquals(listOf(EngineStatus.Listening, EngineStatus.Transcribing), callbacks.statuses)
    }

    @Test
    fun `returns no speech after three seconds without decoded text`() {
        val clock = FakeClock()
        val source = FakePcmSource(clock, List(31) { frame() })
        val decoder = FakeDecoder(List(31) { DecoderFrame() })
        val callbacks = RecordingCallbacks()

        engine(source, decoder, clock).start(options(), callbacks)

        assertEquals(listOf(EngineOutcome.NoSpeech), callbacks.outcomes)
        assertTrue(decoder.acceptedFrames.size <= 30)
    }

    @Test
    fun `finishes with the final partial at the five second ceiling`() {
        val clock = FakeClock()
        val source = FakePcmSource(clock, List(51) { frame() })
        val decoder = FakeDecoder(
            List(51) { index -> DecoderFrame(text = if (index == 0) "范围" else "范围") },
        )
        val callbacks = RecordingCallbacks()

        engine(source, decoder, clock).start(options(), callbacks)

        assertEquals(listOf(EngineOutcome.Success("范围")), callbacks.outcomes)
        assertTrue(decoder.acceptedFrames.size <= 50)
    }

    @Test
    fun `cancel stops the source and releases decoder without a second terminal event`() {
        val clock = FakeClock()
        val source = FakePcmSource(clock, listOf(frame(), frame()))
        val decoder = FakeDecoder(listOf(DecoderFrame(text = "范"), DecoderFrame(endpoint = true)))
        val executor = QueuedExecutor()
        val callbacks = RecordingCallbacks()
        val speechEngine = AndroidSpeechEngine(
            sourceFactory = { source },
            decoderFactory = { decoder },
            clock = clock,
            executor = executor,
        )

        speechEngine.start(options(sessionId = "session-cancel"), callbacks)
        assertTrue(speechEngine.cancel("session-cancel"))
        executor.runAll()

        assertTrue(source.stopCalls >= 1)
        assertTrue(source.closed)
        assertTrue(decoder.closed)
        assertEquals(listOf("SESSION_CANCELLED"), callbacks.errors)
        assertEquals(1, callbacks.terminalCount)
        assertFalse(speechEngine.cancel("session-cancel"))
    }

    @Test
    fun `maps decoder exceptions to engine runtime error exactly once`() {
        val clock = FakeClock()
        val source = FakePcmSource(clock, listOf(frame()))
        val decoder = FakeDecoder(listOf(DecoderFrame()), throwOnDecode = true)
        val callbacks = RecordingCallbacks()

        engine(source, decoder, clock).start(options(), callbacks)

        assertEquals(listOf("ENGINE_RUNTIME_ERROR"), callbacks.errors)
        assertEquals(1, callbacks.terminalCount)
        assertTrue(source.closed)
        assertTrue(decoder.closed)
    }

    private fun engine(
        source: FakePcmSource,
        decoder: FakeDecoder,
        clock: FakeClock,
    ): AndroidSpeechEngine = AndroidSpeechEngine(
        sourceFactory = { source },
        decoderFactory = { decoder },
        clock = clock,
        executor = DirectEngineExecutor,
    )

    private fun options(sessionId: String = "session-1") = RecognitionOptions(
        sessionId = sessionId,
        maxDurationMs = 5_000,
        noSpeechTimeoutMs = 3_000,
        trailingSilenceMs = 800,
    )

    private fun frame(): FloatArray = FloatArray(1600) { 0.1f }

    private class FakeClock : MonotonicClock {
        var nowMs = 0L

        override fun elapsedRealtimeMs(): Long = nowMs
    }

    private class FakePcmSource(
        private val clock: FakeClock,
        private val frames: List<FloatArray>,
    ) : PcmSource {
        private var index = 0
        var stopCalls = 0
        var closed = false

        override fun start() = Unit

        override fun readFrame(): FloatArray? {
            if (index >= frames.size) return null
            clock.nowMs += 100
            return frames[index++]
        }

        override fun stop() {
            stopCalls += 1
        }

        override fun close() {
            closed = true
        }
    }

    private data class DecoderFrame(
        val text: String = "",
        val endpoint: Boolean = false,
    )

    private class FakeDecoder(
        private val frames: List<DecoderFrame>,
        private val throwOnDecode: Boolean = false,
    ) : StreamingDecoder {
        val acceptedFrames = mutableListOf<FloatArray>()
        private var index = 0
        private var current = DecoderFrame()
        var closed = false

        override fun acceptWaveform(samples: FloatArray) {
            acceptedFrames += samples.copyOf()
        }

        override fun decode() {
            if (throwOnDecode) error("decoder failure")
            current = frames.getOrElse(index++) { current }
        }

        override fun text(): String = current.text

        override fun isEndpoint(): Boolean = current.endpoint

        override fun reset() = Unit

        override fun close() {
            closed = true
        }
    }

    private class RecordingCallbacks : SpeechEngineCallbacks {
        val statuses = mutableListOf<EngineStatus>()
        val partials = mutableListOf<String>()
        val outcomes = mutableListOf<EngineOutcome>()
        val errors = mutableListOf<String>()
        val terminalCount: Int
            get() = outcomes.size + errors.size

        override fun onStatus(status: EngineStatus) {
            statuses += status
        }

        override fun onPartial(text: String) {
            partials += text
        }

        override fun onComplete(outcome: EngineOutcome) {
            outcomes += outcome
        }

        override fun onError(code: String) {
            errors += code
        }
    }

    private class QueuedExecutor : EngineExecutor {
        private val tasks = mutableListOf<() -> Unit>()

        override fun execute(task: () -> Unit) {
            tasks += task
        }

        override fun shutdown() = Unit

        fun runAll() {
            while (tasks.isNotEmpty()) tasks.removeAt(0).invoke()
        }
    }
}
