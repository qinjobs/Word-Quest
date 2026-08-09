package com.qinjobs.wordquest.speech

/**
 * Owns the single native microphone/decoder session permitted by the offline
 * recognizer. All methods are synchronized because Capacitor callbacks and
 * engine work run on different threads.
 */
class SessionRegistry {
    private var activeSessionId: String? = null

    @Synchronized
    fun start(sessionId: String): Boolean {
        if (activeSessionId != null) return false
        activeSessionId = sessionId
        return true
    }

    @Synchronized
    fun isActive(sessionId: String): Boolean = activeSessionId == sessionId

    @Synchronized
    fun cancel(sessionId: String): Boolean {
        if (activeSessionId != sessionId) return false
        activeSessionId = null
        return true
    }

    @Synchronized
    fun cancelActive(): String? {
        val sessionId = activeSessionId ?: return null
        activeSessionId = null
        return sessionId
    }
}
