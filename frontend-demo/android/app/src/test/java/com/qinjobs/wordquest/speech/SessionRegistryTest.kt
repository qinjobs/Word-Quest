package com.qinjobs.wordquest.speech

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionRegistryTest {
    @Test
    fun `allows one active session and rejects replacement`() {
        val registry = SessionRegistry()

        assertTrue(registry.start("session-1"))
        assertFalse(registry.start("session-2"))
        assertTrue(registry.isActive("session-1"))
    }

    @Test
    fun `cancel is idempotent and stale callbacks are ignored`() {
        val registry = SessionRegistry()
        registry.start("session-1")

        assertFalse(registry.isActive("session-2"))
        assertTrue(registry.cancel("session-1"))
        assertFalse(registry.cancel("session-1"))
        assertFalse(registry.isActive("session-1"))
    }

    @Test
    fun `cancel active returns the owned session once`() {
        val registry = SessionRegistry()
        registry.start("session-1")

        assertTrue(registry.cancelActive() == "session-1")
        assertTrue(registry.cancelActive() == null)
    }
}
