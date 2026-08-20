package com.qinjobs.wordquest.speech

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(AndroidJUnit4::class)
class SherpaModelInstrumentedTest {
    @Test
    fun pinnedWaveDecodesToTheExpectedCoreTranscript() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val provider = SherpaRecognizerProvider(context)
        try {
            provider.prepare()
            val decoder = provider.createDecoder()
            try {
                decodeAsLiveAudio(
                    decoder,
                    readPcmWave(context.assets.open("asr/model/self-test.wav")),
                )
                val transcript = decoder.text().trim()
                assertTrue(
                    "Unexpected pinned WAV transcript: $transcript",
                    transcript in EXPECTED_NATIVE_TRANSCRIPTS,
                )
            } finally {
                decoder.close()
            }
        } finally {
            provider.close()
        }
    }

    private fun readPcmWave(input: java.io.InputStream): FloatArray {
        val bytes = input.use { it.readBytes() }
        require(bytes.size >= WAV_HEADER_BYTES) { "WAV is shorter than a PCM header" }
        require(String(bytes, 0, 4, Charsets.US_ASCII) == "RIFF") { "WAV is missing RIFF header" }
        require(String(bytes, 8, 4, Charsets.US_ASCII) == "WAVE") { "WAV is not a WAVE file" }
        val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        var offset = 12
        var pcmData: ByteArray? = null
        while (offset + 8 <= bytes.size) {
            val chunkId = String(bytes, offset, 4, Charsets.US_ASCII)
            val chunkSize = buffer.getInt(offset + 4)
            val dataStart = offset + 8
            require(chunkSize >= 0 && dataStart + chunkSize <= bytes.size) { "WAV chunk exceeds file length" }
            if (chunkId == "data") {
                pcmData = bytes.copyOfRange(dataStart, dataStart + chunkSize)
                break
            }
            offset = dataStart + chunkSize + (chunkSize and 1)
        }
        val pcm = requireNotNull(pcmData) { "WAV data chunk is missing" }
        require(pcm.size % 2 == 0) { "WAV PCM data is not 16-bit aligned" }
        return FloatArray(pcm.size / 2) { index ->
            ByteBuffer.wrap(pcm, index * 2, 2).order(ByteOrder.LITTLE_ENDIAN).short / 32_768.0f
        }
    }

    private fun decodeAsLiveAudio(decoder: StreamingDecoder, pcm: FloatArray) {
        for (offset in pcm.indices step PCM_FRAME_SAMPLES) {
            val frame = FloatArray(PCM_FRAME_SAMPLES)
            val count = minOf(PCM_FRAME_SAMPLES, pcm.size - offset)
            pcm.copyInto(frame, destinationOffset = 0, startIndex = offset, endIndex = offset + count)
            decoder.acceptWaveform(frame)
            decoder.decode()
        }
    }

    private companion object {
        const val WAV_HEADER_BYTES = 44
        const val PCM_FRAME_SAMPLES = 1_600
        const val EXPECTED_CORE_TRANSCRIPT = "对我做了介绍那么我想说的是大家如果对我的研究感兴趣"
        val EXPECTED_NATIVE_TRANSCRIPTS = setOf(
            EXPECTED_CORE_TRANSCRIPT,
            "${EXPECTED_CORE_TRANSCRIPT}呢",
        )
    }
}
