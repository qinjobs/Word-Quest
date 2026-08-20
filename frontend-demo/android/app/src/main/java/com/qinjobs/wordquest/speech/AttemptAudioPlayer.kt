package com.qinjobs.wordquest.speech

import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioTrack

/** Plays the current in-memory PCM attempt from its beginning on every call. */
class AttemptAudioPlayer(
    private val sampleRateHz: Int,
) : AutoCloseable {
    private val lock = Any()
    private var track: AudioTrack? = null

    init {
        require(sampleRateHz > 0) { "sampleRateHz must be positive" }
    }

    fun play(snapshot: AttemptAudioStore.Snapshot) {
        require(snapshot.samples.isNotEmpty()) { "Cannot play an empty answer attempt" }
        synchronized(lock) {
            releaseLocked()
            val newTrack = AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build(),
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setSampleRate(sampleRateHz)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .build(),
                )
                .setBufferSizeInBytes(snapshot.samples.size * Short.SIZE_BYTES)
                .setTransferMode(AudioTrack.MODE_STATIC)
                .build()
            if (newTrack.state != AudioTrack.STATE_INITIALIZED) {
                newTrack.release()
                throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioTrack could not be initialized")
            }
            val written = newTrack.write(snapshot.samples, 0, snapshot.samples.size, AudioTrack.WRITE_BLOCKING)
            if (written != snapshot.samples.size) {
                newTrack.release()
                throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioTrack could not buffer answer audio")
            }
            newTrack.play()
            track = newTrack
        }
    }

    override fun close() {
        synchronized(lock) { releaseLocked() }
    }

    private fun releaseLocked() {
        val current = track ?: return
        track = null
        try {
            current.pause()
            current.flush()
        } catch (_: IllegalStateException) {
            // A failed or completed track can be released directly.
        }
        current.release()
    }
}
