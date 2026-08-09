package com.qinjobs.wordquest.speech

import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AndroidSpeechEngine(
    private val sourceFactory: () -> PcmSource,
    private val decoderFactory: () -> StreamingDecoder,
    private val clock: MonotonicClock = AndroidMonotonicClock,
    private val executor: EngineExecutor = BackgroundEngineExecutor(),
) {
    private val lock = Any()
    private var activeSession: ActiveSession? = null

    fun start(options: RecognitionOptions, callbacks: SpeechEngineCallbacks) {
        val session = synchronized(lock) {
            check(activeSession == null) { "A recognition session is already active" }

            val active = ActiveSession(options.sessionId)
            activeSession = active
            active
        }

        executor.execute {
            val recognitionSession = try {
                RecognitionSession(
                    options = options,
                    source = sourceFactory(),
                    decoder = decoderFactory(),
                    clock = clock,
                    callbacks = callbacks,
                    onFinished = { clearActiveSession(session) },
                )
            } catch (error: Throwable) {
                clearActiveSession(session)
                callbacks.onError("ENGINE_INIT_FAILED")
                return@execute
            }

            session.attach(recognitionSession)
            if (session.isCancelled()) recognitionSession.cancel()
            recognitionSession.run()
        }
    }

    fun cancel(sessionId: String): Boolean {
        val session = synchronized(lock) {
            activeSession?.takeIf { it.sessionId == sessionId }
        } ?: return false

        return session.cancel()
    }

    fun release() {
        val session = synchronized(lock) { activeSession }
        session?.cancel()
        executor.shutdown()
    }

    private fun clearActiveSession(session: ActiveSession) {
        synchronized(lock) {
            if (activeSession === session) activeSession = null
        }
    }

    private class ActiveSession(val sessionId: String) {
        private val lock = Any()
        private var recognitionSession: RecognitionSession? = null
        private var cancelled = false

        fun attach(session: RecognitionSession) {
            val shouldCancel = synchronized(lock) {
                recognitionSession = session
                cancelled
            }
            if (shouldCancel) session.cancel()
        }

        fun cancel(): Boolean = synchronized(lock) {
            if (cancelled) return false
            cancelled = true
            recognitionSession?.cancel()
            true
        }

        fun isCancelled(): Boolean = synchronized(lock) { cancelled }
    }
}

private class BackgroundEngineExecutor : EngineExecutor {
    private val executor: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "word-quest-speech").apply { isDaemon = true }
    }

    override fun execute(task: () -> Unit) {
        executor.execute(task)
    }

    override fun shutdown() {
        executor.shutdownNow()
        try {
            executor.awaitTermination(2, TimeUnit.SECONDS)
        } catch (error: InterruptedException) {
            Thread.currentThread().interrupt()
        }
    }
}
