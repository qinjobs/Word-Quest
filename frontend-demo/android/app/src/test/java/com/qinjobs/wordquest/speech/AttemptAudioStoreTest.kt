package com.qinjobs.wordquest.speech

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AttemptAudioStoreTest {
    @Test
    fun `keeps a defensive PCM copy for only the active session`() {
        val store = AttemptAudioStore(sampleRateHz = 16_000)
        val sourceFrame = shortArrayOf(100, -100)

        store.begin(sessionId = "session-a", maxDurationMs = 5_000)
        store.append("session-a", sourceFrame)
        sourceFrame[0] = 0
        store.append("session-b", shortArrayOf(7))

        assertArrayEquals(shortArrayOf(100, -100), store.snapshot("session-a")!!.samples)
        assertEquals(0L, store.snapshot("session-a")!!.durationMs)
    }

    @Test
    fun `limits cached audio to the session maximum and replaces an earlier session`() {
        val store = AttemptAudioStore(sampleRateHz = 10)

        store.begin(sessionId = "session-a", maxDurationMs = 500)
        store.append("session-a", shortArrayOf(1, 2, 3, 4, 5, 6))
        store.begin(sessionId = "session-b", maxDurationMs = 500)
        store.append("session-b", shortArrayOf(8, 9, 10, 11, 12, 13))

        assertNull(store.snapshot("session-a"))
        assertArrayEquals(shortArrayOf(8, 9, 10, 11, 12), store.snapshot("session-b")!!.samples)
        assertEquals(500L, store.snapshot("session-b")!!.durationMs)
    }

    @Test
    fun `clears the current attempt and wipes its backing storage`() {
        val store = AttemptAudioStore(sampleRateHz = 16_000)

        store.begin(sessionId = "session-a", maxDurationMs = 5_000)
        store.append("session-a", shortArrayOf(42, -42))
        val backingSamples = store.testingBackingSamples()
        store.clear("session-a")

        assertNull(store.snapshot("session-a"))
        assertArrayEquals(shortArrayOf(0, 0), backingSamples.copyOf(2))
    }
}
