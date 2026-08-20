package com.qinjobs.wordquest.speech

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import androidx.core.content.ContextCompat

class AudioRecordSource(
    private val context: Context,
    private val onPcmFrame: (ShortArray) -> Unit = {},
) : PcmSource {
    private var audioRecord: AudioRecord? = null
    private var closed = false

    @Synchronized
    override fun start() {
        check(!closed) { "AudioRecordSource has been closed" }
        if (audioRecord != null) return
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            throw SpeechInputException("MIC_PERMISSION_DENIED", "RECORD_AUDIO permission is not granted")
        }

        val minimumBufferBytes = AudioRecord.getMinBufferSize(SAMPLE_RATE_HZ, CHANNEL_CONFIG, AUDIO_FORMAT)
        if (minimumBufferBytes == AudioRecord.ERROR_BAD_VALUE || minimumBufferBytes <= 0) {
            throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord does not support 16 kHz mono PCM")
        }

        val record = AudioRecord(
            MediaRecorder.AudioSource.MIC,
            SAMPLE_RATE_HZ,
            CHANNEL_CONFIG,
            AUDIO_FORMAT,
            minimumBufferBytes * 2,
        )
        if (record.state != AudioRecord.STATE_INITIALIZED) {
            record.release()
            throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord could not be initialized")
        }
        try {
            record.startRecording()
        } catch (error: IllegalStateException) {
            record.release()
            throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord could not start", error)
        }
        if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
            record.release()
            throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord did not enter recording state")
        }
        audioRecord = record
    }

    @Synchronized
    override fun readFrame(): FloatArray? {
        val record = audioRecord ?: throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord is not started")
        val pcm = ShortArray(FRAME_SAMPLES)
        var offset = 0
        while (offset < pcm.size) {
            val count = try {
                record.read(pcm, offset, pcm.size - offset, AudioRecord.READ_BLOCKING)
            } catch (error: IllegalStateException) {
                throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord read failed", error)
            }
            when {
                count > 0 -> offset += count
                count == AudioRecord.ERROR_BAD_VALUE -> throw SpeechInputException(
                    "ENGINE_RUNTIME_ERROR",
                    "AudioRecord received an invalid PCM buffer",
                )

                count == AudioRecord.ERROR_INVALID_OPERATION -> throw SpeechInputException(
                    "ENGINE_RUNTIME_ERROR",
                    "AudioRecord is not in the recording state",
                )

                count == AudioRecord.ERROR_DEAD_OBJECT -> throw SpeechInputException(
                    "ENGINE_RUNTIME_ERROR",
                    "AudioRecord service died",
                )

                else -> throw SpeechInputException(
                    "ENGINE_RUNTIME_ERROR",
                    "AudioRecord read failed with code $count",
                )
            }
        }
        onPcmFrame(pcm.copyOf())
        return FloatArray(FRAME_SAMPLES) { index -> pcm[index] / PCM_NORMALIZER }
    }

    @Synchronized
    override fun stop() {
        val record = audioRecord ?: return
        if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
            try {
                record.stop()
            } catch (error: IllegalStateException) {
                throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord stop failed", error)
            }
        }
    }

    @Synchronized
    override fun close() {
        if (closed) return
        closed = true
        val record = audioRecord ?: return
        audioRecord = null
        var failure: Throwable? = null
        if (record.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
            try {
                record.stop()
            } catch (error: IllegalStateException) {
                failure = error
            }
        }
        try {
            record.release()
        } catch (error: Throwable) {
            if (failure == null) failure = error
        }
        if (failure != null) {
            throw SpeechInputException("ENGINE_RUNTIME_ERROR", "AudioRecord cleanup failed", failure)
        }
    }

    private companion object {
        const val SAMPLE_RATE_HZ = 16_000
        const val FRAME_SAMPLES = 1_600
        const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
        const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
        const val PCM_NORMALIZER = 32_768.0f
    }
}

class SpeechInputException(
    val code: String,
    message: String,
    cause: Throwable? = null,
) : IllegalStateException(message, cause)
