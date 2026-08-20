package com.qinjobs.wordquest.speech

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WordTtsPluginLifecycleTest {
    @Test
    fun `release for a React screen cleanup keeps the plugin reusable`() {
        val lifecycle = WordTtsPluginLifecycle()

        lifecycle.releaseForReuse()

        assertTrue(lifecycle.canInitialize())
    }

    @Test
    fun `activity destruction permanently prevents new TTS initialization`() {
        val lifecycle = WordTtsPluginLifecycle()

        lifecycle.markDestroyed()

        assertFalse(lifecycle.canInitialize())
    }
}
