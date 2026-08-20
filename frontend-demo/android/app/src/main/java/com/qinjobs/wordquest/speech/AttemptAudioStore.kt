package com.qinjobs.wordquest.speech

/**
 * Keeps only the current answer attempt in process memory.
 *
 * PCM is capped by the native recognition duration, never written to storage,
 * and is overwritten before the buffer reference is discarded.
 */
class AttemptAudioStore(
    private val sampleRateHz: Int,
) {
    data class Snapshot(
        val samples: ShortArray,
        val durationMs: Long,
    )

    private data class ActiveAttempt(
        val sessionId: String,
        val samples: ShortArray,
        var size: Int = 0,
    )

    private val lock = Any()
    private var active: ActiveAttempt? = null

    init {
        require(sampleRateHz > 0) { "sampleRateHz must be positive" }
    }

    fun begin(sessionId: String, maxDurationMs: Long) {
        require(sessionId.isNotBlank()) { "sessionId must not be blank" }
        require(maxDurationMs > 0) { "maxDurationMs must be positive" }
        val maximumSamples = ((sampleRateHz.toLong() * maxDurationMs) / 1_000L)
            .coerceAtLeast(1L)
            .coerceAtMost(Int.MAX_VALUE.toLong())
            .toInt()
        synchronized(lock) {
            clearLocked()
            active = ActiveAttempt(sessionId = sessionId, samples = ShortArray(maximumSamples))
        }
    }

    fun append(sessionId: String, pcm: ShortArray) {
        if (pcm.isEmpty()) return
        synchronized(lock) {
            val current = active ?: return
            if (current.sessionId != sessionId) return
            appendLocked(current, pcm)
        }
    }

    fun appendActive(pcm: ShortArray) {
        if (pcm.isEmpty()) return
        synchronized(lock) {
            active?.let { appendLocked(it, pcm) }
        }
    }

    fun snapshot(sessionId: String): Snapshot? = synchronized(lock) {
        val current = active ?: return@synchronized null
        if (current.sessionId != sessionId || current.size == 0) return@synchronized null
        snapshotLocked(current)
    }

    fun latestSnapshot(): Snapshot? = synchronized(lock) {
        val current = active ?: return@synchronized null
        if (current.size == 0) return@synchronized null
        snapshotLocked(current)
    }

    fun clear(sessionId: String) {
        synchronized(lock) {
            if (active?.sessionId == sessionId) clearLocked()
        }
    }

    fun clearAll() {
        synchronized(lock) { clearLocked() }
    }

    internal fun testingBackingSamples(): ShortArray = synchronized(lock) {
        requireNotNull(active) { "No active attempt" }.samples
    }

    private fun appendLocked(current: ActiveAttempt, pcm: ShortArray) {
        val remaining = current.samples.size - current.size
        if (remaining <= 0) return
        val copied = minOf(remaining, pcm.size)
        System.arraycopy(pcm, 0, current.samples, current.size, copied)
        current.size += copied
    }

    private fun snapshotLocked(current: ActiveAttempt): Snapshot = Snapshot(
        samples = current.samples.copyOf(current.size),
        durationMs = (current.size.toLong() * 1_000L) / sampleRateHz,
    )

    private fun clearLocked() {
        active?.samples?.fill(0)
        active = null
    }
}
