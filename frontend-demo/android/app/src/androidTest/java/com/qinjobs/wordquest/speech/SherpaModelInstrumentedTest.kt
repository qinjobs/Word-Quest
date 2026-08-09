package com.qinjobs.wordquest.speech

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.nio.ByteBuffer
import java.nio.ByteOrder

@RunWith(AndroidJUnit4::class)
class SherpaModelInstrumentedTest {
    @Test
    fun pinnedWaveDecodesToTheExpectedTranscript() {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        val provider = SherpaRecognizerProvider(context)
        try {
            provider.prepare()
            val decoder = provider.createDecoder()
            try {
                decoder.acceptWaveform(readPcmWave(context.assets.open("asr/model/self-test.wav")))
                decoder.decode()
                assertEquals(EXPECTED_TRANSCRIPT, decoder.text().trim())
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

    private companion object {
        const val WAV_HEADER_BYTES = 44
        const val EXPECTED_TRANSCRIPT = "对我做了介绍那么我想说的是大家如果对我的研究感兴趣"
    }
}
