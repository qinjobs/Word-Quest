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
            val minimumBufferBytes = AudioTrack.getMinBufferSize(
                sampleRateHz,
                CHANNEL_CONFIG,
                AUDIO_FORMAT,
            )
            if (minimumBufferBytes <= 0) {
                throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioTrack does not support answer audio playback")
            }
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
                        .setChannelMask(CHANNEL_CONFIG)
                        .setEncoding(AUDIO_FORMAT)
                        .build(),
                )
                .setBufferSizeInBytes(minimumBufferBytes)
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
            if (newTrack.state != AudioTrack.STATE_INITIALIZED) {
                newTrack.release()
                throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioTrack could not be initialized")
            }
            track = newTrack
            newTrack.play()
            Thread({ drainSamples(newTrack, snapshot.samples) }, "WordQuestAnswerPlayback").apply {
                isDaemon = true
                start()
            }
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

    private fun drainSamples(playbackTrack: AudioTrack, samples: ShortArray) {
        try {
            var offset = 0
            while (offset < samples.size && isCurrent(playbackTrack)) {
                val written = playbackTrack.write(
                    samples,
                    offset,
                    samples.size - offset,
                    AudioTrack.WRITE_BLOCKING,
                )
                if (written <= 0) return
                offset += written
            }
        } catch (_: IllegalStateException) {
            // A newer replay or task cleanup released this stream.
        } finally {
            samples.fill(0)
        }
    }

    private fun isCurrent(candidate: AudioTrack): Boolean = synchronized(lock) { track === candidate }

    private companion object {
        const val CHANNEL_CONFIG = AudioFormat.CHANNEL_OUT_MONO
        const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
    }
}
